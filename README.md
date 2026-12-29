# Sahyadri Finance: a loan website with 15 real bugs, monitored by Sentry

A working lending website (customer site plus staff back office) whose code
contains 15 realistic defects. Nothing on the site reveals or triggers them:
each one appears when you do an ordinary task, and Sentry reports it.

"Sahyadri Finance" is fictional. All customers, PAN and Aadhaar values, bank
details and payments are sample data. No real money moves anywhere.

The step-by-step presenter script, in the order to perform it, is in **DEMO-GUIDE.md**.

## What is inside

| Part | Technology | Folder |
|---|---|---|
| Website (customer site and back office) | React 19 + Vite | `client/` |
| API, job queue worker, day-end job | Node.js 22 + Express 5 | `server/` |
| Database | PostgreSQL, filled with sample data on first start | |
| Monitoring | Sentry JavaScript SDK v11 | `server/src/instrument.js`, `client/src/sentry.js` |

There is no login. The customer site always acts as one customer, Asha Verma.
The back office is reached from the **Back office** button in the header.

## Run it on your computer

You need Node.js 22 and Docker Desktop.

```bash
npm run setup         # installs server and client packages
npm run db            # starts Postgres in Docker on port 5433
npm run build         # builds the website
npm run start:local   # http://localhost:4000
```

The two Sentry DSNs are read from `.env` (copy `.env.example` if it is missing).

If you already have a `loan-portal-db` container from an earlier version, skip
`npm run db` and run `docker start loan-portal-db` instead. The app rebuilds
its tables by itself when the version changes.

## Deploy to Render (one deployment)

1. Put this folder in a GitHub repository.
2. In Render choose **New > Blueprint** and pick the repository. Render reads `render.yaml`.
3. When asked, paste `SENTRY_DSN_BACKEND` and `SENTRY_DSN_FRONTEND`. The three
   source-map values can stay empty.

`render.yaml` uses paid plans: the `starter` web service and a `basic-256mb`
Postgres database with a 1 GB disk, both in Singapore. The service does not
sleep and the database does not expire. Both are billed monthly until they
are deleted in the Render dashboard. To use Render's free plan instead, set
both `plan` values to `free`; the service then sleeps after 15 minutes without
traffic and the database expires 30 days after creation.

The live demo is at https://loan-portal-sentry-demo-dotp.onrender.com

## One-time setup in Sentry

- **Alerts.** Each project has the "high priority issues" email alert chosen
  when the project was created. Nothing more is needed.
- **Cron monitor.** `day-end-processing` is created automatically the first
  time the day-end process runs. It expects one run a day by 18:00 IST. On
  days nobody runs it, Sentry reports a missed run; mute the monitor in Sentry
  if those emails are unwanted.
- **Uptime monitor (optional).** Point one at `https://YOUR-APP.onrender.com/healthz`.
- **Readable frontend stack traces (optional).** Create an organisation auth
  token in Sentry, set `SENTRY_AUTH_TOKEN`, `SENTRY_ORG` and
  `SENTRY_PROJECT_FRONTEND` on Render, and redeploy. Without them everything
  works, but the frontend stack trace for the page crash is minified.

## Protecting Sentry's free plan

- **5,000 errors a month.** The server sends at most 100 events per error type
  every 10 minutes and 400 a day. Each browser tab sends at most 30 per issue
  every 10 minutes. The receipt page stops retrying after 5 minutes.
- **50 replays a month.** A replay is recorded only for a browser session that
  hits an error. To rehearse without using replays, open the site once as
  `http://localhost:4000/?replay=off`. Use `?replay=on` to switch it back.
- **1 cron monitor and 1 uptime monitor** are included; the demo uses one of each.

## Things to know before sharing the link

- **The back office is open to anyone with the link**, because the demo has no
  login. It only changes sample data, and "Restore sample data" undoes it, but
  do not post the link publicly.
- **The customer search has a real SQL-injection flaw** (the apostrophe search). It is
  contained: the query runs in a read-only transaction with a 2-second limit,
  and the driver rejects stacked statements. It can still read sample data.

## What was tested, and what was not

Tested in a headless Chrome browser against a local database: all 15 scenarios
were triggered through the real pages, and the events, traces, replays, logs,
check-ins and feedback they send were inspected. One scenario was also sent to
the real Sentry projects to confirm events are accepted from the server and
from the browser.

Not tested here:

- **Sentry's side of the Render deployment.** All 15 scenarios were rehearsed
  on the deployed site and behave as DEMO-GUIDE.md describes. Whether each
  event appears in Sentry was not checked from there.
- **Sentry's own screens.** The N+1 issue (loan book) and Web Vitals scores
  (EMI calculator) are produced by Sentry from the data the app sends. The data
  was verified; the Sentry screens were not.
- **Source map upload**, which needs your auth token.
