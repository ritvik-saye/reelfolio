# Reelfolio

Paste an Instagram **Reel/post link** to download its comments, or a **profile link** to download its followers. Export as CSV, Excel (.xlsx), JSON, TSV or plain text.

Scraping runs on [Apify](https://apify.com) using the site owner's API key:

- Comments: `apify/instagram-comment-scraper`
- Followers: `apify/instagram-followers-following-scraper`

## Deploy on Vercel

1. Import the GitHub repo in Vercel (no build step needed, static `public/` plus the `api/scrape.js` function).
2. In **Project → Settings → Environment Variables**, add `APIFY_TOKEN` (from https://console.apify.com/settings/integrations) for Production and Preview, then redeploy.
3. Optional: `MAX_RESULTS` caps rows per lookup (default 5000).

Commits pushed to `main` must be authored by a GitHub account with access to the Vercel project, or Vercel blocks the deployment.

## Run locally

Requires Node 18+. Put `APIFY_TOKEN=...` in `.env` (see `.env.example`), then:

```
npm run dev
```

and open http://127.0.0.1:4173 (or double-click `Open-Reelfolio.command` on a Mac). `npm test` runs the tests.

## How it works

`POST /api/scrape` starts an Apify run and returns its id. The page polls `GET /api/scrape?run=…` every few seconds until the run finishes, so large lists don't hit serverless time limits.

## Limits

- Apify's **free plan** returns only the first page of followers, and comment **replies** need a paid plan.
- Private accounts can't be scraped.
- Every lookup uses the owner's Apify credit. Set a spending limit in Apify before sharing the site publicly.
- CSV/TSV neutralize spreadsheet formula prefixes. JSON keeps the original text.
