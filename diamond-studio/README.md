# GEMDROP · Discover jewellery that feels like you

A visual jewellery discovery platform that connects consumer taste with
supplier inventory intelligence. Built with Flask, SQLite, Pillow and plain
HTML / CSS / JavaScript. Nine sample designs cost **HK$200–HK$400** (whole HKD).

The consumer experience opens on an editorial homepage. A visitor swipes,
likes and saves sample designs in Discover, builds a moodboard, and gets a
GEM ID identity card built only from the recorded taste weights. Matched
designs show real catalogue items with reasons. A reservation is free and is
not a purchase.

The Supplier Studio (`#inventory` or `/supplier`) has its own sidebar:
Overview (views, likes, saves, want rate, reservations, stage), Inventory
(product library, demo photo upload, optional AI tags), Audience Insights
(aggregated tag interest with sample size), Demand Signals (plain readings of
the counts) and Collections (preview a named theme group).

No fake analytics or forecasts. Every number comes from recorded demo activity
on the nine sample designs. There is no checkout, no payment, no shipping and
no countdown timer.

## Start

```bash
cd diamond-studio
/usr/local/bin/python3.10 app.py
```

On Windows: `Set-Location diamond-studio; python app.py`

Open http://127.0.0.1:5050/ . No key is needed for the local demo.

## Reset the database

The sample stock is seeded when `instance/gemdrop-fashion.sqlite3` is first
created. To reseed after a price or tier change, stop the server, delete the
file, and start again. This also clears all demo counters.

```bash
rm -f instance/gemdrop-fashion.sqlite3
/usr/local/bin/python3.10 app.py
```

On Windows: `Remove-Item instance\gemdrop-fashion.sqlite3` then `python app.py`.

## AI key and provider settings

The supplier photo upload and the optional AI buttons use one vision model.
Set the key in the environment:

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

The code sends OpenAI-style `image_url` messages. A provider that accepts that
format works without other changes.

Without a key the local demo still works. The upload form and the AI buttons
show an honest error; nothing is added and no tag is invented.

## Add a design from a photo (live upload)

On the supplier page, pick a photo, type a name and a price in HKD, then press
**Add and tag**. One model call reads the photo into type, style, metal,
occasion, scale, texture and a short summary. The tag check runs before any
write. If it fails, nothing is added. If it passes, the design joins the stock
list, the photo is saved as `assets/jewelry/design-*.jpg` (git-ignored), and
the revision number goes up. The consumer Capsule Lab then updates within one
poll (about 1.5 s).

## Capsule activation thresholds

Demo-scaled thresholds, case size 6:

| Reservations | Stage label | Price |
| --- | --- | --- |
| 2 | Batch validated | 80% of the capsule price |
| 4 | Batch activated | 65% of the capsule price |
| 6 | Full lot cleared | 50% of the capsule price |

The customer card shows the fixed capsule price in HK$ and the current stage,
for example: "Current Stage: Batch validated · 2 reservations needed", with a
progress bar labeled "Reservations to activate batch". The rule line says:
"Capsule activates only when threshold is met; if unmet, reservations are
released." Real thresholds must follow the supplier's real case size.

## Supplier dashboard (Demand Radar)

- Three large numbers on top: Total Views, Total Likes, Total Reservations
  (refreshed every 1.5 s).
- Per design: views, likes, want rate, saves, reserved now / 6 with a progress
  bar, activation stage label and current price.
- **Overlooked** badge ("Overlooked — higher want rate than expected") marks a
  design without the expected-bestseller flag that is in the top 3 by want
  rate, once it has at least 8 views. It is an early signal, not a prediction.
- Rows under 8 views say "early signal, small sample".
- **Reset demo counters** clears views, likes and reservations but keeps the
  stock list.

## 60-second demo sequence

1. Open **Supplier Dashboard**. It shows the data collected before the demo
   (ask 10–15 people to open the page, agree, swipe, like and reserve one
   design; record how many, when, and that it was voluntary).
2. Point at the three big numbers and the **Overlooked** badge and summary
   line: "N pieces the supplier did not expect to sell are in the top 3 by
   want rate."
3. In **Add a design from a photo**, upload a new photo with a name and an HKD
   price, press **Add and tag**. The AI tags appear and the design joins its
   capsule.
4. Switch to **Capsule Lab** in a second window. Find the new item, press
   **Like and Reserve** (reservation, not a paid order).
5. Return to **Supplier Dashboard**. Reserved count, progress bar and the
   activation stage have moved live. Show the Overlooked badge and summary
   again.

Two browser windows count as two people, because each gets its own cookie.
Copy the database to `instance/backup.sqlite3` before the demo if you do not
want to reset it.

## Phones on one network

The server listens on 127.0.0.1 by default. For phones, use a laptop hotspot:

```bash
HOST=127.0.0.1 ALLOWED_HOSTS="10.0.0.5:5050,127.0.0.1:5050,localhost:5050" python app.py
```

Replace `10.0.0.5` with the laptop's LAN IP (`ipconfig getifaddr en0` on macOS).
Open `http://<laptop IP>:5050` on the phone.

## Privacy

- Consumer copy: "No sign-up or personal details. Taste comes from swipes only."
- Swipes, likes and reservations are anonymous; suppliers see totals only.
- The optional photo/questionnaire step is hidden in this build, because photos
  would go to a third-party model. The code and its tests remain.

## Verify

```bash
node --check app.js
/usr/local/bin/python3.10 -m unittest test_app test_commerce -q
/usr/local/bin/python3.10 -m unittest test_browser -q   # needs Playwright and Chromium
```

Checks for this build:

- `HK$300` works in Find search with no USD-style error.
- DB is reseeded: tiers read Batch validated / Batch activated / Full lot
  cleared, not discount percentages.
- Consumer UI contains no wholesale / discount / buy / cart terms.
- Supplier dashboard shows three big numbers, the Overlooked badge and 1.5 s
  polling.
- Live photo upload returns tags and appears in a second browser window in the
  Capsule Lab.
- The photo step is not reachable from any visible link.

## Limits

- Sample products, photos and prices. They do not show a real product for sale
  or the real material.
- No payment, shipping, country demand or sales forecast.
- Reservations are free and are not sales.
- Never say the AI predicts sales or that collections are built without rules.
  AI explains; fixed rules decide the ranking, price and order.

## Credits

- Interface and rules: this repo, plus the upstream `jewelry-recommendation-ai`
  repo (themes, analysis schema, price-unlock idea).
- Sample photos: Pexels, free to use under the Pexels licence.
