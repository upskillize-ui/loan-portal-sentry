import * as Sentry from "@sentry/react";
import { useEffect } from "react";
import { useLocation, useNavigationType, createRoutesFromChildren, matchRoutes } from "react-router-dom";

// Settings come from the server at request time (see index.html).
export function readConfig() {
  try {
    return JSON.parse(document.getElementById("app-config").textContent);
  } catch {
    // Vite dev server: the placeholder is not replaced, so read .env instead.
    return { dsn: import.meta.env.VITE_SENTRY_DSN || "", environment: "development", release: "loan-portal@dev", version: "dev", tunnel: false };
  }
}
export const config = readConfig();

const PAN = /\b[A-Z]{5}[0-9]{4}[A-Z]\b/g;
const AADHAAR = /\b(\d{4})[ -]?(\d{4})[ -]?(\d{4})\b/g;
const scrub = (s) => s.replace(PAN, "[PAN redacted]").replace(AADHAAR, (_m, _a, _b, last) => `[Aadhaar redacted ••••${last}]`);
function deepScrub(v, depth = 0) {
  if (depth > 6 || v == null) return v;
  if (typeof v === "string") return scrub(v);
  if (Array.isArray(v)) return v.map((x) => deepScrub(x, depth + 1));
  if (typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, deepScrub(x, depth + 1)]));
  return v;
}

// Replays are recorded only for sessions that hit an error. Each one uses 1 of
// the 50 monthly replays on Sentry's free plan. Opening the site once with
// ?replay=off switches recording off in this browser (?replay=on restores it).
const flag = new URLSearchParams(window.location.search).get("replay");
if (flag === "off" || flag === "on") localStorage.setItem("replay", flag);
const replayEnabled = localStorage.getItem("replay") !== "off";

// Quota guard: one browser tab sends at most 30 events per issue every 10
// minutes, so a page stuck in a retry loop cannot use up the monthly allowance.
const sentCounts = new Map();
function withinQuota(event) {
  const key = (event.fingerprint || []).join("|") || event.exception?.values?.[0]?.value || event.message || "unknown";
  const now = Date.now();
  let b = sentCounts.get(key);
  if (!b || now - b.start > 600000) sentCounts.set(key, (b = { start: now, sent: 0 }));
  b.sent += 1;
  return b.sent <= 30;
}

function initSentry() {
  if (!config.dsn) {
    console.warn("[sentry] No frontend DSN configured. Browser events will not be sent.");
    return;
  }
  Sentry.init({
    dsn: config.dsn,
    environment: config.environment,
    release: config.release,
    // Events go to our own server first, which forwards them to Sentry.
    tunnel: config.tunnel ? { path: "/api/monitoring" } : undefined,
    integrations: [
      Sentry.reactRouterV7BrowserTracingIntegration({ useEffect, useLocation, useNavigationType, createRoutesFromChildren, matchRoutes }),
      // Text is shown so the replay is readable; every input is masked, and
      // anything with the class "sentry-mask" is hidden too.
      Sentry.replayIntegration({ maskAllText: false, maskAllInputs: true, blockAllMedia: false }),
      Sentry.feedbackIntegration({ colorScheme: "light", showBranding: false, autoInject: false }),
    ],
    tracesSampleRate: 1.0,
    replaysSessionSampleRate: 0,
    replaysOnErrorSampleRate: replayEnabled ? 1.0 : 0,
    beforeSend(event) {
      if (!withinQuota(event)) return null;
      // PAN and Aadhaar numbers never leave the browser inside an error report.
      if (event.message) event.message = scrub(event.message);
      if (event.extra) event.extra = deepScrub(event.extra);
      if (event.contexts?.api) event.contexts.api = deepScrub(event.contexts.api);
      for (const crumb of event.breadcrumbs || []) {
        if (crumb.message) crumb.message = scrub(crumb.message);
        if (crumb.data) crumb.data = deepScrub(crumb.data);
      }
      return event;
    },
  });
}

// Runs on import, so this module must be the first import in main.jsx.
initSentry();
