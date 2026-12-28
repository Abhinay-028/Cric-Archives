# Cricket Portfolio — Puranam Abhinay

Zero-sleep, free-tier cricket scouting portfolio combining **3 CricHeroes accounts** (on-demand sync button) and **manual entries from other scoring apps** into one verified personal performance log.

- **Frontend:** Cloudflare Pages (`public/`) — dark slate `#0f172a` + `#fde047` UI, tabular numerals, interactive filters, inline SVG charts, expandable match diary lines (no full 22-player scorecards), and a black-and-white friendly 1-page `@media print` Cricket CV.
- **Backend API:** Cloudflare Workers (`worker/src/`) — always-on REST API with zero hibernation timers.
- **Database:** Cloudflare D1 (SQLite) — stores personal match lines only, keeping unrecorded metrics as `NULL` instead of `0`.
- **On-Demand CricHeroes Sync:** Clicking **Sync CricHeroes Now** inside `/admin` triggers GitHub Actions (`.github/workflows/sync_stats.yml`) using `workflow_dispatch` with `return_run_details: true` and GitHub REST API version `2026-03-10`. Playwright scrapes only new completed matches and `POST`s them to `/api/sync`. No scheduled cron runs unless you add one.

---

## Project Structure

```text
cricket-portfolio/
├── .github/workflows/sync_stats.yml   # On-demand Playwright sync (triggered by /admin button)
├── config/profiles.json               # Optional local fallback for 3 CricHeroes accounts
├── scripts/
│   ├── requirements.txt
│   ├── sync_cricheroes.py             # Multi-account scraper, fail-closed, --dry-run / --inspect
│   └── test_sync_parser.py            # Automated unit tests
├── worker/
│   ├── wrangler.toml                  # Worker + D1 binding config
│   ├── package.json
│   ├── schema.sql                     # D1 SQLite schema
│   ├── seed.sql                       # Real profile, milestones & 3 account slots (no fake matches)
│   ├── seed_demo.sql                  # Optional sample matches for testing
│   └── src/
│       ├── index.js                   # Worker router & GitHub dispatch bridge
│       ├── stats.js                   # Integer-ball math, validation, dedupe, econ buckets
│       └── auth.js                    # Constant-time secret verification & CORS
└── public/
    ├── config.js                      # Set API_BASE_URL after Worker deploy
    ├── index.html                     # Public portfolio + 1-page printable Cricket CV
    ├── admin.html                     # Private mobile-first console + Sync CricHeroes Now button
    ├── assets/                        # Geometric seam SVG mark & favicon
    ├── css/                           # Theme tokens, portfolio CSS, print CSS, admin CSS
    ├── js/                            # stats-core.js, charts.js, app.js, admin.js
    └── data/demo_matches.json         # Clearly flagged Preview Mode dataset
```

---

## Preview Instantly (Zero Setup)

Open `public/index.html` through any local static server:

```bash
python -m http.server 8000 --directory public
```

Visit `http://localhost:8000` to test all filters, charts, expandable diary rows, and the **Print 1-Page CV** layout immediately in clearly labeled Preview Mode.

---

## Full Free Deployment (No-Sleep Stack)

### 1. Push to GitHub
Create a new repo named **`Abhinay-028/cricket-portfolio`** and push this folder to `main`.

### 2. Create D1 Database & Deploy the Cloudflare Worker
From inside `worker/`:

```bash
npm install
npx wrangler login
npx wrangler d1 create cricket-portfolio-db
```

Copy the printed `database_id` into `worker/wrangler.toml`, then initialize D1:

```bash
npm run db:schema
npm run db:seed
```

*(Optional test data: run `npm run db:seed-demo`, and later clear with `npx wrangler d1 execute cricket-portfolio-db --remote --command "DELETE FROM matches WHERE uid LIKE 'demo-%';"`.)*

Generate two strong random secrets (e.g., `ADMIN_KEY` and `SYNC_SECRET`), plus create a **GitHub Fine-grained Personal Access Token** scoped *only* to `Abhinay-028/cricket-portfolio` with **Actions: Read and write**:

```bash
npx wrangler secret put ADMIN_KEY
npx wrangler secret put SYNC_SECRET
npx wrangler secret put GITHUB_DISPATCH_TOKEN
npm run deploy
```

Copy the deployed `https://cricket-portfolio-api.<subdomain>.workers.dev` URL and verify:
`https://cricket-portfolio-api.<subdomain>.workers.dev/api/health`

### 3. Deploy the Frontend on Cloudflare Pages
1. Open Cloudflare → **Workers & Pages → Create → Pages → Connect to Git**.
2. Select **`Abhinay-028/cricket-portfolio`**.
3. Set:
   - **Framework preset:** `None`
   - **Build command:** *(leave empty)*
   - **Build output directory:** `public`
4. Before or right after the first deploy, set your Worker URL inside `public/config.js`:
   ```js
   window.PORTFOLIO_CONFIG = {
     API_BASE_URL: "https://cricket-portfolio-api.<subdomain>.workers.dev",
     ENABLE_PREVIEW_FALLBACK: false,
     REPO_URL: "https://github.com/Abhinay-028/cricket-portfolio",
   };
   ```
5. Optionally lock down `ALLOWED_ORIGINS` in `worker/wrangler.toml` to your exact `.pages.dev` URL and redeploy the Worker.

### 4. Add GitHub Actions Secrets
In **`Abhinay-028/cricket-portfolio` → Settings → Secrets and variables → Actions**, add:
- **`API_BASE_URL`** — your Worker URL (no trailing slash)
- **`SYNC_SECRET`** — the exact same value stored on the Worker

### 5. Configure Your 3 CricHeroes Accounts & Sync
1. Open `https://<your-site>.pages.dev/admin` and sign in with `ADMIN_KEY`.
2. Open **Profile & CricHeroes Accounts**:
   - Add your bowling style (e.g., right-arm off-spin / leg-spin), batting hand, and optional motto.
   - Paste all 3 CricHeroes profile URLs, enter each account's exact scorecard display name(s), check **Enable sync & badge**, and click **Save CricHeroes Accounts**.
3. Return to **Sync & Overview** and tap **Sync CricHeroes Now**.

---

## Local Testing & Scorecard Debugging

Run unit tests (uses Python stdlib only — no Playwright needed):

```bash
python -m unittest discover -s scripts -p "test_*.py" -v
```

If CricHeroes changes its scorecard markup, inspect one real public scorecard URL locally:

```bash
pip install -r scripts/requirements.txt
playwright install chromium
python scripts/sync_cricheroes.py --inspect "https://cricheroes.com/scorecard/..."
```

This writes `debug_next_data.json` and `debug_scorecard.html` locally (both ignored by `.gitignore`).

---

## API Endpoints

| Method | Path | Auth | Purpose |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/health` | Public | D1 connectivity check + match count |
| `GET` | `/api/profile` | Public | Bio, milestones, enabled CricHeroes links, freshness |
| `GET` | `/api/matches` | Public | Filterable & sortable personal match lines |
| `GET` | `/api/stats` | Public | Recomputed totals, econ buckets, discipline %, chart series |
| `POST` | `/api/matches` | `ADMIN_KEY` | Add manual/app match with validation & duplicate check |
| `PATCH` | `/api/matches/:uid` | `ADMIN_KEY` | Edit match line, diary note, highlight tag, or photo |
| `DELETE` | `/api/matches/:uid` | `ADMIN_KEY` | Delete match row |
| `PUT` | `/api/profile` | `ADMIN_KEY` | Update bio, bowling style, batting hand, links |
| `PUT` | `/api/accounts` | `ADMIN_KEY` | Update 3 CricHeroes account URLs & aliases |
| `POST` | `/api/sync/trigger` | `ADMIN_KEY` | Dispatch GitHub Actions sync workflow on demand |
| `GET` | `/api/sync/status?run_id=` | `ADMIN_KEY` | Live workflow status + latest D1 sync log |
| `GET` | `/api/admin/sync-runs` | `ADMIN_KEY` | Recent sync run history |
| `GET` | `/api/admin/export` | `ADMIN_KEY` | Full JSON backup download |
| `GET` | `/api/sync/config` | `SYNC_SECRET` | Returns account configs & known UIDs to Actions |
| `POST` | `/api/sync` | `SYNC_SECRET` | Upserts CricHeroes rows while keeping human diary notes |
