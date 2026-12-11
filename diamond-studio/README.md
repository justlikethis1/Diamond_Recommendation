# GEMDROP · Discover / Find

A local demo of affordable fashion jewellery, built with Flask, SQLite, Pillow
and plain HTML / CSS / JavaScript. Nine sample designs cost **HK$140–HK$700**.

The flow: the shop tags stock, a customer swipes or asks for a brief, and the
supplier sees pooled interest. Free reservations lower the sample price. A
reservation is not a sale. There is no payment and no shipping.

## Start

```powershell
Set-Location diamond-studio
python app.py
```

Open http://127.0.0.1:5050/ . No key is needed for the local demo.

The sample stock is seeded once, when `instance/gemdrop-fashion.sqlite3` is
first created. To reseed after a price or tier change, stop the server, delete
that file, and start again. This also clears the demo counts.

## AI key

The three buttons (product tags, taste card, match note) and the supplier
photo upload use one vision model. Set the key in the environment:

```powershell
$env:DEEPSEEK_API_KEY="sk-..."
```

Or copy `.env.example` to `.env` and put the key after `DEEPSEEK_API_KEY=`.
The server reads `.env` on start.

Swap the provider without a code change:

| Variable | Default | Meaning |
| --- | --- | --- |
| `AI_HOST` | `api.deepseek.com` | API host |
| `AI_MODEL` | `deepseek-flash` | Model name |
| `SUPPLIER_PASSCODE` | empty | If set, the upload form must send this passcode |

The code sends OpenAI-style `image_url` messages. A provider that accepts that
format works without other changes.

Without a key the app still works. The AI buttons show an honest error.

## Add a design from a photo

On the supplier page, pick a photo, type a name and a price in HKD, then press
**Add and tag**. One model call reads the photo into type, style, metal,
occasion, scale, texture and a short summary. The design then joins a theme by
its main style and appears in the customer feed within one poll (about 1.5 s).
If the model answer fails the tag check, nothing is added.

Uploaded photos are saved as `assets/jewelry/design-*.jpg` and are not
committed.

## Prices and tiers

Demo tiers, scaled for a small room: 2 people take 20% off, 4 people 35%,
6 people 50%. The case size is 6. Real tiers must follow the supplier's case
size, and the stage copy must say so.

## Supplier dashboard

- Views, likes and reservations as three large numbers.
- Views, likes, want rate, saves, reservations, case size and the current price
  for each design.
- **Overlooked** marks a design with no expected-bestseller flag that is in the
  top 3 by want rate, once it has at least 8 views. It is an early signal, not
  a prediction.
- Rows under 8 views say "early signal, small sample".

## Demo steps

1. Collect real data first: ask 10–15 people to open the page, agree to the
   data note, swipe, like, save and reserve one design. Record how many, when,
   and that it was voluntary. Say "collected from N people this week" on stage.
2. Copy the database to `instance/backup.sqlite3` before the demo, and do not
   press **Reset demo counters**.
3. On stage: open the supplier dashboard, upload one new photo, then like and
   reserve that design in a second window. The counts and tier price move live.

Two browser windows count as two people, because each gets its own cookie.

## Phones on one network

The server listens on 127.0.0.1 by default. For phones, use a laptop hotspot:

```powershell
$env:HOST="0.0.0.0"
$env:ALLOWED_HOSTS="192.168.43.1:5050,127.0.0.1:5050"
python app.py
```

Open `http://<laptop hotspot address>:5050` on the phone.

## Limits

- Sample products, photos and prices. They do not show a real product for sale
  or the real material.
- No payment, shipping, country demand or sales forecast.
- Reservations are free and are not sales.
- The optional photo step is hidden in this build, because photos would go to
  a third-party model. The code and tests remain.
- Never say the AI predicts sales or that collections are built without rules.

## Tests

```powershell
node --check app.js
python -m unittest test_app test_commerce -q
python -m unittest test_browser -q   # needs Playwright and Chromium
```

## Credits

- Interface and rules: this repo, plus the upstream `jewelry-recommendation-ai`
  repo (themes, analysis schema, price-unlock idea).
- Sample photos: Pexels, free to use under the Pexels licence.
