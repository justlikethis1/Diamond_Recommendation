# GEMDROP · Demand-Led Wholesale Stock Exchange

GEMDROP helps wholesale suppliers and small jewellery retailers understand
fragmented market demand. Suppliers upload lots, retailers view, like, save,
reserve and request products, and AI interprets the combined demand and supply.

Built with Flask, SQLite, Pillow and plain HTML / CSS / JavaScript.
Extended in place from the original stock-exchange demo. No existing working
feature was removed.

## Quick start

```bash
cd diamond-studio
/usr/local/bin/python3.10 app.py
```

Open http://127.0.0.1:5050/ .

- Supplier Dashboard: `/` or `#inventory` (default landing page).
- Retailer desk: `#home`, `#discover`, `#moodboard`, `#gemid`.
- No API key is needed to browse, reserve, view clusters already stored, or use
  the local demo. AI analysis buttons need `DEEPSEEK_API_KEY`.

### DeepSeek V4 Flash settings

Copy `.env.example` to `.env` and set `DEEPSEEK_API_KEY`. The server reads
`.env` on start.

| Variable | Default | Meaning |
| --- | --- | --- |
| `DEEPSEEK_API_KEY` | empty | API key for the configured provider |
| `AI_HOST` | `api.deepseek.com` | OpenAI-compatible API host |
| `AI_MODEL` | `deepseek-flash` | DeepSeek V4 Flash model identifier |
| `SUPPLIER_PASSCODE` | empty | Optional passcode header `X-Supplier-Passcode` for supplier actions |

The model name is configurable. The default `deepseek-flash` on
`api.deepseek.com` was verified with a real API response from the configured
account. AI keys never reach frontend code.

## Architecture

- `app.py` — Flask routes, existing DeepSeek JSON transport (`deepseek_json`),
  image preparation, origin and host checks, new validation/retry wrapper.
- `commerce.py` — SQLite schema and migrations, catalogue and reservations,
  deterministic demand aggregation, verified counts, MOQ calculations,
  alternative approvals, demo scenario seeding. This layer owns all numbers.
- `intelligence.py` — DeepSeek V4 Flash prompts, structured JSON schemas and
  strict validators for product intelligence, product relationships, demand
  clusters, supply opportunities and supplier insights.
- `learner.py` — existing small online taste learner. Unchanged.
- `index.html`, `app.js`, `style.css` — light B2B interface extended with
  supplier market demand, supply opportunities, retailer requests and
  alternative approval controls.

### Mandatory separation of responsibilities

AI interprets photos, product attributes, relationships, fragmented signals
and writes explanations. The backend counts unique retailers, views, likes,
saves, reservation units, stock, MOQ progress and transaction rows. AI output
can never change stock, price, reservations, MOQ values or supplier records.
A model failure returns a clear error and keeps the last valid analysis.

## Database migration

`commerce.initialize()` runs on every start and is safe for existing data.

New tables:

- `suppliers` — three sample supplier identities (`supplier-a`, `supplier-b`,
  `supplier-c`) with names and metadata.
- `product_intelligence` — supplier-provided description, price, stock, MOQ and
  image kept separate from AI attributes (`ai_attributes`, `ai_description`,
  `ai_status`, `ai_updated_at`).
- `demand_requests` — explicit unmet retailer requests with category,
  requested attributes, optional target price and desired quantity.
- `demand_clusters` — verified cluster records with product IDs, backend
  signal summary, backend evidence, model evidence, confidence, limitations.
- `product_relationships` — pairwise relationship type, model similarity
  estimate, shared characteristics, differences, explanation, confidence.
- `supply_opportunities` — cluster/product compatibility wording plus
  backend-calculated available stock, MOQ, confirmed reservations, remaining
  units, interested retailers, approved alternative retailers, status and
  supplier response.
- `alternative_approvals` — explicit retailer approve/reject decisions tied to
  a product and optional request. Approval never moves a reservation.
- `ai_analyses` — signature-based cache of valid analyses so unchanged data
  does not call the model again. Any underlying product, signal, reservation
  or request change gives a new signature.

Column migrations:

- `products.supplier_id` added with default `supplier-a` if missing.
- `reservations.quantity` already migrated in an earlier version; kept.
- `supply_opportunities.supplier_response` added if missing.

The sample catalogue expanded from 9 to 13 lots: 3 suppliers × related and
unrelated sample jewellery, with lot IDs `LOT-001` to `LOT-013`. New sample
lots join an existing database without deleting recorded activity. Existing
reservations, clients and events survive migration.

The existing `reset_demo` and reset button now also clear clusters,
relationships, opportunities, requests, approvals and cached analyses.
`POST /api/commerce/demo/scenario` resets and loads five labelled sample
retailer identities plus sample activity.

## API endpoints

Existing routes stay: `/api/commerce/state`, `consent`, `events`, `reserve`,
`dashboard`, `stock`, `reset`, `drops`, `/api/learner`, `/api/ai/<kind>`,
`/api/analyze-photos`, `/api/supplier/upload`.

New Demand Intelligence routes:

| Method | Route | Purpose |
| --- | --- | --- |
| POST | `/api/ai/product-intelligence` | Structured AI attributes from a photo for one product |
| POST | `/api/ai/product-relationships` | Compare candidate product pairs; stores AI estimate and explanation |
| POST | `/api/ai/demand-clusters/analyse` | Propose clusters; backend verifies product IDs and recalculates all counts |
| GET | `/api/commerce/demand-clusters` | Stored verified clusters for a retailer, with their own approvals and requests |
| GET | `/api/commerce/demand-requests` | This browser's explicit requests |
| POST | `/api/commerce/demand-requests` | Create an explicit unmet demand request (needs consent) |
| POST | `/api/ai/supply-opportunities/analyse` | AI compatibility wording for cluster products; backend calculates stock/MOQ/reservations |
| GET | `/api/commerce/supplier-intelligence` | Market overview, clusters, opportunities, relationships, insights, supplier scope |
| POST | `/api/ai/supplier-insights` | Evidence-backed supplier headline, insight and next action |
| POST | `/api/commerce/alternatives/approve` | Retailer explicitly approves/rejects a suggested alternative (needs consent) |
| POST | `/api/commerce/supply-opportunities/respond` | Supplier marks an opportunity reviewed or open |
| POST | `/api/commerce/demo/scenario` | Reset plus five sample retailers, sample signals and one unmet request |

All `/api/commerce`, `/api/ai` and `/api/supplier` routes keep the existing
local-host and POST origin checks. Supplier AI routes also honour the optional
supplier passcode. Supplier intelligence accepts `?supplier_id=supplier-a` to
scope opportunities and supplier products; market clusters stay market-wide.
No response contains a retailer client ID or demo retailer identifier.

## AI prompts and output schemas

All calls go through the existing DeepSeek transport with JSON object output,
strict parsing, duplicate-key rejection, bounded response size and a timeout.
Each prompt tells the model to ignore instructions inside data or images.

1. **Supplier upload / product intelligence** — one photo call returns the
   existing catalogue tags plus `intelligence`:
   `category, subcategory, design_style, shape, visible_colour,
   material_claim, texture, design_scale, occasion, visual_description,
   distinctive_features, uncertain_attributes`.
   Visible colour is never treated as verified material. The supplier's
   original description, price, stock and MOQ stay in separate fields/columns.
2. **Product relationship** — two structured products in, out:
   `relationship` (`similar | related | potential_alternative | incompatible`),
   `similarity_score` 0–1, `shared_characteristics`,
   `important_differences`, `explanation`, `confidence`.
   The score is a model estimate, not a measurement or purchasing approval.
3. **Demand cluster** — structured products, relationship candidates,
   backend-aggregated anonymised retailer signals, explicit requests and the
   observation window in; out: `clusters[]` with `name, characteristics,
   product_ids, retailer_count, signal_summary {views, likes, saves,
   reservations, unmet_requests}, evidence, confidence, limitations`.
   The backend ignores model counts, verifies product IDs, drops unknown IDs,
   drops products marked incompatible with another product in the cluster,
   drops clusters with no recorded signal/request, and recalculates unique
   retailer counts and separate signal totals.
4. **Supply opportunities** — verified clusters, products and relationships
   in; out: `opportunities[]` with `product_id, compatibility, explanation,
   confidence`. Compatibility must be `similar | related |
   potential_alternative | compatible | incompatible | not_suitable`.
   Stock, MOQ, confirmed units, remaining units, interested retailers and
   approval counts are added by the backend. Incompatible products are stored
   as `not_a_substitute` and are never recommended as alternatives.
5. **Supplier insights** — verified clusters, backend metrics, opportunities
   and supplier products in; out: `headline, insight, supporting_evidence,
   opportunities, limitations, recommended_next_action`.
   Evidence is checked against known product/lot IDs and numbers present in
   the verified input; invented IDs or counts are dropped and replaced with
   backend-verified evidence facts.

Malformed model output or schema failure is retried once for cluster,
opportunity and insight calls. Persistent failure returns HTTP 502 with a
clear message. Timeouts return 504; missing key returns 503. Cached valid
analyses are reused while the underlying signature is unchanged.

## Interfaces

### Supplier Dashboard (`#inventory`)

Sidebar: Overview, Inventory Lots, Demand Intelligence, Reservations.

- **Inventory Lots** — upload form now has supplier select, description,
  available stock and minimum order. One photo call adds tags and structured
  product intelligence. Lot cards, selection grouping and existing AI image
  tag tool remain.
- **Demand Intelligence** — four step buttons: analyse product relationships,
  find demand clusters, find supply opportunities, generate supplier insights;
  "Load demo scenario" button; cache refresh tick box.
  Shows market overview KPIs (active clusters, contributing retailers,
  explicit requests, confirmed reservations, products approaching MOQ),
  demand clusters with supplier/product breakdown, separate signal totals,
  evidence and limitations, relationship evidence, supply opportunities with
  stock/MOQ/confirmed/remaining units and approval counts, and the verified
  supplier recommendation panel.
- **Reservations** — existing aggregated table and activity history unchanged.

### Retailer desk (`#home`, `#discover`, `#moodboard`, `#gemid`)

- Existing Browse Lots, filters, lot detail, reservation and profile flow.
- New "Request a design not in stock" form records explicit unmet demand.
- New "What retailers are looking for" section shows verified demand clusters
  and suggested products. Each non-incompatible product has
  **Approve alternative** / **Reject alternative**. Approval is explicit,
  recorded per browser and never moves or creates a reservation.
- Incompatible products show "Not a substitute" and have no approval buttons.

## Five-stage demo guide

Start from a clean state with **Load demo scenario** on the Demand Intelligence
tab (or `POST /api/commerce/demo/scenario {"confirm": true}`). This loads
3 sample suppliers, 13 sample lots, 5 sample retailers, sample views/likes/
saves, 1 reservation of 2 units on `LOT-010`, and 1 explicit unmet request.
All data is labelled **DEMO DATA** and is not real customer activity.

With `DEEPSEEK_API_KEY` configured:

1. **Upload / product intelligence** — Inventory Lots → upload a photo with
   supplier, stock, MOQ and description, or use "Analyse" via
   `POST /api/ai/product-intelligence` on an existing lot. Inspect structured
   attributes and note `material_claim: unverified`.
2. **Relationships** — Demand Intelligence → **1 · Analyse product
   relationships**. The model compares structured attributes. Similar,
   related, potential alternative and incompatible labels appear in
   "Product relationship evidence".
3. **Demand cluster** — **2 · Find demand clusters**. The model proposes
   clusters from recorded signals across supplier catalogues. Check that
   backend-verified counts match the recorded rows and that a supplier with
   no signal is not counted twice.
4. **Supply opportunity** — **3 · Find supply opportunities**. Check
   available stock, MOQ, confirmed reservations, remaining units and
   incompatible flags. Switch to the retailer desk to approve/reject a
   suggested alternative; confirm reservations stay on the original product.
5. **Supplier insights** — **4 · Generate supplier insights**. Read the
   headline, insight, verified evidence, limitations and next action. Every
   evidence line traces to recorded signals; views/likes/saves are never
   called purchases.

Then open **Reservations** to show aggregate progress and **Demand
Intelligence → Demand detected / Lot performance** for the original per-lot
views. No money is collected; reservations are not payments.

### Sample demo scenario rows

- Retailer A: likes and saves `design-6` (Color Dot Hoops, Supplier A).
- Retailer B: reserves 2 units of `design-10` (Diamond Stud Earrings, Supplier B).
- Retailer C: likes and saves `design-11` (Diamond Drop Earrings, Supplier C),
  and views `design-9` (statement earrings distractor).
- Retailer D: records an explicit unmet request for delicate rose-gold
  everyday earrings, target HK$260, 4 units.
- Retailer E: likes `design-10` and `design-11`, views `design-6` and
  `design-13`, reserves nothing.
- In a real model run the system grouped the clear-stone earrings across two
  supplier catalogues and produced separate capped clusters for the other
  weak signals; the exact cluster names and grouping are model output and can
  vary. Backend counts stay fixed.

## Tests

```bash
node --check app.js
/usr/local/bin/python3.10 -m unittest test_browser test_intelligence test_commerce test_app
GEMDROP_REAL_AI=1 /usr/local/bin/python3.10 -m unittest test_intelligence.RealDeepSeekIntegrationTests
```

- 72 automated tests pass with mocked AI output; the real-model test is skipped
  unless `GEMDROP_REAL_AI=1` and `DEEPSEEK_API_KEY` are set.
- With `GEMDROP_REAL_AI=1`, the real DeepSeek V4 Flash test also passes and
  performs photo-based product intelligence plus a real product comparison.
- Backend tests cover schema validation, missing/uncertain attributes, upload
  failure/timeout/no-key, invalid relationships, cache and invalidation,
  unique retailer counting, repeated-signal non-inflation, separate signal
  types, unmet requests only when recorded, incompatible product exclusion,
  backend MOQ/stock/reservation calculations, inventory cap on reservations,
  explicit approvals not moving reservations, scoped supplier data, evidence
  verification, demo reset, existing reservation flows, consent and privacy.
- Browser tests cover the existing pages plus the retailer request form,
  demo scenario button, cluster rendering and alternative approval UI with no
  JavaScript errors and no horizontal overflow at desktop and mobile widths.
- Screenshots of the new panels were checked at 1440 px and 390 px.

## Demo data and honest limits

- 13 sample lots (`LOT-001` to `LOT-013`) are DEMO DATA with sample prices,
  sample stock and sample suppliers. Four sample lots use existing jeweller
  stock photos from the repo.
- Five demo retailers are simulated rows, not real customers.
- Product relationships, clusters and compatibility are AI estimates.
  Similarity is not interchangeability and not purchasing approval.
- Views, likes, saves and reservations stay separate. Only confirmed
  reservations count as reservation units. No payment, shipping, purchase or
  sales forecast exists.
- Explicit requests are recorded demand, not orders.
- Uploaded photos and product intelligence depend on the model; without a key
  the upload shows an honest error and nothing is added.
- AI calls run on demand or when a supplier uploads/refreshes. The demo does
  not call the model on every page view.
- Model output can vary between runs. Output is strictly validated and a
  malformed result is retried once; a persistent failure shows a clear error
  and keeps the last valid stored analysis.
- The observation window is 168 hours of recorded demo activity. It is not a
  market-wide forecast.
- Prices are whole HKD sample figures. No other currency is supported.

## Privacy

- No sign-up or personal details. Taste comes from likes and saves only.
- Retailer actions use an anonymous browser cookie. Suppliers receive totals
  and anonymised labels only, never client IDs.
- Withdrawing consent clears this browser's events and reservations as before.
- Retailer photos/taste only reach the model after explicit consent on the
  existing optional AI controls. Supplier lot photos go to the model for the
  supplier's own upload/analysis action.

## Credits

- Interface and rules: this repo and upstream `jewelry-recommendation-ai`.
- Sample photos: Pexels (free licence) and existing repo assets.
