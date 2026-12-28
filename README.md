# Cric-Archives

**Cric-Archives** is a full-stack cricket analytics platform and career archive built for competitive cricketers and personal portfolios. It automatically aggregates match statistics from multiple CricHeroes profiles, deduplicates overlapping records using configurable player aliases, and maintains a unified, verified career database with an integrated admin dashboard and match diary.

---

## Why Cric-Archives?

Competitive cricketers often end up with scattered scorecards across different tournaments, teams, and player profiles. CricArchives solves this by consolidating every match into a single, structured, and verifiable career record—built to show-case both on-field performance and clean, automated backend engineering.

## Key Features

- **Automated Stat Aggregation:** On-demand and scheduled synchronization powered by GitHub Actions and headless Chromium (Playwright) to pull fresh match data directly from CricHeroes.
- **Smart Deduplication & Alias Matching:** Consolidates multi-profile data using configurable display-name aliases so identical matches and overlapping stats are never double-counted.
- **Verified Career Archive:** Stores structured match records, batting/bowling statistics, milestones, and personal match diary notes in a serverless SQL database (Cloudflare D1).
- **Admin Dashboard:** Web-based control panel (`/admin`) to manage linked player profiles, configure display-name aliases, trigger on-demand syncs, monitor sync run history, and export JSON backups.
- **Manual Entry Support:** Add or edit match records directly when scorecards aren't available online.
- **Secure API & Dispatch Pipeline:** Authenticated Worker API with secret-based dispatch verification and HMAC-secured sync communication between GitHub Actions and Cloudflare.

---

## Architecture Overview

```text
[ Admin Dashboard (/admin) ]
            │
            ▼
[ Cloudflare Worker API ] ◄──► [ Cloudflare D1 Database ]
            │
            │  (Workflow Dispatch via GitHub REST API)
            ▼
[ GitHub Actions + Playwright (Chromium) ]
            │
            │  (Scrape & Normalize)
            ▼
[ CricHeroes Public Profiles ]
```

### Tech Stack
- **Edge API & Hosting:** Cloudflare Workers
- **Database:** Cloudflare D1 (Serverless SQLite)
- **Automation & Scraping:** GitHub Actions, Playwright (Chromium)
- **Frontend:** Responsive HTML, CSS, JavaScript

---

## Getting Started

### Prerequisites
- A [Cloudflare](https://www.cloudflare.com/) account with Workers and D1 enabled
- A [GitHub](https://github.com/) repository with Actions enabled
- Node.js & Wrangler CLI (`npm install -g wrangler`)

### 1. Clone the Repository
```bash
git clone [https://github.com/Abhinay-028/CricArchives.git](https://github.com/Abhinay-028/CricArchives.git)
cd Cric-Archives
```

### 2. Configure Database & Worker
Create a D1 database, bind it in `worker/wrangler.toml`, and apply your schema to the remote database:
```bash
cd worker
npx wrangler d1 create <YOUR_DB_NAME>
npx wrangler d1 execute <YOUR_DB_NAME> --remote --file=schema.sql
```

### 3. Set Required Secrets

| Secret Name | Location | Purpose |
| :--- | :--- | :--- |
| `ADMIN_KEY` | Cloudflare Worker | Authenticates access to the `/admin` dashboard and protected endpoints |
| `GITHUB_DISPATCH_TOKEN` | Cloudflare Worker | GitHub Personal Access Token (`repo` scope) used to trigger workflow dispatches |
| `SYNC_SECRET` | Cloudflare Worker **&** GitHub Actions | Shared secret used to authorize communication between the scraper and API |

Add Cloudflare secrets via Wrangler:
```bash
npx wrangler secret put ADMIN_KEY
npx wrangler secret put GITHUB_DISPATCH_TOKEN
npx wrangler secret put SYNC_SECRET
```

Add `SYNC_SECRET` in your GitHub repository under **Settings → Secrets and variables → Actions**.

### 4. Deploy the Worker
```bash
npx wrangler deploy
```

### 5. Link Profiles & Sync
1. Open your deployed `/admin` dashboard and sign in with `ADMIN_KEY`.
2. Navigate to **Profile & CricHeroes Accounts** to add your public CricHeroes profile URL(s) and display-name aliases.
3. Click **Sync CricHeroes Now** to trigger the Playwright workflow and populate your archive.

---

## License

MIT License — built for the cricket community and open for customization.

## Author

**Puranam Abhinay**  
B.Tech in Computer Science & Engineering (AI & ML) | Competitive Cricketer  
[GitHub](https://github.com/Abhinay-028)
