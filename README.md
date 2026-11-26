# Reelfolio

Paste an Instagram Reel or post link and download its comments as CSV, Excel (.xlsx), JSON, TSV or plain text.

Two ways to get comments:

- **Your own Reels: free, no limit.** Click **Log in with Instagram** (official Instagram API). Every comment and reply on your own posts is exported. Needs a Business or Creator account.
- **Anyone's public Reel.** Uses the [Apify](https://apify.com) `apify/instagram-comment-scraper` actor on the site owner's Apify key, capped by **Max results**.

## Deploy on Vercel

Environment variables (Project → Settings → Environment Variables), then redeploy:

| Variable | Needed for |
|---|---|
| `IG_APP_ID` | Instagram login: the **Instagram app ID** from your Meta app |
| `IG_APP_SECRET` | Instagram login: the **Instagram app secret** |
| `IG_REDIRECT_URI` | Optional. Defaults to `https://<your-site>/api/ig/callback`. It must exactly match the redirect URI in the Meta app. |
| `APIFY_TOKEN` | Public lookups of other people's Reels |
| `MAX_RESULTS` | Optional cap on Apify rows per lookup (default 5000) |

Each feature switches itself off when its variables are missing.

Commits pushed to `main` must be authored by a GitHub account with access to the Vercel project, or Vercel blocks the deployment.

### Meta app (for Instagram login)

1. https://developers.facebook.com/apps → **Create app** → use case **Manage messaging & content on Instagram**.
2. **Instagram → API setup with Instagram login** → **Set up Instagram business login** → add the redirect URI `https://<your-site>/api/ig/callback`.
3. Copy the **Instagram app ID** and **Instagram app secret** into Vercel.
4. Until Meta approves the app (App Review for `instagram_business_manage_comments` with Advanced Access), only Instagram accounts added under **App roles → Roles → Instagram Testers** can log in. Each tester accepts the invite at https://www.instagram.com/accounts/manage_access/ → **Tester invites**.

## Run locally

Requires Node 18+. Put the variables in `.env` (see `.env.example`), then run `npm run dev` and open http://127.0.0.1:4173. Instagram login needs an https redirect, so test it on Vercel. `npm test` runs the tests.

## How it works

- `/api/ig/*` handles the Instagram login, which is stored as an encrypted HttpOnly cookie. The browser then pages through comments 50 at a time, one request per page.
- `/api/scrape` starts an Apify run, and the browser polls it until it finishes.

## Limits

- Instagram login only covers posts on the logged-in account, and only Business or Creator accounts.
- On Apify's free plan ($5 a month), public lookups cost about $2.60 per 1,000 comments, and replies need a paid plan.
