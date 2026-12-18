# GEMDROP · The Wholesale Stock Exchange

A stock-control and collective-buying demo for small jewellery shops.
Built with Flask, SQLite, Pillow and plain HTML / CSS / JavaScript.
Nine sample lots cost **HK$200–HK$400** per unit (whole HKD).

The default landing page (`/` or `#inventory`) is the supplier
**Trade Desk**. The buyer desk is at `#home` or `#discover`.
The header links switch between supplier and buyer views.

## What is on each side

- **Retailer marketplace** — `#home` (entry and consent), `#discover`
  (Browse Lots: summary, filters, lot cards, open a lot, reserve units),
  `#moodboard` (My Reservations), `#gemid` (Shop Profile: taste signals
  and shop code).
- **Lot detail** (`#recommendations`) — larger lot photo, wholesale
  price per unit, available stock, minimum order, order progress with
  units reserved and units still needed, reservation terms and one clear
  reservation action. Skip, Like and Save feed the Shop Profile.
  Retailer statuses are Newly listed, Early interest, Near minimum order
  and Minimum reached.
- **Supplier Dashboard** (`#inventory`) — sidebar with Overview,
  Inventory Lots, Demand Intelligence and Reservations.
  Overview shows three KPIs (Active lots, Lots receiving buyer interest,
  Lots near minimum order) and links to the three working areas.
  Inventory Lots shows photo upload, AI image tags and style detection,
  the inventory list and lot-grouping preview.
  Demand Intelligence shows Demand detected, Lot performance, Lot
  insights detail, signals and audience signals.
  Reservations shows aggregated reservations, progress towards the
  minimum order and reservation activity history.
  Suppliers see totals only. No shop identity is shown.

## Demo data and honest numbers

- The nine sample lots are labelled **DEMO DATA** with lot IDs
  `LOT-001` to `LOT-009` and a demo stock quantity.
- **Inventory cost value** shows a fixed sample total of **HK$391,000**
  (DEMO DATA). No cost per unit is recorded. **Stock age** shows
  "Data required".
- **Potential wholesale value** uses a labelled sample basis: wholesale
  price × target, for threshold-reached lots only. It is not a forecast.
- A reservation is free. It is **not** a payment. No money is collected
  and no goods have shipped. Supplier approval is a separate step after
  activation.
- Each browser gets a cookie. Two windows count as two shops.

## Start

```bash
cd diamond-studio
/usr/local/bin/python3.10 app.py
```

On Windows: `Set-Location diamond-studio; python app.py`

Open http://127.0.0.1:5050/ . No key is needed for the local demo.

## Reset the database

The sample stock is seeded when `instance/gemdrop-fashion.sqlite3` is
first created. To reseed, stop the server, delete the file, and start
again. This clears all demo counters.

```bash
rm -f instance/gemdrop-fashion.sqlite3
/usr/local/bin/python3.10 app.py
```

On Windows: `Remove-Item instance\gemdrop-fashion.sqlite3` then `python app.py`.

The reservation table gets a `quantity` column on start (default 1).
Old rows keep working.

## AI key and provider settings

The supplier photo upload and the optional AI buttons use one vision
model. Set the key in the environment:

```bash
export DEEPSEEK_API_KEY="sk-..."
```

Or copy `.env.example` to `.env` and put the key after `DEEPSEEK_API_KEY=`.
The server reads `.env` on start.

| Variable | Default | Meaning |
| --- | --- | --- |
| `DEEPSEEK_API_KEY` | empty | API key for the vision model |
| `AI_HOST` | `api.deepseek.com` | API host |
| `AI_MODEL` | `deepseek-flash` | Model name |
| `SUPPLIER_PASSCODE` | empty | If set, the upload form must send this passcode |

Without a key the local demo still works. The upload form and the AI
buttons show an honest error; nothing is added and no tag is invented.

## Add a design from a photo (live upload)

On the supplier Intake tab, pick a photo, type a name and a price in HKD,
then press **Add, tag and detect style**. One model call reads the photo into type,
style, metal, occasion, scale, texture and a short summary. The tag check
runs before any write. If it fails, nothing is added. If it passes, the
design joins the stock list, the photo is saved as
`assets/jewelry/design-*.jpg` (git-ignored), and the revision number goes
up. The buyer Browse Lots page updates within one poll (about 1.5 s).

## Case thresholds

Demo-scaled, case size 6:

| Reserved units | Stage label | Price |
| --- | --- | --- |
| 2 | Batch validated | 80% of the wholesale price |
| 4 | Batch activated | 65% of the wholesale price |
| 6 | Full lot cleared | 50% of the wholesale price |

At 6 / 6 units the lot shows "LOT ACTIVATED · CASE QUANTITY REACHED".
Real thresholds must follow the supplier's real case size.

## 60-second demo sequence

1. Open http://127.0.0.1:5050/ . You are on the Supplier Trade Desk,
   Intake tab. Point at the stock list and the photo upload form. Then
   open Intelligence and point at the KPIs, demand detected and
   "Why flagged?".
2. Open `#discover` in a second window. Open a lot (for example
   `LOT-001`), set units to 6, and press **Like and Reserve**. The lot
   reaches its 6-unit target. The activation banner appears and the
   reservation is not a payment.
3. Go back to the supplier window. Open Intelligence, then Activation:
   the new unit counts show there. The shop identity is not shown.
4. Open `#moodboard` to see My Reservations, and `#gemid` for the Shop
   Profile.

Copy the database to `instance/backup.sqlite3` before the demo if you do
not want to reset it.

## Phones on one network

The server listens on 127.0.0.1 by default. For phones, use a laptop
hotspot:

```bash
HOST=127.0.0.1 ALLOWED_HOSTS="10.0.0.5:5050,127.0.0.1:5050,localhost:5050" python app.py
```

Replace `10.0.0.5` with the laptop's LAN IP (`ipconfig getifaddr en0` on
macOS). Open `http://<laptop IP>:5050` on the phone.

## Privacy

- No sign-up or personal details. Taste comes from likes and saves only.
- Views, likes, saves and reservations are anonymous; suppliers see
  aggregate totals only.
- The old Find Stock, buyer questionnaire, photo upload and invite pages
  were removed from the interface. The backend routes stay for
  compatibility and backend tests.

## Verify

```bash
node --check app.js
/usr/local/bin/python3.10 -m unittest test_app test_commerce -q
/usr/local/bin/python3.10 -m unittest test_browser -q   # needs Playwright and Chromium
```

## Limits

- Sample lots, photos and prices are DEMO DATA. They do not show a real
  product for sale or the real material.
- No checkout, payment, shipping, sales forecast or cash collected.
  Reservations are free and are not sales.
- No CSV upload for stock. No cost or stock-age record is kept, so those
  fields read "Data required".
- Enquiries and purchases are not tracked.
- No currency other than HKD. Prices are sample figures, not quotes.
- AI explains; fixed rules decide the ranking and the lot status.
- Legacy `#moodboard` and `#gemid` pages keep old test hooks and names
  in the code. The visible labels are My Reservations and Shop Profile.

## Credits

- Interface and rules: this repo, plus the upstream
  `jewelry-recommendation-ai` repo (themes, analysis schema, price-unlock
  idea).
- Sample photos: Pexels, free to use under the Pexels licence.
