import express from "express";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as Sentry from "@sentry/node";
import { environment, version } from "./instrument.js";
import { initDb, pool, query } from "./db.js";
import { api, disburseLoan, notFound } from "./routes/api.js";
import { backoffice } from "./routes/backoffice.js";
import { mock } from "./routes/mock.js";
import { registerHandler, startWorker } from "./worker.js";

const app = express();
app.set("trust proxy", 1);
const PORT = Number(process.env.PORT || 4000);
process.env.PORT = String(PORT);

// Health check for Sentry uptime monitoring. It needs a database connection,
// so it fails while the connection pool is exhausted.
app.get("/healthz", async (_req, res) => {
  try {
    await query("select 1");
    res.json({ status: "ok", version: version });
  } catch (err) {
    res.status(503).json({ status: "unavailable", reason: err.message });
  }
});

app.use("/mock", mock);
app.use("/api/backoffice", backoffice);
app.use("/api", api);
app.use("/api", notFound);

// Sends 5xx errors to Sentry. Must come after the routes.
Sentry.setupExpressErrorHandler(app);

app.use((err, req, res, next) => {
  if (!req.path.startsWith("/api") && !req.path.startsWith("/mock")) return next(err);
  const status = err.status || err.statusCode || 500;
  if (status >= 500) console.error(`[error] ${req.method} ${req.path}: ${err.name}: ${err.message}`);
  res.status(status).json({
    error: status >= 500 ? "Something went wrong on our side." : err.message,
    code: err.code || err.name || "ERROR",
  });
});

// ---------- Frontend ----------
const here = path.dirname(fileURLToPath(import.meta.url));
const dist = path.resolve(here, "../../client/dist");
if (fs.existsSync(path.join(dist, "index.html"))) {
  const template = fs.readFileSync(path.join(dist, "index.html"), "utf8");
  // The page receives its Sentry settings at request time, so the same build
  // works locally and on Render.
  const page = () =>
    template.replace(
      "%%APP_CONFIG%%",
      JSON.stringify({
        dsn: process.env.SENTRY_DSN_FRONTEND || "",
        environment,
        release: `loan-portal@${version}`,
        version: version,
        tunnel: Boolean(process.env.SENTRY_DSN_BACKEND && process.env.SENTRY_DSN_FRONTEND),
      }).replace(/</g, "\\u003c"),
    );
  app.use(express.static(dist, { index: false, maxAge: "1h" }));
  app.get(/^(?!\/(api|mock|healthz)).*/, (_req, res) => res.type("html").set("cache-control", "no-store").send(page()));
} else {
  app.get("/", (_req, res) => res.type("text").send("API is running. Build the client (npm run build) to serve the web app."));
}

registerHandler("disbursements", async (payload) => {
  const loan = (await query("select * from loans where id = $1", [payload.loanId])).rows[0];
  // A job queued without bank details has `beneficiary: null`, and this line
  // throws a TypeError every time the job is retried.
  const ifsc = payload.beneficiary.ifsc.toUpperCase();
  return disburseLoan(loan, { ifsc, account: payload.beneficiary.account });
});

async function main() {
  await initDb();
  app.listen(PORT, () => console.log(`[server] listening on :${PORT} (${environment}, v${version})`));
  startWorker();
}

main().catch(async (err) => {
  console.error("[server] failed to start:", err);
  Sentry.captureException(err);
  await Sentry.flush(3000);
  process.exit(1);
});

// Shut down promptly on deploys: flush pending Sentry events, then exit even
// if a slow request is still holding a database connection.
for (const signal of ["SIGTERM", "SIGINT"]) {
  process.on(signal, () => {
    setTimeout(() => process.exit(0), 4000).unref();
    Sentry.flush(2000).finally(() => process.exit(0));
  });
}
