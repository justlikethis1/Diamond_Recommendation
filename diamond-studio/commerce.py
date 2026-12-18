import hashlib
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
DEMAND_WINDOW_HOURS = 24 * 7
RELATIONSHIP_LIMIT = 8
SUPPLIERS = (
    {"id": "supplier-a", "name": "Aurum Sample Traders", "code": "A", "note": "DEMO DATA sample supplier"},
    {"id": "supplier-b", "name": "Lumen Sample Supply", "code": "B", "note": "DEMO DATA sample supplier"},
    {"id": "supplier-c", "name": "Meridian Sample Supply", "code": "C", "note": "DEMO DATA sample supplier"},
)
DEMO_RETAILERS = tuple((f"demo-retailer-{letter}", f"Retailer {letter.upper()}") for letter in "abcde")
REQUEST_CATEGORIES = ("ring", "necklace", "earrings", "bracelet", "other")
RELATIONSHIP_TYPES = ("similar", "related", "potential_alternative", "incompatible")
OPPORTUNITY_COMPATIBILITY = RELATIONSHIP_TYPES + ("not_suitable", "compatible")


def tier_rows(price, size=CASE_SIZE):
    """Activation thresholds scaled to the minimum order. For 6 units: 2 / 4 / 6."""
    if size < 3:
        return [{"quantity": size, "price_cents": round(price * 100), "label": TIER_RATIOS[-1][2]}]
    first = max(1, round(size / 3))
    second = max(first + 1, round(2 * size / 3))
    if second >= size:
        second = size - 1
    quantities = (first, second, size)
    return [{"quantity": quantity, "price_cents": round(price * percent / 100) * 100, "label": label}
            for quantity, percent, label in zip(quantities, (80, 65, 50), (row[2] for row in TIER_RATIOS))]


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
                deadline TEXT, days INTEGER, source TEXT NOT NULL,
                supplier_id TEXT NOT NULL DEFAULT 'supplier-a'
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
            CREATE TABLE IF NOT EXISTS suppliers (
                id TEXT PRIMARY KEY, name TEXT NOT NULL, metadata TEXT NOT NULL DEFAULT '{}'
            );
            CREATE TABLE IF NOT EXISTS product_intelligence (
                product_id TEXT PRIMARY KEY REFERENCES products(id) ON DELETE CASCADE,
                supplier_id TEXT NOT NULL, original_description TEXT, price INTEGER,
                available_quantity INTEGER, moq INTEGER, original_image TEXT,
                ai_attributes TEXT, ai_description TEXT, ai_confidence TEXT,
                ai_status TEXT NOT NULL DEFAULT 'not_generated', ai_updated_at TEXT,
                created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
            );
            CREATE TABLE IF NOT EXISTS demand_requests (
                id INTEGER PRIMARY KEY, retailer_id TEXT NOT NULL REFERENCES clients(id),
                requested_category TEXT, requested_attributes TEXT NOT NULL DEFAULT '[]',
                target_price INTEGER, desired_quantity INTEGER, description TEXT NOT NULL,
                status TEXT NOT NULL DEFAULT 'open', created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
            );
            CREATE TABLE IF NOT EXISTS demand_clusters (
                id INTEGER PRIMARY KEY, cluster_name TEXT NOT NULL, characteristics TEXT NOT NULL,
                product_ids TEXT NOT NULL, confidence TEXT NOT NULL,
                evidence TEXT NOT NULL, limitations TEXT NOT NULL, signal_summary TEXT NOT NULL,
                model_evidence TEXT NOT NULL DEFAULT '[]', summary TEXT NOT NULL DEFAULT '',
                created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
                updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
            );
            CREATE TABLE IF NOT EXISTS product_relationships (
                id INTEGER PRIMARY KEY, product_a TEXT NOT NULL REFERENCES products(id),
                product_b TEXT NOT NULL REFERENCES products(id), relationship_type TEXT NOT NULL,
                similarity_score REAL NOT NULL, shared_characteristics TEXT NOT NULL DEFAULT '[]',
                important_differences TEXT NOT NULL DEFAULT '[]', explanation TEXT NOT NULL,
                confidence TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
                updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
                UNIQUE(product_a, product_b)
            );
            CREATE TABLE IF NOT EXISTS supply_opportunities (
                id INTEGER PRIMARY KEY, cluster_id INTEGER NOT NULL REFERENCES demand_clusters(id) ON DELETE CASCADE,
                product_id TEXT NOT NULL REFERENCES products(id), supplier_id TEXT NOT NULL,
                compatibility TEXT NOT NULL, explanation TEXT NOT NULL, confidence TEXT NOT NULL,
                demand_summary TEXT NOT NULL, available_quantity INTEGER, moq INTEGER NOT NULL,
                confirmed_quantity INTEGER NOT NULL, remaining_quantity INTEGER NOT NULL,
                interested_retailers INTEGER NOT NULL,                 approved_retailers INTEGER NOT NULL DEFAULT 0,
                opportunity_status TEXT NOT NULL DEFAULT 'open',
                supplier_response TEXT NOT NULL DEFAULT 'open',
                created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
                updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
                UNIQUE(cluster_id, product_id)
            );
            CREATE TABLE IF NOT EXISTS alternative_approvals (
                id INTEGER PRIMARY KEY, client TEXT NOT NULL REFERENCES clients(id),
                request_id INTEGER REFERENCES demand_requests(id) ON DELETE SET NULL,
                product_id TEXT NOT NULL REFERENCES products(id), decision TEXT NOT NULL,
                created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
                updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
            );
            CREATE TABLE IF NOT EXISTS ai_analyses (
                key TEXT PRIMARY KEY, signature TEXT NOT NULL, payload TEXT NOT NULL,
                source TEXT NOT NULL DEFAULT 'model', updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
            );
            CREATE INDEX IF NOT EXISTS idx_events_product ON events(product);
            CREATE INDEX IF NOT EXISTS idx_reservations_product ON reservations(product);
            CREATE INDEX IF NOT EXISTS idx_demand_requests_retailer ON demand_requests(retailer_id);
            CREATE INDEX IF NOT EXISTS idx_relationships_pair ON product_relationships(product_a, product_b);
        """)
        # Older demo databases reserved one unit per shop. Add quantity without losing rows.
        columns = {column["name"] for column in db.execute("PRAGMA table_info(reservations)")}
        if "quantity" not in columns:
            db.execute("ALTER TABLE reservations ADD COLUMN quantity INTEGER NOT NULL DEFAULT 1")
        product_columns = {column["name"] for column in db.execute("PRAGMA table_info(products)")}
        if "supplier_id" not in product_columns:
            db.execute("ALTER TABLE products ADD COLUMN supplier_id TEXT NOT NULL DEFAULT 'supplier-a'")
        opportunity_columns = {column["name"] for column in db.execute("PRAGMA table_info(supply_opportunities)")}
        if "supplier_response" not in opportunity_columns:
            db.execute("ALTER TABLE supply_opportunities ADD COLUMN supplier_response TEXT NOT NULL DEFAULT 'open'")
        for supplier in SUPPLIERS:
            metadata = json.dumps({key: supplier[key] for key in ("code", "note")}, ensure_ascii=False)
            db.execute("INSERT INTO suppliers(id,name,metadata) VALUES (?,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name, metadata=excluded.metadata",
                       (supplier["id"], supplier["name"], metadata))
        if db.execute("SELECT 1 FROM meta WHERE key='revision'").fetchone() is None:
            db.execute("INSERT INTO meta VALUES ('revision','1')")
            db.execute("INSERT INTO meta VALUES ('themes',?)", (json.dumps(THEMES, ensure_ascii=False),))
        # Keep the sample catalogue in step with catalog.json. Added sample lots join an
        # existing demo database without dropping recorded interest or reservations.
        for product in json.loads((ROOT / "catalog.json").read_text(encoding="utf-8")):
            product = dict(product)
            supplier_id = product.get("supplier_id") or "supplier-a"
            product["supplier_id"] = supplier_id
            row = db.execute("SELECT id FROM products WHERE id=?", (product["id"],)).fetchone()
            if row is None:
                tiers = tier_rows(product["price"])
                db.execute("INSERT INTO products (id,data,cost,floor,case_size,tiers,deadline,days,source,supplier_id) VALUES (?,?,?,?,?,?,?,?,?,?)", (
                    product["id"], json.dumps(product, ensure_ascii=False), 0, tiers[-1]["price_cents"],
                    CASE_SIZE, json.dumps(tiers), None, None, "sample", supplier_id,
                ))
            else:
                db.execute("UPDATE products SET data=?, supplier_id=? WHERE id=?",
                           (json.dumps(product, ensure_ascii=False), supplier_id, product["id"]))
            _sync_product_intelligence(db, product["id"], supplier_id, product)


def _sync_product_intelligence(db, product_id, supplier_id, product):
    """Keep supplier-provided fields separate from any saved AI attributes."""
    db.execute("""
        INSERT INTO product_intelligence(product_id,supplier_id,original_description,price,available_quantity,moq,original_image)
        VALUES (?,?,?,?,?,?,?)
        ON CONFLICT(product_id) DO UPDATE SET supplier_id=excluded.supplier_id,
            original_description=excluded.original_description, price=excluded.price,
            available_quantity=excluded.available_quantity, moq=excluded.moq,
            original_image=excluded.original_image
    """, (product_id, supplier_id, product.get("description", ""), product.get("price"),
          product.get("stock_quantity"), CASE_SIZE, product.get("image")))


def lot_id_of(product):
    """The short lot code shown on the trading floor. Uploaded lots get one from their id."""
    if product.get("lot_id"):
        return product["lot_id"]
    return "LOT-" + product["id"].split("-")[-1].upper()


def add_product(path, product, case_size=CASE_SIZE, supplier_id="supplier-a", ai_intelligence=None):
    """Add one product with MOQ-based tiers, then bump the revision so open pages sync."""
    if not isinstance(case_size, int) or isinstance(case_size, bool) or case_size < 3 or case_size > 1000:
        raise CommerceError("Minimum order must be a whole number from 3 to 1,000 units.")
    product = dict(product)
    product["supplier_id"] = supplier_id
    tiers = tier_rows(product["price"], case_size)
    with connect(path) as db:
        db.execute("BEGIN IMMEDIATE")
        if not db.execute("SELECT 1 FROM suppliers WHERE id=?", (supplier_id,)).fetchone():
            raise CommerceError("Choose a supplier from the demo list.")
        db.execute("INSERT INTO products (id,data,cost,floor,case_size,tiers,deadline,days,source,supplier_id) VALUES (?,?,?,?,?,?,?,?,?,?)", (
            product["id"], json.dumps(product, ensure_ascii=False), 0, tiers[-1]["price_cents"],
            case_size, json.dumps(tiers), None, None, "sample", supplier_id,
        ))
        _sync_product_intelligence(db, product["id"], supplier_id, product)
        db.execute("UPDATE product_intelligence SET moq=? WHERE product_id=?", (case_size, product["id"]))
        if ai_intelligence is not None:
            _save_intelligence_row(db, product["id"], ai_intelligence)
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
    row = db.execute("SELECT case_size, data FROM products WHERE id=?", (product,)).fetchone()
    if not row:
        raise CommerceError("This product does not exist. Refresh the page.", 409)
    stock = json.loads(row["data"]).get("stock_quantity")
    capacity = row["case_size"]
    if isinstance(stock, int) and not isinstance(stock, bool) and stock >= 0:
        capacity = min(capacity, stock)
    existing = db.execute("SELECT quantity FROM reservations WHERE client=? AND product=?", (client, product)).fetchone()
    held_by_others = db.execute(
        "SELECT COALESCE(SUM(quantity),0) FROM reservations WHERE product=? AND client!=?", (product, client)).fetchone()[0]
    remaining = max(0, capacity - held_by_others)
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
    db.execute("DELETE FROM alternative_approvals")
    db.execute("DELETE FROM supply_opportunities")
    db.execute("DELETE FROM demand_clusters")
    db.execute("DELETE FROM demand_requests")
    db.execute("DELETE FROM product_relationships")
    db.execute("DELETE FROM ai_analyses")
    db.execute("DELETE FROM reservations")
    db.execute("DELETE FROM events")
    db.execute("DELETE FROM clients WHERE id LIKE 'demo-retailer-%'")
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


# ---------------------------------------------------------------------------
# Demand intelligence (deterministic backend logic)
# AI only proposes relationships, clusters, explanations and wording.
# Every count, quantity, MOQ result and reservation remains backend-owned.
# ---------------------------------------------------------------------------

METAL_COLOURS = {"gold": "warm gold", "rose": "rose gold", "silver": "silver/white"}


def _loads(value, fallback):
    try:
        parsed = json.loads(value) if value else fallback
    except (TypeError, ValueError):
        return fallback
    return parsed


def _now():
    return _stamp(datetime.now(timezone.utc))


def sample_attributes(product):
    """Structured attributes from the fixed sample catalogue tags, not AI output."""
    styles = list(product.get("styles") or [])
    metals = list(product.get("metals") or [])
    scales = list(product.get("scales") or [])
    return {
        "category": product.get("category") or "unknown",
        "subcategory": product.get("subcategory") or product.get("name", "unknown"),
        "design_style": styles,
        "shape": list(product.get("shapes") or []),
        "visible_colour": [METAL_COLOURS.get(metal, metal) for metal in metals],
        "material_claim": "unverified",
        "texture": [product.get("texture") or "unknown"],
        "design_scale": scales[0] if scales else "balanced",
        "occasion": list(product.get("occasions") or []),
        "visual_description": product.get("description") or "",
        "distinctive_features": [],
        "uncertain_attributes": ["actual metal composition"],
    }


def _save_intelligence_row(db, product_id, intelligence):
    db.execute("""
        UPDATE product_intelligence SET ai_attributes=?, ai_description=?, ai_status='generated', ai_updated_at=?
        WHERE product_id=?
    """, (json.dumps(intelligence, ensure_ascii=False), intelligence.get("visual_description", ""), _now(), product_id))


def save_product_intelligence(db, product_id, intelligence):
    row = db.execute("SELECT 1 FROM product_intelligence WHERE product_id=?", (product_id,)).fetchone()
    if not row:
        raise CommerceError("This product does not exist. Refresh the page.", 404)
    _save_intelligence_row(db, product_id, intelligence)
    _bump_revision(db)
    return next(item for item in product_records(db) if item["id"] == product_id)


def product_intelligence_input(db, product_id):
    if not isinstance(product_id, str):
        raise CommerceError("Choose one product.")
    row = db.execute("""SELECT p.id, p.data, p.case_size, i.original_description, i.available_quantity
                        FROM products p LEFT JOIN product_intelligence i ON i.product_id=p.id WHERE p.id=?""", (product_id,)).fetchone()
    if not row:
        raise CommerceError("This product does not exist. Refresh the page.", 409)
    product = json.loads(row["data"])
    return {"id": row["id"], "name": product["name"], "image": product["image"],
            "description": row["original_description"] or product.get("description", ""),
            "available_quantity": row["available_quantity"], "moq": row["case_size"],
            "supplier_id": product.get("supplier_id")}


def product_records(db):
    suppliers = {row["id"]: row["name"] for row in db.execute("SELECT id,name FROM suppliers")}
    intelligence = {row["product_id"]: row for row in db.execute("SELECT * FROM product_intelligence")}
    reserved = {}
    for row in db.execute("SELECT product,COALESCE(SUM(quantity),0) units,COUNT(DISTINCT client) shops FROM reservations GROUP BY product"):
        reserved[row["product"]] = row
    records = []
    for row in db.execute("SELECT * FROM products ORDER BY rowid"):
        product = json.loads(row["data"])
        info = intelligence.get(row["id"])
        ai_attributes = _loads(info["ai_attributes"], None) if info else None
        if isinstance(ai_attributes, dict):
            attributes, source = ai_attributes, "ai"
        else:
            attributes, source = sample_attributes(product), "sample_tags"
        held = reserved.get(row["id"])
        records.append({
            "id": row["id"], "lot_id": lot_id_of(product), "name": product["name"],
            "image": product["image"], "category": product.get("category", "unknown"),
            "subcategory": (attributes.get("subcategory") if isinstance(attributes, dict) else None) or product.get("subcategory", ""),
            "price": product["price"], "description": product.get("description", ""),
            "available_quantity": product.get("stock_quantity") if isinstance(product.get("stock_quantity"), int) else None,
            "moq": row["case_size"], "supplier_id": row["supplier_id"],
            "supplier_name": suppliers.get(row["supplier_id"], "Sample supplier"),
            "attributes": attributes, "attribute_source": source,
            "ai_status": info["ai_status"] if info else "not_generated",
            "reserved_units": held["units"] if held else 0,
            "reserved_retailers": held["shops"] if held else 0,
            "expected_bestseller": bool(product.get("expected_bestseller")),
            "styles": product.get("styles", []), "metals": product.get("metals", []),
            "occasions": product.get("occasions", []), "scales": product.get("scales", []),
            "texture": product.get("texture", "unknown"),
        })
    return records


def _window_start(window_hours):
    return _stamp(datetime.now(timezone.utc) - timedelta(hours=window_hours))


def signal_aggregates(db, window_hours=DEMAND_WINDOW_HOURS):
    """Verified counts from recorded events, reservations and requests only.

    A retailer counts once per product and signal, and once in a cluster total,
    even when that retailer interacted with several products or repeated a view.
    """
    start = _window_start(window_hours)
    event_users = {}
    first_event = last_event = None
    period = db.execute("SELECT MIN(created) first,MAX(created) last FROM events WHERE created >= ?", (start,)).fetchone()
    if period:
        first_event, last_event = period["first"], period["last"]
    events = db.execute("SELECT client,product,type,created FROM events WHERE created >= ? AND type IN ('shown','right','saved','passed')", (start,)).fetchall()
    for row in events:
        bucket = event_users.setdefault(row["product"], {"views": set(), "likes": set(), "saves": set(), "skips": set()})
        key = {"shown": "views", "right": "likes", "saved": "saves", "passed": "skips"}[row["type"]]
        bucket[key].add(row["client"])
    reservations = {}
    for row in db.execute("SELECT client,product,quantity FROM reservations"):
        bucket = reservations.setdefault(row["product"], {"clients": set(), "units": 0})
        bucket["clients"].add(row["client"])
        bucket["units"] += row["quantity"]
    requests = db.execute("SELECT * FROM demand_requests WHERE status='open' ORDER BY id").fetchall()
    clients = set()
    for bucket in event_users.values():
        for values in bucket.values():
            clients.update(values)
    for bucket in reservations.values():
        clients.update(bucket["clients"])
    for request in requests:
        clients.add(request["retailer_id"])
    labels = {client: f"R{index}" for index, client in enumerate(sorted(clients), start=1)}

    record_text = {}
    for record in product_records(db):
        record_text[record["id"]] = _searchable_text(record)
    request_rows = []
    for request in requests:
        attributes = _loads(request["requested_attributes"], [])
        matched = [record_id for record_id, text in record_text.items()
                   if _request_matches(request["requested_category"], attributes, text)]
        request_rows.append({
            "id": request["id"], "requested_category": request["requested_category"],
            "requested_attributes": attributes, "target_price": request["target_price"],
            "desired_quantity": request["desired_quantity"], "description": request["description"],
            "status": request["status"], "created_at": request["created_at"],
            "matched_product_ids": matched,
        })
    products = {}
    for record_id in record_text:
        bucket = event_users.get(record_id, {"views": set(), "likes": set(), "saves": set(), "skips": set()})
        held = reservations.get(record_id, {"clients": set(), "units": 0})
        matched_requests = [row["id"] for row in request_rows if record_id in row["matched_product_ids"]]
        products[record_id] = {
            "views": len(bucket["views"]), "likes": len(bucket["likes"]),
            "saves": len(bucket["saves"]), "skips": len(bucket["skips"]),
            "view_labels": sorted(labels[item] for item in bucket["views"]),
            "like_labels": sorted(labels[item] for item in bucket["likes"]),
            "save_labels": sorted(labels[item] for item in bucket["saves"]),
            "reservation_labels": sorted(labels[item] for item in held["clients"]),
            "reservations": len(held["clients"]), "reserved_units": held["units"],
            "request_ids": matched_requests,
            "retailer_labels": sorted({labels[item] for item in bucket["views"] | bucket["likes"] | bucket["saves"] | held["clients"]}),
        }
    return {
        "window_hours": window_hours, "first_event_at": first_event, "last_event_at": last_event,
        "products": products, "requests": request_rows, "labels": labels,
        "contributing_retailers": sum(1 for client in clients if labels.get(client)),
        "confirmed_reservations": sum(len(bucket["clients"]) for bucket in reservations.values()),
        "reservation_records": db.execute("SELECT COUNT(*) FROM reservations").fetchone()[0],
        "reserved_units_total": sum(bucket["units"] for bucket in reservations.values()),
    }


def _searchable_text(record):
    attributes = record.get("attributes") if isinstance(record.get("attributes"), dict) else {}
    values = [record.get("name", ""), record.get("description", ""), record.get("category", ""), record.get("subcategory", "")]
    for key in ("design_style", "shape", "visible_colour", "texture", "occasion", "distinctive_features", "subcategory"):
        value = attributes.get(key)
        if isinstance(value, list):
            values.extend(str(item) for item in value)
        elif isinstance(value, str):
            values.append(value)
    return " ".join(values).lower()


def _request_matches(category, attributes, text):
    if category and category not in ("other", "unknown") and category not in text:
        return False
    tokens = []
    for item in attributes:
        tokens.extend(part for part in re.split(r"[^a-z0-9]+", str(item).lower()) if len(part) >= 3)
    if tokens:
        return any(token in text for token in tokens)
    return bool(category and category not in ("other", "unknown") and category in text)


def relationship_candidates(db, limit=RELATIONSHIP_LIMIT, product_ids=None):
    records = product_records(db)
    by_id = {record["id"]: record for record in records}
    chosen = None
    if product_ids is not None:
        if not isinstance(product_ids, list) or not product_ids or any(not isinstance(item, str) for item in product_ids):
            raise CommerceError("Send a non-empty list of product IDs.")
        if len(set(product_ids)) != len(product_ids) or any(item not in by_id for item in product_ids):
            raise CommerceError("A product ID is not valid. Refresh the page.", 409)
        chosen = set(product_ids)
    # Products with recorded retailer signals are assessed first, so the demo pairs
    # that matter to current demand fit inside the bounded model-call budget.
    active = {row["product"] for row in db.execute("SELECT DISTINCT product FROM events")}
    active.update(row["product"] for row in db.execute("SELECT DISTINCT product FROM reservations"))
    scored = []
    for index, first in enumerate(records):
        for second in records[index + 1:]:
            if chosen is not None and (first["id"] not in chosen or second["id"] not in chosen):
                continue
            if chosen is None and first["category"] != second["category"]:
                continue
            a, b = first.get("attributes") or {}, second.get("attributes") or {}
            shared = 0
            shared += len(set(a.get("design_style") or []) & set(b.get("design_style") or []))
            shared += len(set(a.get("shape") or []) & set(b.get("shape") or []))
            shared += len(set(a.get("visible_colour") or []) & set(b.get("visible_colour") or []))
            shared += len(set(a.get("occasion") or []) & set(b.get("occasion") or []))
            shared += int(bool(a.get("design_scale")) and a.get("design_scale") == b.get("design_scale"))
            if chosen is None and shared == 0:
                continue
            signal_count = int(first["id"] in active) + int(second["id"] in active)
            scored.append((-signal_count, -shared, first["id"], second["id"], first, second))
    scored.sort(key=lambda item: item[:4])
    return [(item[4], item[5]) for item in scored[:limit]]


def save_relationship(db, product_a, product_b, result):
    if product_a > product_b:
        product_a, product_b = product_b, product_a
    now = _now()
    db.execute("""
        INSERT INTO product_relationships(product_a,product_b,relationship_type,similarity_score,
            shared_characteristics,important_differences,explanation,confidence,created_at,updated_at)
        VALUES (?,?,?,?,?,?,?,?,?,?)
        ON CONFLICT(product_a,product_b) DO UPDATE SET relationship_type=excluded.relationship_type,
            similarity_score=excluded.similarity_score, shared_characteristics=excluded.shared_characteristics,
            important_differences=excluded.important_differences, explanation=excluded.explanation,
            confidence=excluded.confidence, updated_at=excluded.updated_at
    """, (product_a, product_b, result["relationship"], result["similarity_score"],
          json.dumps(result["shared_characteristics"], ensure_ascii=False),
          json.dumps(result["important_differences"], ensure_ascii=False),
          result["explanation"], result["confidence"], now, now))


def list_relationships(db):
    names = {record["id"]: record["name"] for record in product_records(db)}
    return [{
        "product_a": row["product_a"], "product_b": row["product_b"],
        "product_a_name": names.get(row["product_a"], row["product_a"]),
        "product_b_name": names.get(row["product_b"], row["product_b"]),
        "relationship": row["relationship_type"], "similarity_score": row["similarity_score"],
        "shared_characteristics": _loads(row["shared_characteristics"], []),
        "important_differences": _loads(row["important_differences"], []),
        "explanation": row["explanation"], "confidence": row["confidence"],
        "updated_at": row["updated_at"],
    } for row in db.execute("SELECT * FROM product_relationships ORDER BY id")]


def cached_analysis(db, key, signature):
    row = db.execute("SELECT payload,source,updated_at FROM ai_analyses WHERE key=? AND signature=?", (key, signature)).fetchone()
    if not row:
        return None
    return {"payload": _loads(row["payload"], {}), "source": row["source"], "updated_at": row["updated_at"]}


def save_analysis(db, key, signature, payload, source="model"):
    db.execute("""
        INSERT INTO ai_analyses(key,signature,payload,source,updated_at) VALUES (?,?,?,?,?)
        ON CONFLICT(key) DO UPDATE SET signature=excluded.signature,payload=excluded.payload,
            source=excluded.source,updated_at=excluded.updated_at
    """, (key, signature, json.dumps(payload, ensure_ascii=False), source, _now()))


def _signature(value):
    return hashlib.sha256(json.dumps(value, sort_keys=True, ensure_ascii=False).encode("utf-8")).hexdigest()


def demand_context(db):
    records = product_records(db)
    aggregates = signal_aggregates(db)
    relationships = list_relationships(db)
    products = []
    for record in records:
        metrics = aggregates["products"].get(record["id"], {})
        products.append({
            "id": record["id"], "lot_id": record["lot_id"], "name": record["name"],
            "supplier_id": record["supplier_id"], "supplier_name": record["supplier_name"],
            "category": record["category"], "subcategory": record["subcategory"],
            "price": record["price"], "available_quantity": record["available_quantity"],
            "moq": record["moq"], "description": record["description"],
            "attributes": record["attributes"], "attribute_source": record["attribute_source"],
            "signals": {key: metrics.get(key, 0) for key in ("views", "likes", "saves", "skips", "reservations", "reserved_units")},
            "retailer_labels": metrics.get("retailer_labels", []),
        })
    requests = [{
        "request_id": f"REQ-{row['id']}", "requested_category": row["requested_category"],
        "requested_attributes": row["requested_attributes"], "target_price": row["target_price"],
        "desired_quantity": row["desired_quantity"], "description": row["description"],
        "matched_product_ids": row["matched_product_ids"],
    } for row in aggregates["requests"]]
    context = {
        "observation_window_hours": aggregates["window_hours"],
        "products": products,
        "relationships": [{key: row[key] for key in (
            "product_a", "product_b", "relationship", "similarity_score", "shared_characteristics",
            "important_differences", "explanation", "confidence")} for row in relationships],
        "aggregated_retailer_signals": [{
            "product_id": record["id"], "views": aggregates["products"].get(record["id"], {}).get("views", 0),
            "likes": aggregates["products"].get(record["id"], {}).get("likes", 0),
            "saves": aggregates["products"].get(record["id"], {}).get("saves", 0),
            "reservations": aggregates["products"].get(record["id"], {}).get("reservations", 0),
            "reserved_units": aggregates["products"].get(record["id"], {}).get("reserved_units", 0),
            "retailer_labels": aggregates["products"].get(record["id"], {}).get("retailer_labels", []),
        } for record in products],
        "explicit_unmet_requests": requests,
    }
    signature = _signature({"products": [(item["id"], item["attributes"], item["price"], item["available_quantity"], item["moq"]) for item in products],
                            "relationships": context["relationships"], "signals": context["aggregated_retailer_signals"],
                            "requests": requests})
    return context, signature


def verify_clusters(db, proposals):
    """Replace proposed clusters with backend-verified counts and valid product IDs."""
    records = {record["id"]: record for record in product_records(db)}
    aggregates = signal_aggregates(db)
    incompatible_pairs = {tuple(sorted((row["product_a"], row["product_b"])))
                          for row in db.execute("SELECT product_a,product_b FROM product_relationships WHERE relationship_type='incompatible'")}
    verified = []
    for proposal in proposals:
        product_ids = []
        for product_id in proposal["product_ids"]:
            if product_id not in records or product_id in product_ids:
                continue
            # A product that the relationship analysis marked incompatible with an
            # already accepted product is never grouped into the same cluster.
            if any(tuple(sorted((product_id, kept))) in incompatible_pairs for kept in product_ids):
                continue
            product_ids.append(product_id)
        if not product_ids:
            continue
        view_labels, like_labels, save_labels, held_labels, all_labels = set(), set(), set(), set(), set()
        reserved_units = 0
        for product_id in product_ids:
            metrics = aggregates["products"].get(product_id, {})
            view_labels.update(metrics.get("view_labels", []))
            like_labels.update(metrics.get("like_labels", []))
            save_labels.update(metrics.get("save_labels", []))
            held_labels.update(metrics.get("reservation_labels", []))
            all_labels.update(metrics.get("retailer_labels", []))
            reserved_units += metrics.get("reserved_units", 0)
        matched_requests = [row for row in aggregates["requests"]
                            if set(row["matched_product_ids"]) & set(product_ids)]
        suppliers = sorted({records[product_id]["supplier_name"] for product_id in product_ids})
        summary = {
            "views": len(view_labels), "likes": len(like_labels), "saves": len(save_labels),
            "reservations": len(held_labels), "reserved_units": reserved_units,
            "unmet_requests": len(matched_requests),
        }
        # A demand cluster needs at least one recorded retailer signal or explicit request.
        if not any(summary[key] for key in ("views", "likes", "saves", "reservations", "reserved_units", "unmet_requests")):
            continue
        evidence = [
            f"Backend-verified: {len(all_labels)} unique retailer{'s' if len(all_labels) != 1 else ''} "
            f"recorded signals on {len(product_ids)} product{'s' if len(product_ids) != 1 else ''} "
            f"from {len(suppliers)} supplier{'s' if len(suppliers) != 1 else ''} in the last {aggregates['window_hours']} hours.",
            f"Views {summary['views']}, likes {summary['likes']}, saves {summary['saves']}, "
            f"retailers with confirmed reservations {summary['reservations']} ({reserved_units} units), "
            f"explicit unmet requests {summary['unmet_requests']}. These signal types stay separate.",
        ]
        for product_id in product_ids:
            metrics = aggregates["products"].get(product_id, {})
            record = records[product_id]
            evidence.append(
                f"{record['lot_id']} · {record['name']} ({record['supplier_name']}): "
                f"{metrics.get('views', 0)} view{'s' if metrics.get('views', 0) != 1 else ''}, "
                f"{metrics.get('likes', 0)} like{'s' if metrics.get('likes', 0) != 1 else ''}, "
                f"{metrics.get('saves', 0)} save{'s' if metrics.get('saves', 0) != 1 else ''}, "
                f"{metrics.get('reserved_units', 0)} unit{'s' if metrics.get('reserved_units', 0) != 1 else ''} reserved."
            )
        limitations = list(proposal.get("limitations") or [])
        limitations.append("Grouping is a model estimate. Counts are backend-verified from recorded demo signals. "
                           "A view, like or save is not a purchase. This is a short demo window, not a market forecast.")
        verified.append({
            "cluster_name": proposal["name"], "characteristics": proposal["characteristics"],
            "product_ids": product_ids, "confidence": proposal["confidence"],
            "evidence": evidence, "model_evidence": proposal.get("evidence", []),
            "limitations": limitations, "signal_summary": summary,
            "matched_requests": matched_requests,
        })
    db.execute("DELETE FROM supply_opportunities")
    db.execute("DELETE FROM demand_clusters")
    now = _now()
    for cluster in verified:
        db.execute("""
            INSERT INTO demand_clusters(cluster_name,characteristics,product_ids,confidence,evidence,
                limitations,signal_summary,model_evidence,created_at,updated_at)
            VALUES (?,?,?,?,?,?,?,?,?,?)
        """, (cluster["cluster_name"], json.dumps(cluster["characteristics"], ensure_ascii=False),
              json.dumps(cluster["product_ids"]), cluster["confidence"],
              json.dumps(cluster["evidence"], ensure_ascii=False),
              json.dumps(cluster["limitations"], ensure_ascii=False),
              json.dumps(cluster["signal_summary"], ensure_ascii=False),
              json.dumps(cluster["model_evidence"], ensure_ascii=False), now, now))
    return load_clusters(db)


def _approval_counts(db, product_id):
    approved = db.execute("SELECT COUNT(DISTINCT client) FROM alternative_approvals WHERE product_id=? AND decision='approved'", (product_id,)).fetchone()[0]
    rejected = db.execute("SELECT COUNT(DISTINCT client) FROM alternative_approvals WHERE product_id=? AND decision='rejected'", (product_id,)).fetchone()[0]
    return approved, rejected


def _relationship_for(db, product_id, others):
    best = None
    for other in others:
        if other == product_id:
            continue
        low, high = sorted((product_id, other))
        row = db.execute("SELECT * FROM product_relationships WHERE product_a=? AND product_b=?", (low, high)).fetchone()
        if not row:
            continue
        rank = {"similar": 0, "related": 1, "potential_alternative": 2, "incompatible": 3}
        if best is None or rank.get(row["relationship_type"], 9) < rank.get(best["relationship"], 9):
            best = {"relationship": row["relationship_type"], "similarity_score": row["similarity_score"],
                    "explanation": row["explanation"], "confidence": row["confidence"]}
    return best


def load_clusters(db, client=None):
    records = {record["id"]: record for record in product_records(db)}
    aggregates = signal_aggregates(db)
    suppliers = {row["id"]: row["name"] for row in db.execute("SELECT id,name FROM suppliers")}
    approval_counts = {row["product_id"]: (row["approved"], row["rejected"]) for row in db.execute(
        "SELECT product_id,SUM(decision='approved') approved,SUM(decision='rejected') rejected FROM alternative_approvals GROUP BY product_id")}
    mine = {}
    if client:
        for row in db.execute("SELECT product_id,decision,request_id FROM alternative_approvals WHERE client=?", (client,)):
            mine[row["product_id"]] = {"decision": row["decision"], "request_id": row["request_id"]}
    clusters = []
    for row in db.execute("SELECT * FROM demand_clusters ORDER BY id"):
        product_ids = [item for item in _loads(row["product_ids"], []) if item in records]
        products, supplier_names = [], set()
        for product_id in product_ids:
            record = records[product_id]
            supplier_names.add(record["supplier_name"])
            relationship = _relationship_for(db, product_id, product_ids)
            approved, rejected = approval_counts.get(product_id, (0, 0))
            units = record["reserved_units"]
            moq = record["moq"]
            status = ("minimum_reached" if units >= moq else "approaching_moq" if units > 0 and units / moq >= 0.5
                      else "reservations_started" if units > 0 else "no_reservations")
            products.append({
                "id": product_id, "lot_id": record["lot_id"], "name": record["name"], "image": record["image"],
                "category": record["category"], "price": record["price"], "supplier_id": record["supplier_id"],
                "supplier_name": record["supplier_name"], "available_quantity": record["available_quantity"],
                "moq": moq, "confirmed_units": units, "remaining_quantity": max(0, moq - units),
                "order_status": status, "relationship": relationship,
                "approved_retailers": approved, "rejected_retailers": rejected,
                "my_approval": mine.get(product_id),
                "approval_needed": relationship is not None and relationship["relationship"] in ("related", "potential_alternative"),
                "compatible": relationship is None or relationship["relationship"] != "incompatible",
            })
        matched_requests = []
        for request in aggregates["requests"]:
            if set(request["matched_product_ids"]) & set(product_ids):
                matched_requests.append({key: request[key] for key in (
                    "id", "requested_category", "requested_attributes", "target_price",
                    "desired_quantity", "description", "status")})
        clusters.append({
            "id": row["id"], "name": row["cluster_name"],
            "characteristics": _loads(row["characteristics"], []),
            "product_ids": product_ids, "products": products,
            "suppliers": sorted(supplier_names),
            "retailer_count": len({label for product_id in product_ids for label in aggregates["products"].get(product_id, {}).get("retailer_labels", [])}),
            "signal_summary": _loads(row["signal_summary"], {}),
            "evidence": _loads(row["evidence"], []),
            "model_evidence": _loads(row["model_evidence"], []),
            "confidence": row["confidence"], "limitations": _loads(row["limitations"], []),
            "requests": matched_requests,
            "created_at": row["created_at"], "updated_at": row["updated_at"],
        })
    return clusters


def supply_context(db):
    clusters = load_clusters(db)
    relationships = list_relationships(db)
    products = product_records(db)
    context = {
        "clusters": [{"id": cluster["id"], "name": cluster["name"], "characteristics": cluster["characteristics"],
                      "confidence": cluster["confidence"], "signal_summary": cluster["signal_summary"],
                      "product_ids": cluster["product_ids"], "evidence": cluster["evidence"],
                      "limitations": cluster["limitations"]} for cluster in clusters],
        "products": [{key: record[key] for key in (
            "id", "lot_id", "name", "supplier_id", "supplier_name", "category", "price",
            "available_quantity", "moq", "attributes", "attribute_source", "reserved_units", "description")}
            for record in products],
        "relationships": relationships,
    }
    signature = _signature({"clusters": context["clusters"], "relationships": relationships,
                            "products": [(item["id"], item["attributes"], item["moq"], item["available_quantity"], item["reserved_units"]) for item in products]})
    return context, signature


def verify_opportunities(db, proposals):
    """Store AI compatibility wording with backend-calculated stock, MOQ and reservations."""
    records = {record["id"]: record for record in product_records(db)}
    aggregates = signal_aggregates(db)
    clusters = load_clusters(db)
    cluster_of = {}
    for cluster in clusters:
        for product_id in cluster["product_ids"]:
            cluster_of.setdefault(product_id, cluster)
    by_product = {}
    for proposal in proposals:
        product_id = proposal["product_id"]
        if product_id in cluster_of and product_id not in by_product:
            by_product[product_id] = proposal
    db.execute("DELETE FROM supply_opportunities")
    now = _now()
    for product_id, cluster in cluster_of.items():
        record = records[product_id]
        proposal = by_product.get(product_id)
        if proposal is None:
            compatibility, explanation, confidence = "not_suitable", "The model did not identify this product as compatible with the cluster.", "low"
        else:
            compatibility, explanation, confidence = proposal["compatibility"], proposal["explanation"], proposal["confidence"]
        units = record["reserved_units"]
        moq = record["moq"]
        available = record["available_quantity"]
        if compatibility in ("incompatible", "not_suitable"):
            status = "not_a_substitute"
        elif units >= moq:
            status = "minimum_reached"
        elif units > 0 and units / moq >= 0.5:
            status = "approaching_moq"
        elif units > 0:
            status = "reservations_started"
        else:
            status = "open"
        approved, rejected = _approval_counts(db, product_id)
        metrics = aggregates["products"].get(product_id, {})
        summary = cluster["signal_summary"]
        demand_summary = (
            f"Cluster '{cluster['name']}': {summary.get('views', 0)} views, {summary.get('likes', 0)} likes, "
            f"{summary.get('saves', 0)} saves, {summary.get('reservations', 0)} retailer(s) with reservations, "
            f"{summary.get('unmet_requests', 0)} explicit request(s). This product has {units} of {moq} units reserved."
        )
        db.execute("""
            INSERT INTO supply_opportunities(cluster_id,product_id,supplier_id,compatibility,explanation,
                confidence,demand_summary,available_quantity,moq,confirmed_quantity,remaining_quantity,
                interested_retailers,approved_retailers,opportunity_status,supplier_response,created_at,updated_at)
            VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
        """, (cluster["id"], product_id, record["supplier_id"], compatibility, explanation, confidence,
              demand_summary, available, moq, units, max(0, moq - units),
              len(metrics.get("retailer_labels", [])), approved, status, "open", now, now))
    return list_opportunities(db)


def list_opportunities(db, supplier_id=None):
    clusters = {cluster["id"]: cluster for cluster in load_clusters(db)}
    records = {record["id"]: record for record in product_records(db)}
    results = []
    for row in db.execute("SELECT * FROM supply_opportunities ORDER BY id"):
        record = records.get(row["product_id"])
        cluster = clusters.get(row["cluster_id"])
        if not record or not cluster:
            continue
        if supplier_id and row["supplier_id"] != supplier_id:
            continue
        approved, rejected = _approval_counts(db, row["product_id"])
        results.append({
            "id": row["id"], "cluster_id": row["cluster_id"], "cluster_name": cluster["name"],
            "product_id": row["product_id"], "lot_id": record["lot_id"], "name": record["name"],
            "image": record["image"], "supplier_id": row["supplier_id"], "supplier_name": record["supplier_name"],
            "compatibility": row["compatibility"], "explanation": row["explanation"], "confidence": row["confidence"],
            "demand_summary": row["demand_summary"], "available_quantity": row["available_quantity"],
            "moq": row["moq"], "confirmed_quantity": row["confirmed_quantity"],
            "remaining_quantity": row["remaining_quantity"], "interested_retailers": row["interested_retailers"],
            "approved_retailers": approved, "rejected_retailers": rejected,
                            "opportunity_status": row["opportunity_status"], "supplier_response": row["supplier_response"],
            "recommended": row["compatibility"] in ("similar", "related", "potential_alternative", "compatible") and row["opportunity_status"] != "not_a_substitute",
            "is_own": True,
        })
    return results


def respond_opportunity(db, payload):
    identifier = payload.get("opportunity_id")
    action = payload.get("action")
    if type(identifier) is not int or action not in ("reviewed", "open"):
        raise CommerceError("Choose an opportunity and mark it reviewed or open.")
    row = db.execute("SELECT 1 FROM supply_opportunities WHERE id=?", (identifier,)).fetchone()
    if not row:
        raise CommerceError("This opportunity does not exist. Analyse opportunities again.", 409)
    db.execute("UPDATE supply_opportunities SET supplier_response=?, updated_at=? WHERE id=?", (action, _now(), identifier))
    return {"opportunity_id": identifier, "supplier_response": action}


def public_requests(db, client):
    rows = db.execute("SELECT * FROM demand_requests WHERE retailer_id=? ORDER BY id DESC", (client,)).fetchall()
    result = []
    for row in rows:
        result.append({
            "id": row["id"], "requested_category": row["requested_category"],
            "requested_attributes": _loads(row["requested_attributes"], []),
            "target_price": row["target_price"], "desired_quantity": row["desired_quantity"],
            "description": row["description"], "status": row["status"], "created_at": row["created_at"],
        })
    return result


def create_demand_request(db, client, payload):
    require_consent(db, client)
    category = payload.get("requested_category")
    if category not in REQUEST_CATEGORIES:
        raise CommerceError("Choose a requested category.")
    attributes = payload.get("requested_attributes", [])
    if isinstance(attributes, str):
        attributes = [part.strip() for part in attributes.split(",")]
    if not isinstance(attributes, list) or len(attributes) > 8 or any(not isinstance(item, str) or len(item.strip()) > 40 for item in attributes):
        raise CommerceError("Send up to 8 requested attribute words.")
    attributes = [item.strip() for item in attributes if item.strip()]
    price = payload.get("target_price")
    if price is not None and (type(price) is not int or not 1 <= price <= 1_000_000):
        raise CommerceError("Target price must be a whole number from 1 to 1,000,000 HKD.")
    quantity = payload.get("desired_quantity")
    if quantity is not None and (type(quantity) is not int or not 1 <= quantity <= 100_000):
        raise CommerceError("Desired quantity must be a whole number from 1 to 100,000 units.")
    description = payload.get("description")
    if not isinstance(description, str) or not 5 <= len(description.strip()) <= 300:
        raise CommerceError("Describe the design you want in 5 to 300 characters.")
    db.execute("""
        INSERT INTO demand_requests(retailer_id,requested_category,requested_attributes,target_price,desired_quantity,description)
        VALUES (?,?,?,?,?,?)
    """, (client, category, json.dumps(attributes, ensure_ascii=False), price, quantity, description.strip()))
    _bump_revision(db)
    return public_requests(db, client)[0]


def approve_alternative(db, client, payload):
    require_consent(db, client)
    product_id, decision, request_id = payload.get("product_id"), payload.get("decision"), payload.get("request_id")
    if not isinstance(product_id, str) or not db.execute("SELECT 1 FROM products WHERE id=?", (product_id,)).fetchone():
        raise CommerceError("This product does not exist. Refresh the page.", 409)
    if decision not in ("approved", "rejected", "clear"):
        raise CommerceError("Choose approved or rejected.")
    if decision == "clear":
        db.execute("DELETE FROM alternative_approvals WHERE client=? AND product_id=?", (client, product_id))
        return {"product_id": product_id, "decision": None, "request_id": None,
                "cleared": True, "reservations_changed": False}
    if request_id is not None:
        if type(request_id) is not int:
            raise CommerceError("The request ID is not valid.")
        owned = db.execute("SELECT 1 FROM demand_requests WHERE id=? AND retailer_id=?", (request_id, client)).fetchone()
        if not owned:
            raise CommerceError("This request does not belong to this browser.", 403)
    existing = db.execute(
        "SELECT id FROM alternative_approvals WHERE client=? AND product_id=? AND request_id IS ?",
        (client, product_id, request_id)).fetchone()
    if existing:
        db.execute("UPDATE alternative_approvals SET decision=?, updated_at=? WHERE id=?", (decision, _now(), existing["id"]))
    else:
        db.execute("INSERT INTO alternative_approvals(client,request_id,product_id,decision) VALUES (?,?,?,?)",
                   (client, request_id, product_id, decision))
    # An approval never moves or creates a reservation. Reservations stay on their own product.
    return {"product_id": product_id, "decision": decision, "request_id": request_id,
            "reservations_changed": False}


def retailer_cluster_view(db, client):
    return {"clusters": load_clusters(db, client), "own_requests": public_requests(db, client)}


def supplier_intelligence(db, supplier_id=None):
    if supplier_id is not None and not db.execute("SELECT 1 FROM suppliers WHERE id=?", (supplier_id,)).fetchone():
        raise CommerceError("Choose a supplier from the demo list.")
    clusters = load_clusters(db)
    aggregates = signal_aggregates(db)
    records = product_records(db)
    selected = [record for record in records if supplier_id is None or record["supplier_id"] == supplier_id]
    approaching = [record for record in selected if 0 < record["reserved_units"] < record["moq"] and record["reserved_units"] / record["moq"] >= 0.5]
    market_clusters = [{key: cluster[key] for key in (
        "id", "name", "characteristics", "suppliers", "retailer_count", "signal_summary",
        "evidence", "model_evidence", "confidence", "limitations", "created_at", "updated_at")} |
        {"product_ids": cluster["product_ids"], "products": cluster["products"], "requests": cluster["requests"]}
        for cluster in clusters]
    cached = db.execute("SELECT payload,updated_at FROM ai_analyses WHERE key='supplier_insights'").fetchone()
    insights = _loads(cached["payload"], None) if cached else None
    suppliers = [{key: supplier[key] for key in ("id", "name", "code", "note")} for supplier in SUPPLIERS]
    return {
        "source": "demo_data",
        "supplier_scope": supplier_id,
        "suppliers": suppliers,
        "observation_window_hours": DEMAND_WINDOW_HOURS,
        "market_overview": {
            "active_clusters": len(clusters),
            "contributing_retailers": aggregates["contributing_retailers"],
            "explicit_requests": len(aggregates["requests"]),
            "confirmed_reservations": aggregates["reservation_records"],
            "reserved_units": aggregates["reserved_units_total"],
            "products_approaching_moq": len(approaching),
        },
        "clusters": market_clusters,
        "opportunities": list_opportunities(db, supplier_id),
        "relationships": list_relationships(db),
        "supplier_products": [{key: record[key] for key in (
            "id", "lot_id", "name", "supplier_id", "supplier_name", "category", "moq",
            "available_quantity", "reserved_units", "price")} for record in selected],
        "insights": insights,
        "insights_updated_at": cached["updated_at"] if cached else None,
    }


def seed_demo_scenario(db):
    """Reset the demo and load five clearly labelled sample retailers with real rows."""
    reset_demo(db)
    for identifier, _label in DEMO_RETAILERS:
        db.execute("INSERT INTO clients(id,consent) VALUES (?,1)", (identifier,))

    def seen(client, product):
        exposure = uuid.uuid4().hex
        db.execute("INSERT INTO events(client,product,type,exposure) VALUES (?,?,?,?)",
                   (client, product, "shown", exposure))
        return exposure

    def act(client, product, kind, exposure=None):
        exposure = exposure or seen(client, product)
        db.execute("INSERT INTO events(client,product,type,exposure) VALUES (?,?,?,?)",
                   (client, product, kind, exposure))
        return exposure

    # Retailer A: likes and saves the minimalist sample hoops from Supplier A.
    expose = seen("demo-retailer-a", "design-6")
    act("demo-retailer-a", "design-6", "right", expose)
    act("demo-retailer-a", "design-6", "saved", expose)
    seen("demo-retailer-a", "design-12")
    # Retailer B: reserves two units of the stud earrings from Supplier B.
    expose = act("demo-retailer-b", "design-10", "right")
    db.execute("INSERT INTO reservations(client,product,quantity) VALUES (?,?,?)", ("demo-retailer-b", "design-10", 2))
    act("demo-retailer-b", "design-10", "reserved", expose)
    # Retailer C: likes and saves the drop earrings from Supplier C, and views the statement earrings.
    expose = seen("demo-retailer-c", "design-11")
    act("demo-retailer-c", "design-11", "right", expose)
    act("demo-retailer-c", "design-11", "saved", expose)
    seen("demo-retailer-c", "design-9")
    # Retailer D: records an explicit unmet request for a related earring that is not in stock.
    db.execute("""
        INSERT INTO demand_requests(retailer_id,requested_category,requested_attributes,target_price,desired_quantity,description)
        VALUES (?,?,?,?,?,?)
    """, ("demo-retailer-d", "earrings", json.dumps(["delicate", "rose gold", "everyday"]),
          260, 4, "Delicate rose-gold everyday earrings. None of the current lots match exactly."))
    # Retailer E: shows positive interest across several related products but reserves nothing.
    for product in ("design-10", "design-11"):
        expose = seen("demo-retailer-e", product)
        act("demo-retailer-e", product, "right", expose)
    seen("demo-retailer-e", "design-6")
    seen("demo-retailer-e", "design-13")
    _bump_revision(db)
    aggregates = signal_aggregates(db)
    return {
        "seeded": True, "retailers": len(DEMO_RETAILERS), "products": len(product_records(db)),
        "requests": len(aggregates["requests"]), "source": "demo_data",
        "note": "Five sample retailer identities and sample activity. Not real customers.",
    }
