import json
import re
import sqlite3
import uuid
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
from pathlib import Path


ROOT = Path(__file__).resolve().parent
THEMES = [
    {"id": "minimal", "name": "Quiet Spark", "subtitle": "Quiet Light", "copy": "Light lines and clear points of shine for an easy, everyday glow.", "audience": "for simple, light designs"},
    {"id": "romantic", "name": "Soft Ceremony", "subtitle": "Soft Ritual", "copy": "Soft shapes and fine detail hold a moment worth keeping.", "audience": "for gentle, soft designs"},
    {"id": "bold", "name": "After Hours", "subtitle": "After Dark", "copy": "Modern shapes and bold detail give a look its own mark.", "audience": "for bold, modern designs"}
]


CASE_SIZE = 6
# quantity, percent of the fixed capsule price, activation stage label
TIER_RATIOS = ((2, 80, "Batch validated"), (4, 65, "Batch activated"), (6, 50, "Full lot cleared"))
MIN_VIEWS = 8
SAMPLE_INVENTORY_COST = 391000  # fixed sample total; no per-unit cost is recorded
DROP_WINDOW_HOURS = 48
DROP_MIN_VIEWS = 8
DROP_MOMENTUM = 1.5
DROP_GAP = 0.4
DROP_HOURS = 24


def tier_rows(price):
    """Demo activation thresholds in whole dollars: 2 / 4 / 6 reservations."""
    return [{"quantity": quantity, "price_cents": round(price * percent / 100) * 100, "label": label}
            for quantity, percent, label in TIER_RATIOS]


def lot_catalogue_fields(product):
    """Lot fields shared by the buyer and supplier views. Missing data stays None."""
    fields = {"lot_id": lot_id_of(product), "stock_quantity": product.get("stock_quantity")}
    if isinstance(fields["stock_quantity"], bool) or not isinstance(fields["stock_quantity"], int) or fields["stock_quantity"] < 0:
        fields["stock_quantity"] = None
    return fields


def activation_stage(tiers, quantity):
    """The highest activation stage that the reservation count has reached."""
    reached = [tier["label"] for tier in tiers if quantity >= tier["quantity"]]
    return reached[-1] if reached else "Threshold not met"


class CommerceError(ValueError):
    def __init__(self, message, status=400):
        super().__init__(message)
        self.status = status


@contextmanager
def connect(path):
    connection = sqlite3.connect(path, timeout=10)
    connection.row_factory = sqlite3.Row
    connection.execute("PRAGMA foreign_keys=ON")
    try:
        with connection:
            yield connection
    finally:
        connection.close()


def initialize(path):
    Path(path).parent.mkdir(parents=True, exist_ok=True)
    with connect(path) as db:
        db.execute("PRAGMA journal_mode=WAL")
        db.executescript("""
            CREATE TABLE IF NOT EXISTS products (
                id TEXT PRIMARY KEY, data TEXT NOT NULL, cost INTEGER NOT NULL,
                floor INTEGER NOT NULL, case_size INTEGER NOT NULL, tiers TEXT NOT NULL,
                deadline TEXT, days INTEGER, source TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS clients (id TEXT PRIMARY KEY, consent INTEGER NOT NULL DEFAULT 0);
            CREATE TABLE IF NOT EXISTS events (
                id INTEGER PRIMARY KEY, client TEXT NOT NULL REFERENCES clients(id),
                product TEXT NOT NULL REFERENCES products(id), type TEXT NOT NULL,
                exposure TEXT NOT NULL, created TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
                UNIQUE(client, exposure, type)
            );
            CREATE TABLE IF NOT EXISTS reservations (
                client TEXT NOT NULL REFERENCES clients(id), product TEXT NOT NULL REFERENCES products(id),
                PRIMARY KEY(client,product)
            );
            CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
            CREATE TABLE IF NOT EXISTS drop_windows (
                product TEXT PRIMARY KEY REFERENCES products(id),
                opens TEXT NOT NULL, closes TEXT NOT NULL,
                tier_quantity INTEGER NOT NULL, price_cents INTEGER NOT NULL,
                manual INTEGER NOT NULL DEFAULT 0
            );
        """)
        # Older demo databases reserved one unit per shop. Add quantity without losing rows.
        columns = {column["name"] for column in db.execute("PRAGMA table_info(reservations)")}
        if "quantity" not in columns:
            db.execute("ALTER TABLE reservations ADD COLUMN quantity INTEGER NOT NULL DEFAULT 1")
        if db.execute("SELECT 1 FROM meta WHERE key='revision'").fetchone() is None:
            products = json.loads((ROOT / "catalog.json").read_text(encoding="utf-8"))
            for product in products:
                tiers = tier_rows(product["price"])
                db.execute("INSERT INTO products VALUES (?,?,?,?,?,?,?,?,?)", (
                    product["id"], json.dumps(product, ensure_ascii=False), 0, tiers[-1]["price_cents"],
                    CASE_SIZE, json.dumps(tiers), None, None, "sample",
                ))
            db.execute("INSERT INTO meta VALUES ('revision','1')")
            db.execute("INSERT INTO meta VALUES ('themes',?)", (json.dumps(THEMES, ensure_ascii=False),))
        # Keep the sample product text in step with catalog.json. Interest and reservation counts stay.
        for product in json.loads((ROOT / "catalog.json").read_text(encoding="utf-8")):
            db.execute("UPDATE products SET data=? WHERE id=?", (json.dumps(product, ensure_ascii=False), product["id"]))


def lot_id_of(product):
    """The short lot code shown on the trading floor. Uploaded lots get one from their id."""
    if product.get("lot_id"):
        return product["lot_id"]
    return "LOT-" + product["id"].split("-")[-1].upper()


def add_product(path, product):
    """Add one product with the same sample tiers, then bump the revision so open pages sync."""
    tiers = tier_rows(product["price"])
    with connect(path) as db:
        db.execute("BEGIN IMMEDIATE")
        db.execute("INSERT INTO products VALUES (?,?,?,?,?,?,?,?,?)", (
            product["id"], json.dumps(product, ensure_ascii=False), 0, tiers[-1]["price_cents"],
            CASE_SIZE, json.dumps(tiers), None, None, "sample",
        ))
        db.execute("UPDATE meta SET value=CAST(value AS INTEGER)+1 WHERE key='revision'")


def client_id(db, cookie):
    if isinstance(cookie, str) and re.fullmatch(r"[a-f0-9]{32}", cookie):
        if db.execute("SELECT 1 FROM clients WHERE id=?", (cookie,)).fetchone():
            return cookie
    identifier = uuid.uuid4().hex
    db.execute("INSERT INTO clients(id) VALUES (?)", (identifier,))
    return identifier


def require_consent(db, client):
    row = db.execute("SELECT consent FROM clients WHERE id=?", (client,)).fetchone()
    if not row or not row["consent"]:
        raise CommerceError("Confirm the data notice first.", 403)


def taste(db, client):
    weights = {}
    rows = db.execute("""
        SELECT e.product,p.data,e.type FROM events e JOIN products p ON p.id=e.product
        WHERE e.client=? AND e.type IN ('right','passed','saved')
        ORDER BY e.id
    """, (client,)).fetchall()
    choices = {}
    for row in rows:
        choice = choices.setdefault(row["product"], {"data": row["data"], "decision": None, "saved": False})
        if row["type"] == "saved":
            choice["saved"] = True
        else:
            choice["decision"] = row["type"]
    for choice in choices.values():
        product = json.loads(choice["data"])
        delta = {None: 0, "right": 1, "passed": -0.25}[choice["decision"]] + (1.5 if choice["saved"] else 0)
        features = [("style", value) for value in product["styles"]]
        features += [("metal", value) for value in product.get("metals", [])]
        features += [("texture", product.get("texture", "unknown"))]
        features += [("occasion", value) for value in product["occasions"]]
        for feature, value in features:
            if value != "unknown":
                key = f"{feature}:{value}"
                weights[key] = round(weights.get(key, 0) + delta, 2)
    return {"weights": weights, "signal_count": len(rows)}


def tags_of(product):
    """The tags that carry the visible style of one design."""
    tags = [f"style:{value}" for value in product["styles"]]
    tags += [f"metal:{value}" for value in product.get("metals", [])]
    tags += [f"texture:{product.get('texture', 'unknown')}"]
    tags += [f"occasion:{value}" for value in product["occasions"]]
    return [tag for tag in tags if not tag.endswith(":unknown")]


def _choices(db, client, newest_first):
    order = "DESC" if newest_first else "ASC"
    rows = db.execute(f"""
        SELECT e.product,p.data,e.type FROM events e JOIN products p ON p.id=e.product
        WHERE e.client=? AND e.type IN ('right','passed','saved')
        ORDER BY e.id {order}
    """, (client,)).fetchall()
    seen, choices = set(), []
    for row in rows:
        if row["product"] in seen:
            continue
        seen.add(row["product"])
        product = json.loads(row["data"])
        choices.append({"design": product["name"], "action": row["type"], "tags": tags_of(product)})
    return choices


def _stamp(moment):
    return moment.astimezone(timezone.utc).strftime("%Y-%m-%d %H:%M:%S")


def _bump_revision(db):
    db.execute("UPDATE meta SET value=CAST(value AS INTEGER)+1 WHERE key='revision'")


def _expire_windows(db):
    """End every window whose real deadline passed or whose tier is now full."""
    removed = db.execute("""
        DELETE FROM drop_windows
        WHERE closes <= ?
           OR tier_quantity <= (SELECT COUNT(*) FROM reservations r WHERE r.product = drop_windows.product)
    """, (_stamp(datetime.now(timezone.utc)),)).rowcount
    if removed:
        _bump_revision(db)


def _windows(db):
    return {row["product"]: row for row in db.execute("SELECT * FROM drop_windows")}


def window_view(window):
    """What the customer page shows: a real price and a real closing time."""
    closes = datetime.strptime(window["closes"], "%Y-%m-%d %H:%M:%S").replace(tzinfo=timezone.utc)
    return {"price": window["price_cents"] / 100, "tier_quantity": window["tier_quantity"],
            "closes_at": closes.isoformat().replace("+00:00", "Z"), "manual": bool(window["manual"])}


def open_drop(db, product_id, hours=DROP_HOURS):
    """Open the next price tier for a real, timed window. A person asks for it."""
    if not isinstance(product_id, str) or type(hours) is not int or not 1 <= hours <= 72:
        raise CommerceError("A drop window needs one design and 1 to 72 hours.")
    _expire_windows(db)
    row = db.execute("SELECT id,data,tiers,case_size FROM products WHERE id=?", (product_id,)).fetchone()
    if not row:
        raise CommerceError("This product does not exist. Refresh the page.", 409)
    if db.execute("SELECT 1 FROM drop_windows WHERE product=?", (product_id,)).fetchone():
        raise CommerceError("This design already has an open window. Close it first.", 409)
    held = db.execute("SELECT COUNT(*) n FROM reservations WHERE product=?", (product_id,)).fetchone()["n"]
    if held >= row["case_size"]:
        raise CommerceError("The case is full, so no drop is needed.", 409)
    upcoming = next((tier for tier in json.loads(row["tiers"]) if tier["quantity"] > held), None)
    if upcoming is None:
        raise CommerceError("The last tier is already open. There is no lower price to open.", 409)
    rule = next(item for item in drop_timing(db)["products"] if item["id"] == product_id)
    now = datetime.now(timezone.utc)
    db.execute("INSERT INTO drop_windows VALUES (?,?,?,?,?,?)", (
        product_id, _stamp(now), _stamp(now + timedelta(hours=hours)), upcoming["quantity"],
        upcoming["price_cents"], 0 if rule["decision"] == "drop" else 1,
    ))
    _bump_revision(db)


def close_drop(db, product_id):
    """End a window early. The price goes back to what the reservations give."""
    if not isinstance(product_id, str):
        raise CommerceError("Choose one design.")
    _expire_windows(db)
    if not db.execute("SELECT 1 FROM drop_windows WHERE product=?", (product_id,)).fetchone():
        raise CommerceError("This design has no open window.", 409)
    db.execute("DELETE FROM drop_windows WHERE product=?", (product_id,))
    _bump_revision(db)


def drop_timing(db):
    """Read-only signal for one supplier question: open a drop now, or wait?

    A rule, not a prediction. Opening a window is a separate, timed action.
    """
    _expire_windows(db)
    windows = _windows(db)
    counts = {row["product"]: row for row in db.execute(f"""
        SELECT product,
            SUM(CASE WHEN type='shown' AND created >= datetime('now','-{DROP_WINDOW_HOURS} hours') THEN 1 ELSE 0 END) AS views,
            SUM(CASE WHEN type IN ('right','saved') AND created >= datetime('now','-{DROP_WINDOW_HOURS} hours') THEN 1 ELSE 0 END) AS likes,
            SUM(CASE WHEN type='shown' AND created < datetime('now','-{DROP_WINDOW_HOURS} hours') THEN 1 ELSE 0 END) AS earlier_views,
            SUM(CASE WHEN type IN ('right','saved') AND created < datetime('now','-{DROP_WINDOW_HOURS} hours') THEN 1 ELSE 0 END) AS earlier_likes
        FROM events GROUP BY product
    """)}
    reserved = {row["product"]: row["n"] for row in db.execute(
        "SELECT product,COUNT(*) n FROM reservations GROUP BY product")}
    signals = []
    for row in db.execute("SELECT id,data,tiers,case_size FROM products ORDER BY rowid"):
        product, tiers, held = json.loads(row["data"]), json.loads(row["tiers"]), reserved.get(row["id"], 0)
        seen = counts.get(row["id"])
        views = seen["views"] if seen else 0
        likes = seen["likes"] if seen else 0
        earlier_views = seen["earlier_views"] if seen else 0
        earlier_likes = seen["earlier_likes"] if seen else 0
        upcoming = next((tier for tier in tiers if tier["quantity"] > held), None)
        lower = 0
        if upcoming is not None:
            lower = max((tier["quantity"] for tier in tiers if tier["quantity"] < upcoming["quantity"]), default=0)
        window = windows.get(row["id"])
        signals.append({"id": row["id"], "name": product["name"], "held": held, "views": views, "likes": likes,
                        "next_price": None if upcoming is None else round(upcoming["price_cents"] / 100),
                        "can_open": upcoming is not None and held < row["case_size"],
                        "window": None if window is None else window_view(window),
                        **_drop_signal(views, likes, earlier_views, earlier_likes, held, upcoming, lower, row["case_size"])})
    return {"window_hours": DROP_WINDOW_HOURS, "drop_hours": DROP_HOURS, "products": signals}


def _drop_signal(views, likes, earlier_views, earlier_likes, held, upcoming, lower, case_size):
    if held >= case_size:
        return {"decision": "full", "reason": "Case full. No drop needed."}
    if views < DROP_MIN_VIEWS:
        return {"decision": "wait", "reason": f"Not enough views in {DROP_WINDOW_HOURS} hours: {views} of {DROP_MIN_VIEWS}."}
    if upcoming is None:
        return {"decision": "wait", "reason": "The last tier is full. No lower tier to open."}
    like_rate = likes / views
    earlier_rate = earlier_likes / earlier_views if earlier_views else 0
    filled = round(100 * (held - lower) / (upcoming["quantity"] - lower))
    price = round(upcoming["price_cents"] / 100)
    if like_rate <= 0:
        return {"decision": "wait", "reason": "Views are coming, but no likes yet."}
    if filled < round(DROP_GAP * 100):
        return {"decision": "wait", "reason": f"Only {filled}% of the gap to HK${price} is filled."}
    if earlier_rate <= 0:
        if likes >= 3:
            return {"decision": "drop", "reason": f"New pull: {likes} likes in {DROP_WINDOW_HOURS} hours, and {filled}% of the gap to HK${price} is filled."}
        return {"decision": "wait", "reason": f"Few likes so far: {likes} in {DROP_WINDOW_HOURS} hours."}
    momentum = like_rate / earlier_rate
    if momentum >= DROP_MOMENTUM:
        return {"decision": "drop", "reason": f"Likes are {momentum:.1f}× the earlier rate, and {filled}% of the gap to HK${price} is filled."}
    return {"decision": "wait", "reason": f"Likes are {momentum:.1f}× the earlier rate. Wait for more pull."}


def recent_choices(db, client, limit=5):
    """The last few real choices, newest first, so a taste summary can point at a design."""
    return _choices(db, client, True)[:limit]


def decisions(db, client):
    """Every real choice in time order, for the small online learner."""
    return [{"design": choice["design"], "tags": choice["tags"], "like": choice["action"] != "passed"}
            for choice in _choices(db, client, False)]


def current_price(product, tiers, quantity):
    price = round(product["price"] * 100)
    for tier in tiers:
        if quantity >= tier["quantity"]:
            price = tier["price_cents"]
    return price


def catalogue(db, client):
    _expire_windows(db)
    windows = _windows(db)
    counts = {row["product"]: row["n"] for row in db.execute(
        "SELECT product,COALESCE(SUM(quantity),0) n FROM reservations GROUP BY product")}
    reserved = {row["product"] for row in db.execute("SELECT product FROM reservations WHERE client=?", (client,))}
    result = []
    for row in db.execute("SELECT * FROM products ORDER BY rowid"):
        product = json.loads(row["data"])
        tiers = json.loads(row["tiers"])
        quantity = counts.get(row["id"], 0)
        product.update(**lot_catalogue_fields(product), quantity=quantity, case_size=row["case_size"],
                       current_price=current_price(product, tiers, quantity) / 100,
                       tiers=[{"quantity": tier["quantity"], "price": tier["price_cents"] / 100,
                               "label": tier.get("label", "Activation stage")} for tier in tiers],
                       deadline=None, expired=False, days_in_stock=None,
                       source="sample", reserved=row["id"] in reserved, drop_window=None)
        if row["id"] in windows:
            # A timed drop is the provisional price now. The tier list stays as it is.
            product["current_price"] = windows[row["id"]]["price_cents"] / 100
            product["drop_window"] = window_view(windows[row["id"]])
        result.append(product)
    moodboard = {
        "liked": [r["product"] for r in db.execute(
            "SELECT DISTINCT product FROM events WHERE client=? AND type='right' ORDER BY product", (client,))],
        "saved": [r["product"] for r in db.execute(
            "SELECT DISTINCT product FROM events WHERE client=? AND type='saved' ORDER BY product", (client,))],
    }
    return {"products": result, "themes": THEMES, "taste": taste(db, client),
            "moodboard": moodboard,
            "consent": bool(db.execute("SELECT consent FROM clients WHERE id=?", (client,)).fetchone()["consent"]),
            "revision": int(db.execute("SELECT value FROM meta WHERE key='revision'").fetchone()["value"])}


def record_event(db, client, payload):
    require_consent(db, client)
    product, exposure, kind = (payload.get(key) for key in ("product_id", "exposure_id", "type"))
    if kind not in ("shown", "right", "passed", "saved") or not isinstance(exposure, str) or not re.fullmatch(r"[a-f0-9]{32}", exposure):
        raise CommerceError("The view or interest event has an invalid format.")
    if not isinstance(product, str) or not db.execute("SELECT 1 FROM products WHERE id=?", (product,)).fetchone():
        raise CommerceError("This product does not exist. Refresh the page.", 409)
    prior = db.execute("SELECT product FROM events WHERE client=? AND exposure=? AND type='shown'", (client, exposure)).fetchone()
    if prior and prior["product"] != product:
        raise CommerceError("The view does not match the product.")
    if kind != "shown" and not prior:
        raise CommerceError("View the product before you record interest.")
    if kind in ("right", "passed"):
        decision = db.execute(
            "SELECT type FROM events WHERE client=? AND exposure=? AND type IN ('right','passed')", (client, exposure)
        ).fetchone()
        if decision:
            if decision["type"] != kind:
                raise CommerceError("This view already recorded another choice. Open another design.", 409)
            return
    db.execute("INSERT OR IGNORE INTO events(client,product,type,exposure) VALUES (?,?,?,?)",
               (client, product, kind, exposure))


def reserve(db, client, payload):
    require_consent(db, client)
    _expire_windows(db)
    product, active, exposure = (payload.get(key) for key in ("product_id", "active", "exposure_id"))
    quantity = payload.get("quantity", 1)
    if not isinstance(product, str) or type(active) is not bool or type(quantity) is not int or quantity < 1:
        raise CommerceError("The reservation values are not valid.")
    row = db.execute("SELECT case_size FROM products WHERE id=?", (product,)).fetchone()
    if not row:
        raise CommerceError("This product does not exist. Refresh the page.", 409)
    existing = db.execute("SELECT quantity FROM reservations WHERE client=? AND product=?", (client, product)).fetchone()
    held_by_others = db.execute(
        "SELECT COALESCE(SUM(quantity),0) FROM reservations WHERE product=? AND client!=?", (product, client)).fetchone()[0]
    remaining = max(0, row["case_size"] - held_by_others)
    if active:
        if quantity > remaining:
            raise CommerceError(
                f"Only {remaining} unit{'s' if remaining != 1 else ''} can still join this lot. Its activation target is {row['case_size']} units.", 409)
        if not existing:
            if not isinstance(exposure, str) or not db.execute(
                "SELECT 1 FROM events WHERE client=? AND product=? AND exposure=? AND type='shown'",
                (client, product, exposure),
            ).fetchone():
                raise CommerceError("View the product before you reserve.")
            db.execute("INSERT INTO reservations(client,product,quantity) VALUES (?,?,?)", (client, product, quantity))
            db.execute("INSERT OR IGNORE INTO events(client,product,type,exposure) VALUES (?,?,?,?)",
                       (client, product, "reserved", exposure))
        elif existing["quantity"] != quantity:
            db.execute("UPDATE reservations SET quantity=? WHERE client=? AND product=?", (quantity, client, product))
    elif existing:
        db.execute("DELETE FROM reservations WHERE client=? AND product=?", (client, product))
        db.execute("INSERT INTO events(client,product,type,exposure) VALUES (?,?,?,?)",
                   (client, product, "cancelled", uuid.uuid4().hex))


def dashboard(db):
    metrics = []
    for row in db.execute("SELECT * FROM products ORDER BY rowid"):
        product = json.loads(row["data"])
        counts = {event["type"]: event["n"] for event in db.execute(
            "SELECT type,COUNT(*) n FROM events WHERE product=? GROUP BY type", (row["id"],))}
        quantity = db.execute("SELECT COALESCE(SUM(quantity),0) FROM reservations WHERE product=?", (row["id"],)).fetchone()[0]
        shown, right = counts.get("shown", 0), counts.get("right", 0)
        tiers = json.loads(row["tiers"])
        metrics.append({"id": row["id"], "name": product["name"], "shown": shown, "right": right,
                        "saved": counts.get("saved", 0), "reserved": quantity,
                        "want_rate": right / shown if shown else None, "case_size": row["case_size"],
                        "threshold_reached": quantity >= row["case_size"], "source": "sample",
                        "expected_bestseller": bool(product.get("expected_bestseller")),
                        "stage": activation_stage(tiers, quantity),
                        "current_price": current_price(product, tiers, quantity) / 100})
    rated = [item for item in metrics if item["want_rate"] is not None and item["shown"] >= MIN_VIEWS]
    rated.sort(key=lambda item: item["want_rate"], reverse=True)
    top = {item["id"] for item in rated[:3]}
    for item in metrics:
        item["overlooked"] = item["id"] in top and not item["expected_bestseller"]
        item["small_sample"] = item["want_rate"] is not None and item["shown"] < MIN_VIEWS
    summary = [item for item in metrics if item["overlooked"]]
    return {"products": metrics, "reserved": sum(item["reserved"] for item in metrics),
            "overlooked": [item["id"] for item in summary], "min_views": MIN_VIEWS}


def reset_demo(db):
    db.execute("DELETE FROM drop_windows")
    db.execute("DELETE FROM reservations")
    db.execute("DELETE FROM events")
    db.execute("UPDATE meta SET value=CAST(value AS INTEGER)+1 WHERE key='revision'")


def stock_status(units, case_size, likes, saves, views, reserved_events):
    """Status from recorded signals only: stagnant, building, or threshold reached."""
    if units >= case_size:
        return "activated", "Threshold reached"
    if units > 0 or reserved_events > 0 or likes > 0 or saves > 0:
        return "building", "Demand building"
    return "stagnant", "Stagnant"


def stock_control(db):
    """Aggregate supplier view for the trading floor. No shop identity is exposed.

    Cost and stock age are not recorded in the sample data, so they stay None.
    Values that use sample prices are named as sample values.
    """
    _expire_windows(db)
    reserved_units = {row["product"]: row["n"] for row in db.execute(
        "SELECT product,COALESCE(SUM(quantity),0) n FROM reservations GROUP BY product")}
    shops = {row["product"]: row["n"] for row in db.execute(
        "SELECT product,COUNT(DISTINCT client) n FROM reservations GROUP BY product")}
    event_counts = {}
    for row in db.execute("SELECT product,type,COUNT(*) n FROM events GROUP BY product,type"):
        event_counts.setdefault(row["product"], {})[row["type"]] = row["n"]
    last_event = {row["product"]: row["last"] for row in db.execute(
        "SELECT product,MAX(created) last FROM events GROUP BY product")}
    history = {}
    for row in db.execute(
        "SELECT product,date(created) day,type,COUNT(*) n FROM events GROUP BY product,day,type ORDER BY day"):
        day = history.setdefault(row["product"], {}).setdefault(row["day"], {})
        day[row["type"]] = row["n"]
    totals_events = {row["type"]: row["n"] for row in db.execute("SELECT type,COUNT(*) n FROM events GROUP BY type")}
    period = db.execute("SELECT MIN(created) first,MAX(created) last FROM events").fetchone()
    shops_reserving = db.execute("SELECT COUNT(DISTINCT client) FROM reservations").fetchone()[0]
    lots = []
    for row in db.execute("SELECT * FROM products ORDER BY rowid"):
        product, tiers = json.loads(row["data"]), json.loads(row["tiers"])
        info = lot_catalogue_fields(product)
        counts = event_counts.get(row["id"], {})
        units = reserved_units.get(row["id"], 0)
        case_size = row["case_size"]
        shown, right, saved = counts.get("shown", 0), counts.get("right", 0), counts.get("saved", 0)
        status, status_label = stock_status(units, case_size, right, saved, shown, counts.get("reserved", 0))
        price_now = current_price(product, tiers, units) / 100
        wholesale = product["price"]
        cost = row["cost"] if row["cost"] else None
        stock_quantity = info["stock_quantity"]
        history_days = [{"date": day, "shown": kinds.get("shown", 0), "right": kinds.get("right", 0),
                         "saved": kinds.get("saved", 0), "reserved": kinds.get("reserved", 0),
                         "cancelled": kinds.get("cancelled", 0)} for day, kinds in sorted(history.get(row["id"], {}).items())]
        lots.append({
            "id": row["id"], "lot_id": info["lot_id"], "name": product["name"], "image": product["image"],
            "category": product["category"], "styles": product["styles"], "occasions": product["occasions"],
            "metals": product.get("metals", []), "texture": product.get("texture", "unknown"),
            "stock_quantity": stock_quantity, "case_size": case_size, "min_case": case_size,
            "wholesale_price": wholesale, "current_price": price_now,
            "reserved_units": units, "shops": shops.get(row["id"], 0),
            "remaining": max(0, case_size - units),
            "pct": min(100, round(100 * units / case_size)) if case_size else 0,
            "status": status, "status_label": status_label, "stage": activation_stage(tiers, units),
            "views": shown, "likes": right, "saves": saved,
            "reserved_events": counts.get("reserved", 0), "cancelled_events": counts.get("cancelled", 0),
            "want_rate": right / shown if shown else None,
            "last_event_at": last_event.get(row["id"]),
            "history": history_days,
            "sample_reservation_value": round(price_now * units, 2),
            "sample_potential_wholesale_value": round(wholesale * case_size, 2),
            "cost_per_unit": cost, "stock_age_days": product.get("stock_age_days"),
            "expected_bestseller": bool(product.get("expected_bestseller")),
            "source": "sample",
        })
    rated = [lot for lot in lots if lot["want_rate"] is not None and lot["views"] >= MIN_VIEWS]
    rated.sort(key=lambda lot: (lot["want_rate"], lot["saves"], lot["views"]), reverse=True)
    top = {lot["id"] for lot in rated[:3]}
    for lot in lots:
        lot["overlooked"] = lot["id"] in top and not lot["expected_bestseller"]
        lot["small_sample"] = lot["want_rate"] is not None and lot["views"] < MIN_VIEWS
        if lot["overlooked"]:
            lot["why_flagged"] = (
                f"Flag rule: top 3 by want rate (likes / views) with at least {MIN_VIEWS} views, and not marked as an expected bestseller. "
                f"Here: {lot['likes']} likes from {lot['views']} views ({lot['want_rate'] * 100:.0f}%) plus {lot['saves']} saves. "
                "This is a recorded sample signal, not a forecast.")
        elif lot["status"] == "activated":
            lot["why_flagged"] = f"Reservations reached the activation target: {lot['reserved_units']} / {lot['case_size']} units from {lot['shops']} shops. No payment has been collected."
        elif lot["status"] == "building":
            lot["why_flagged"] = f"Demand is forming: {lot['reserved_units']} / {lot['case_size']} units reserved, {lot['likes']} likes, {lot['saves']} saves recorded."
        else:
            lot["why_flagged"] = "No recorded demand yet on this lot in the demo sample."
    highlighted = next((lot for lot in lots if lot["overlooked"]), None)
    if highlighted is None:
        with_signal = [lot for lot in lots if lot["views"] or lot["likes"] or lot["saves"] or lot["reserved_units"]]
        with_signal.sort(key=lambda lot: (lot["reserved_units"], lot["likes"] + lot["saves"], lot["views"]), reverse=True)
        highlighted = with_signal[0] if with_signal else None
    costs_recorded = all(lot["cost_per_unit"] is not None and lot["stock_quantity"] is not None for lot in lots) and bool(lots)
    ages_recorded = all(lot["stock_age_days"] is not None for lot in lots) and bool(lots)
    inventory_cost = round(sum(lot["cost_per_unit"] * lot["stock_quantity"] for lot in lots), 2) if costs_recorded else SAMPLE_INVENTORY_COST
    activated = [lot for lot in lots if lot["status"] == "activated"]
    potential = sum(lot["wholesale_price"] * lot["case_size"] for lot in activated) if activated else 0
    activity = [{"product_id": row["product"], "lot_id": lot_id_of(json.loads(row["data"])),
                 "name": json.loads(row["data"])["name"], "type": row["type"], "created": row["created"]}
                for row in db.execute("""
                    SELECT e.product,e.type,e.created,p.data FROM events e JOIN products p ON p.id=e.product
                    WHERE e.type IN ('reserved','cancelled') ORDER BY e.id DESC LIMIT 30
                """)]
    return {
        "source": "sample", "cost_data": inventory_cost is not None, "stock_age_data": ages_recorded,
        "purchase_data": False,
        "totals": {
            "inventory_cost_value": inventory_cost,
            "potential_wholesale_value": round(potential, 2),
            "potential_basis": "sample wholesale price x activation target, threshold-reached lots only",
            "sample_reservation_value": round(sum(lot["sample_reservation_value"] for lot in lots), 2),
            "lots_total": len(lots), "lots_stagnant": sum(lot["status"] == "stagnant" for lot in lots),
            "lots_building": sum(lot["status"] == "building" for lot in lots),
            "lots_activated": len(activated),
            "lots_near_activation": sum(lot["status"] == "building" and lot["pct"] >= 50 for lot in lots),
            "reservations_forming": sum(lot["reserved_units"] for lot in lots),
            "lots_with_reservations": sum(lot["reserved_units"] > 0 for lot in lots),
            "shops_reserving": shops_reserving,
            "views": totals_events.get("shown", 0), "likes": totals_events.get("right", 0),
            "saves": totals_events.get("saved", 0), "enquiries": None, "purchases": None,
            "first_event_at": period["first"], "last_event_at": period["last"],
        },
        "lots": lots, "overlooked": [lot["id"] for lot in lots if lot["overlooked"]],
        "highlighted": None if highlighted is None else highlighted["id"],
        "highlight_kind": None if highlighted is None else ("overlooked" if highlighted["overlooked"] else "signal"),
        "reservation_activity": activity,
        "min_views": MIN_VIEWS,
    }
