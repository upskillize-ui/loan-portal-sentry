// Loaded with `node --import` so Sentry starts before express and pg are loaded.
import * as Sentry from "@sentry/node";
import { scrubEvent, scrubString, deepScrub, allowEvent } from "./state.js";

const dsn = process.env.SENTRY_DSN_BACKEND;
const frontendDsn = process.env.SENTRY_DSN_FRONTEND;

export const environment =
  process.env.SENTRY_ENVIRONMENT || (process.env.RENDER ? "production" : "development");

export const version = process.env.APP_VERSION || "1.0.0";
const release = `loan-portal@${version}`;

if (!dsn) {
  console.warn("[sentry] SENTRY_DSN_BACKEND is not set. Backend events will not be sent.");
}

Sentry.init({
  dsn,
  debug: process.env.SENTRY_DEBUG === "true",
  environment,
  release,

  // Whole-transaction tracing. Sentry's N+1 query detection is
  // built on transactions, so the backend does not stream spans.
  traceLifecycle: "static",
  tracesSampler: ({ name, inheritOrSampleWith }) => {
    // Not traced: health checks, the event tunnel, the HTML page shell and
    // stray background queries that run outside any request.
    if (name.includes("/healthz") || name.includes("/api/monitoring") || name.includes("(?!") || /^(select|insert|update) /i.test(name)) return 0;
    return inheritOrSampleWith(1.0);
  },

  integrations: (defaults) => [
    // "Dedupe" drops an event that looks like the previous one. On a server,
    // identical errors from different customers are separate occurrences and
    // must be counted, so it is removed. The quota guard below caps volume.
    ...defaults.filter((i) => i.name !== "Dedupe"),
    // Hide "acquire connection" spans so query spans sit next to each other.
    Sentry.postgresIntegration({ ignoreConnectSpans: true }),
    // Browser events arrive at /api/monitoring and are forwarded to Sentry
    // from here, so ad blockers cannot drop them.
    ...(frontendDsn
      ? [Sentry.serveTunnelIntegration({ path: "/api/monitoring", allowedDsns: [frontendDsn] })]
      : []),
  ],

  beforeSend(event, hint) {
    // Business errors (errors.js) carry their own tags, context and grouping.
    const err = hint?.originalException;
    if (err && typeof err === "object") {
      if (err.tags) event.tags = { ...event.tags, ...err.tags };
      if (err.context) event.contexts = { ...event.contexts, details: err.context };
      if (err.fingerprint) event.fingerprint = err.fingerprint;
    }

    // Quota guard: one error type cannot flood the monthly allowance.
    const ex = event.exception?.values?.at(-1);
    const verdict = allowEvent(ex ? `${ex.type}|${String(ex.value).slice(0, 60)}` : event.message || "unknown");
    if (!verdict.allowed) return null;
    if (verdict.suppressed > 0) {
      event.extra = { ...event.extra, events_dropped_by_quota_guard: verdict.suppressed };
    }

    // PAN and Aadhaar numbers are masked before the event leaves the server.
    return scrubEvent(event);
  },

  beforeSendLog(log) {
    if (typeof log.message === "string") log.message = scrubString(log.message);
    if (log.attributes) log.attributes = deepScrub(log.attributes);
    return log;
  },
});
