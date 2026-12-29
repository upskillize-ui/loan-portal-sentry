// Helpers shared by the Sentry setup: data scrubbing and a quota guard.
// This module must not import pg/express: instrument.js loads it before
// Sentry starts.

// ---------- PII scrubbing ----------
const PAN = /\b[A-Z]{5}[0-9]{4}[A-Z]\b/g;
const AADHAAR = /\b(\d{4})[ -]?(\d{4})[ -]?(\d{4})\b/g;

export function scrubString(s) {
  return s
    .replace(PAN, "[PAN redacted]")
    .replace(AADHAAR, (_m, _a, _b, last) => `[Aadhaar redacted ••••${last}]`);
}

export function deepScrub(value, depth = 0) {
  if (depth > 8 || value == null) return value;
  if (typeof value === "string") return scrubString(value);
  if (Array.isArray(value)) return value.map((v) => deepScrub(v, depth + 1));
  if (typeof value === "object") {
    const out = {};
    for (const [k, v] of Object.entries(value)) out[k] = deepScrub(v, depth + 1);
    return out;
  }
  return value;
}

// Only free-text parts of the event are scrubbed. IDs, trace data and stack
// frames are left alone.
export function scrubEvent(event) {
  if (event.message) event.message = scrubString(event.message);
  if (event.extra) event.extra = deepScrub(event.extra);
  if (event.contexts) {
    for (const key of Object.keys(event.contexts)) {
      if (key === "trace" || key === "runtime" || key === "os") continue;
      event.contexts[key] = deepScrub(event.contexts[key]);
    }
  }
  if (event.request?.data) event.request.data = deepScrub(event.request.data);
  if (typeof event.request?.query_string === "string") event.request.query_string = scrubString(event.request.query_string);
  if (event.request?.url) event.request.url = scrubString(event.request.url);
  for (const ex of event.exception?.values || []) {
    if (ex.value) ex.value = scrubString(ex.value);
  }
  for (const crumb of event.breadcrumbs || []) {
    if (crumb.message) crumb.message = scrubString(crumb.message);
    if (crumb.data) crumb.data = deepScrub(crumb.data);
  }
  return event;
}

// ---------- Quota guard ----------
// Sentry's free plan includes 5,000 errors a month. No single error type may
// send more than 100 events in 10 minutes or 400 in a day; the rest are
// counted and dropped.
const WINDOWS = [
  { ms: 10 * 60 * 1000, max: 100 },
  { ms: 24 * 60 * 60 * 1000, max: 400 },
];
const buckets = new Map();
export function allowEvent(key) {
  const now = Date.now();
  let b = buckets.get(key);
  if (!b) {
    b = { windows: WINDOWS.map(() => ({ start: now, sent: 0 })), suppressed: 0 };
    buckets.set(key, b);
  }
  b.windows.forEach((w, i) => {
    if (now - w.start > WINDOWS[i].ms) Object.assign(w, { start: now, sent: 0 });
  });
  if (b.windows.some((w, i) => w.sent >= WINDOWS[i].max)) {
    b.suppressed += 1;
    return { allowed: false, suppressed: b.suppressed };
  }
  b.windows.forEach((w) => (w.sent += 1));
  return { allowed: true, suppressed: b.suppressed };
}
