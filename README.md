# SortRight: AR Waste Segregation & Citizen Engagement Platform

An installable, mobile-first web app (PWA). Point the camera at a piece of waste and the app overlays the right bin colour, the category and a one-line reason. Citizens confirm the drop by scanning a bin QR, earn points and streaks, complete weekly and campus-wide challenges, redeem partner rewards, report overflowing bins, and learn. Authorities get a dashboard (segregation rate, hotspot map, report queue) in the same app.

It runs out of the box with **no build step, no backend and no API keys**: data lives in the browser (`localStorage`) with realistic sample data. A reference backend (Node + optional PostgreSQL) is included for when you want shared data.

```
public/            the whole web app (serve this folder)
  index.html, manifest.json, sw.js, config.js
  rules.json       item -> bin colour / category / points / reason (EN + HI). Edit this to change behaviour.
  data/seed.json   sample campus: wards, bins, people, reports, tips, quiz
  src/             ES modules: views/, services/, shared/ (rules used by BOTH browser and server)
  icons/, print-qr.html
backend/           reference REST API (Node, no framework) + PostgreSQL schema
scripts/serve.js   zero-dependency static server (HTTP or HTTPS)
tests/             unit + API tests (node:test)
```

## 1. Run it locally on a laptop

Needs Node 18+ (or any static file server).

```bash
npm start                      # http://localhost:8080
# no Node? python3 -m http.server -d public 8080
```

Open http://localhost:8080. `localhost` counts as a secure origin, so the **webcam works** on your laptop. No camera? Use **Upload photo** or **Pick item from list**.

First scan downloads the AI model (about 5 MB, once; then cached for offline use).

**Try the whole flow in 60 seconds**
1. *Scan* tab: Pick item from list, choose "Banana peel". You see "Green bin, wet waste".
2. Tap **Drop it: scan bin QR**. On a laptop you cannot be at a real bin, so open the gear icon and keep **Demo mode** on (it simulates your position near the sample bins).
3. Type `BIN-A-G1` (or tap a sample chip) and press Check. You get points and a streak.
4. Try the battery in the same green bin to see the wrong-bin tip with no points.
5. *Rewards* tab: weekly challenges (claim a bonus when one is complete) and partner rewards (redeem for a voucher code once you have enough points).
6. Open the gear icon, then **Authority dashboard**. PIN: `1234` (change it in `public/config.js`). Try **Sample a random drop** under *Random spot checks*, then Pass or Fail it. A failed check removes that drop's points.

Run the tests: `npm test`.

## 2. Test camera and QR on a phone (HTTPS required)

Phones only allow the camera on HTTPS (or localhost). Pick one:

| Option | Steps |
|---|---|
| **Deploy the `public/` folder** (easiest, real HTTPS) | Drag the `public` folder onto Netlify Drop, or push it to GitHub Pages / Vercel / Cloudflare Pages. Open the URL on your phone. |
| **Tunnel your laptop** | `npm start`, then in another terminal `npx cloudflared tunnel --url http://localhost:8080` (or `ngrok http 8080`). Open the printed `https://...` link on the phone. |
| **Local HTTPS with mkcert** | `mkcert -install`, then `mkdir certs && mkcert -key-file certs/key.pem -cert-file certs/cert.pem localhost <laptop-LAN-IP>`, then `npm run start:https`. Phone and laptop on the same Wi-Fi, open `https://<laptop-LAN-IP>:8443`. The phone must trust the mkcert root CA (install `rootCA.pem` on it). |
| Android only, quick hack | Chrome: `chrome://flags/#unsafely-treat-insecure-origin-as-secure`, add `http://<laptop-LAN-IP>:8080`, relaunch. |

iOS Safari needs real HTTPS (use deploy or tunnel). Once open, use *Share, Add to Home Screen* (iOS) or *Install app* (Android) for the installed PWA.

**QR codes:** open `/print-qr.html` (e.g. http://localhost:8080/print-qr.html) to print one QR per sample bin. Payload format: `SORTRIGHT:BIN:<binId>`. The Bins tab scans them with the camera (native `BarcodeDetector` on Android, `jsQR` fallback on iOS and desktop). Typing the code works too.

## 3. Swap in your own model (TensorFlow.js / Teachable Machine)

Default: **COCO-SSD** (about 80 everyday object classes, mapped to items through `classMap` in `rules.json`). It cannot recognise everything (for example a greasy pizza box). That is what the "Pick item from list" fallback is for, and why you will want a custom model.

**Teachable Machine (image classifier), no code:**
1. Train at teachablemachine.withgoogle.com (Image Project), one class per item, e.g. `banana_peel`, `battery`, `plastic_bottle`. Use the item ids from `public/rules.json`, or map names afterwards.
2. Export, choose *Tensorflow.js, Upload (shareable link)*, and copy the link ending in `/`.
3. In `public/config.js`:
   ```js
   MODEL: { type: 'teachable-image', url: 'https://teachablemachine.withgoogle.com/models/XXXXXXX/' }
   ```
4. If your class names differ from item ids, add them to `labelMap` in `rules.json`: `"Banana": "banana_peel"`. Lookup order: `labelMap`, `classMap`, item id, item name, item alias.
5. To host the model yourself, upload `model.json`, `metadata.json` and the weight files to your site and point `url` at that folder.

**Any other model:** register an adapter (before the app loads, or in `config.js`'s module):
```js
import { registerModel } from './src/model.js';
registerModel('my-yolo', {
  async load(cfg) { /* load weights, return a handle */ },
  async detect(handle, videoOrImageEl) { return [{ label: 'battery', score: 0.91, bbox: [x, y, w, h] }]; },
});
// config.js: MODEL: { type: 'my-yolo', url: '...' }
```
Detection thresholds (`minScore`, `confirmScore`, `stableFrames`) are in `rules.json` under `detection`. Anything below the threshold falls back to "Pick item from list".

## 4. Connect a real backend

The app talks to one interface (`public/src/services/`). `local.js` is the demo backend, `rest.js` calls an HTTP API. Switch in `public/config.js`:

```js
BACKEND: 'rest',
REST_BASE_URL: 'https://your-api.example.com/api',
```

**Reference API (included, `backend/`)**
```bash
npm run api                         # memory store, http://localhost:3000/api
# with PostgreSQL:
cd backend && npm install           # installs pg
export DATABASE_URL=postgres://user:pass@localhost:5432/sortright
export ADMIN_PIN=choose-a-pin ADMIN_SECRET=$(openssl rand -hex 32) CORS_ORIGIN=https://your-frontend
node server.js                      # creates tables from backend/schema.sql on first start
```
See `backend/.env.example`. The server runs the **same shared rule files** as the browser (`public/src/shared/`): geofence, wrong bin, duplicate photo (perceptual hash), same-item cooldown, too-fast drops, daily point cap, report duplicate detection, status transitions. Rules are enforced server-side, so a modified client cannot cheat.

Endpoints: `GET /health /bins /wards /me /drops /leaderboard /quiz /challenges /reports/mine`, `PATCH /me`, `POST /drops /quiz/answer /challenges/claim /redeem /reports /admin/login`, `GET /admin/overview /admin/reports /admin/spotchecks`, `PATCH /admin/reports/:id /admin/spotchecks/:id`, `POST /admin/spotchecks/sample`.

**Using Supabase or Firebase instead:** create a new adapter (copy `rest.js`, keep the same method names) and map each method to your tables or functions. Put the fraud check in an Edge Function / Cloud Function by importing `public/src/shared/fraud.js`, and never trust the client's points. Then register it in `public/src/services/index.js`.

**Before going to production** (the reference API is deliberately small):
- Replace the anonymous `X-User-Id` with real login (JWT / Supabase Auth / Firebase Auth) so one person cannot make unlimited identities.
- Replace the shared admin PIN with per-user admin accounts and roles.
- Store report photos in object storage instead of the database.
- Put the API behind HTTPS and add request rate limiting.

## Configuration cheat sheet

| What | Where |
|---|---|
| Add or edit an item, its bin, points, reason (EN/HI) | `public/rules.json` > `items` |
| Bin colours and categories | `rules.json` > `bins`, `categories` |
| Fraud thresholds (daily cap 60, cooldown 180 s, geofence 40 m, ...) | `rules.json` > `engagement` |
| Report duplicate radius / photo similarity | `rules.json` > `reports` |
| Share of verified drops that are automatically spot-checked (default 10%) | `rules.json` > `engagement.spotCheckRate` |
| Weekly challenges (personal and campus-wide), partner rewards and their point costs | `public/data/seed.json` > `challenges`, `partnerRewards` |
| Wards, bins (coordinates, QR ids), tips, quiz | `public/data/seed.json` |
| Admin PIN, backend choice, model | `public/config.js` |
| Add a language | add a dictionary in `src/strings.js` and `{xx}` fields in `rules.json` / `seed.json` |

After changing files in `public/`, bump `VERSION` in `public/sw.js` so installed copies refresh.

## Notes and known limits

- **Offline:** the app shell, rules and data are cached; the first scan needs internet once to fetch the model. Map tiles need internet (the dashboard falls back to a simple offline map).
- **Challenges** reset every Monday. The campus-wide goal counts all correct drops this week from the daily statistics (sample history plus real drops). **Partner rewards** are demo vouchers: connect real partners and a redemption check before you promise anything to users.
- **Spot checks** here are a review queue: an authority marks a flagged drop as passed or failed. It does not ask citizens for a photo.
- **Demo data** in `local` mode is per browser. Use Settings > Reset to start over.
- **Perceptual photo hash** catches the same photo submitted twice, not a clever re-shot of the same object. Treat it as one signal among several.
- **GPS accuracy** indoors can be 20-50 m; the geofence allows for reported accuracy (`maxAccuracySlackMeters`).
- COCO-SSD only knows generic objects, so accuracy on real waste needs a custom model (section 3).
- Voice prompts use the browser's speech engine; Hindi voice availability depends on the device.

## Tech

Plain ES modules, no framework or bundler. TensorFlow.js 4.22 + COCO-SSD 2.2.3, jsQR 1.4.0, Leaflet 1.9.4 (loaded from CDN on demand and cached by the service worker). Backend: Node `http`, optional `pg`.
