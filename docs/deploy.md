# Deploying to Render (free tier)

Push this repo to GitHub first (`git remote add origin <your-repo-url> && git push -u origin main`), then create three separate services on [render.com](https://render.com), all pointing at that same repo.

⚠️ For both `mock-bse-api` and `portal-backend`, set the Render service's Node version to **22.x** (Render reads this from an `engines.node` field in `package.json`, already set in both, but double-check the "Node Version" setting in the service's Environment tab too). Both use the built-in `node:sqlite` module rather than a native addon, specifically so there's no compiled-binary mismatch to debug on Render's build machines.

## 1. Mock BSE API (`mock-bse-api/`)

New → Web Service → connect the repo.

- **Root Directory:** `mock-bse-api`
- **Build Command:** `npm install && npm run seed`
- **Start Command:** `npm start`
- **Instance type:** Free
- **Environment variables:**
  - `MOCK_PULL_DELAY_MS` = `600000` (10 min — the real target; use a smaller value like `60000` temporarily if you want faster demo cycles, then set it back before submitting)
  - `MOCK_FAILURE_RATE` = `0.2`
  - `MOCK_FAILURE_MODES` = `mid_pull,timeout,http500,connection_drop,partial_response,corrupted_payload` (or a subset, to demo specific failure types)
  - `MOCK_TIMEOUT_HANG_MS` = `20000`
- Note the public URL Render gives you, e.g. `https://arham-mock-bse.onrender.com`.

## 2. Portal backend (`portal-backend/`)

New → Web Service → same repo.

- **Root Directory:** `portal-backend`
- **Build Command:** `npm install`
- **Start Command:** `npm start`
- **Instance type:** Free
- **Environment variables:**
  - `BSE_API_URL` = the mock BSE API URL from step 1 (e.g. `https://arham-mock-bse.onrender.com`)
  - `MOCK_PULL_DELAY_HINT_MS` = same value you set for `MOCK_PULL_DELAY_MS` above
  - `JWT_SECRET` = a real random string (do not use the local-dev default)
  - `JWT_EXPIRES_IN` = `8h`
  - `DEFAULT_EMPLOYEE_PASSWORD` = `password123` (or whatever you want the demo login password to be)
  - `MAX_SYNC_RETRIES` = `6`
- Note this service's URL too, e.g. `https://arham-portal-backend.onrender.com`. WebSocket path is `/ws` on this same host (`wss://arham-portal-backend.onrender.com/ws`).

⚠️ Render's free web services sleep after inactivity and cold-start on the next request — the first pull after a cold start will take longer than usual. This doesn't affect correctness (retries handle it), just demo timing; mention it in the video if it comes up.

## 3. Portal frontend (`portal-frontend/`)

New → Static Site → same repo.

- **Root Directory:** `portal-frontend`
- **Build Command:** `npm install && npm run build`
- **Publish Directory:** `dist`
- **Environment variables** (set before building, since Vite bakes them in at build time):
  - `VITE_API_URL` = the portal backend URL from step 2 (e.g. `https://arham-portal-backend.onrender.com`)
  - `VITE_WS_URL` = the same host with `wss://` and `/ws` (e.g. `wss://arham-portal-backend.onrender.com/ws`)

Once deployed, put all three URLs into `docs/links.md` and into the submission email.

## Local vs. deployed delay setting

Keep `MOCK_PULL_DELAY_MS=600000` (10 minutes) as the value you actually submit with — the brief says "your design must work at a 10-minute delay." Only lower it temporarily while you're actively clicking around for the video, and set it back to 600000 before finalizing the deployed services, or explicitly call out in the video that you're demoing at a reduced delay to keep the recording short, and that the same code path runs at 10 minutes (the sync banner mechanism doesn't change either way).
