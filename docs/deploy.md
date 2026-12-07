# Deploying to Vercel + Supabase

One Vercel project serves the web app, the API, the mock BSE feed and the Python market data service. Supabase holds the data.

## 1. Create the database

1. At [supabase.com](https://supabase.com), create a new project and save the database password.
2. Click **Connect** and copy the **Transaction pooler** connection string (port `6543`).
3. Replace `[YOUR-PASSWORD]`. URL-encode special characters (`@` becomes `%40`, `#` becomes `%23`).

No SQL to run: the app creates its tables on the first request, with Row Level Security enabled so Supabase's public REST API cannot read them.

## 2. Fill in `.env`

Paste the connection string into `DATABASE_URL`. If you only have `.env.example`, copy it to `.env` and set `JWT_SECRET` to a long random string:

```bash
node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
```

`SERVICE_API_KEY` protects the market data service; set it to a long random string too.

`.env` is gitignored. Never commit it.

## 3. Deploy

Push the repo to GitHub and import it at [vercel.com/new](https://vercel.com/new).

- **Root Directory:** leave as the repository root.
- **Framework / build / output settings:** leave as they are; `vercel.json` sets them.
- **Environment Variables:** paste the contents of `.env` into the first key field; Vercel splits it into variables.

Or from a terminal: `npx vercel link`, add the variables with `npx vercel env add`, then `npx vercel --prod`.

Set the function region (Project Settings, Functions) to the one closest to your Supabase project.

## 4. Check it

1. Open `https://<your-project>.vercel.app/api/health` and expect `{"ok":true}`.
2. Click the **Management** demo account.
3. Stay on the dashboard. With 15s pulls, clients and trades appear within about half a minute.
4. **System Status** should show the database and mock BSE as reachable.
5. Open `/api/bse/health`, then the **Market** tab.

## Things to know

- **The sync is on demand.** It runs when someone uses the portal and the data is older than `SYNC_MAX_AGE_MS`. With no visitors, nothing runs.
- **BSE may refuse cloud servers.** The market data service uses unofficial endpoints, which can block or throttle datacenter addresses. If the Market tab fails only on Vercel, try the Mumbai region (`bom1`).
- **Rate limit:** the portal calls the market service from the server, so users share `RATE_LIMIT_PER_MINUTE` (30). Raise it if the Market tab reports it.
- **Pull delay:** `.env` uses `MOCK_PULL_DELAY_MS=15000` for demos. Set `600000` for the real 10-minute behaviour. Redeploy after changing variables.
- **Preview deployments** call the production mock BSE feed. Give them a separate `DATABASE_URL` if they should not share production data.
- **This is demo-grade security.** The login screen has one-click demo accounts, so anyone with the link can sign in as management. Remove `DEMO_ACCOUNTS` from `apps/web/src/Login.jsx` before using real data. Every employee starts with the same password, and the mock feed (fake data) is public. Change `DEFAULT_EMPLOYEE_PASSWORD` before the first sync; it does not change accounts that already exist.
- Supabase pauses free projects after a period of inactivity; restore it from the Supabase dashboard if the database becomes unreachable.
