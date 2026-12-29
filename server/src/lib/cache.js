import * as Sentry from "@sentry/node";

// Tiny in-memory cache. Each read/write is recorded as a cache span so the
// trace shows whether a value came from the cache.
const store = new Map();

export function cacheGet(key) {
  return Sentry.startSpan({ name: key, op: "cache.get", attributes: { "cache.key": [key] } }, (span) => {
    const hit = store.get(key);
    const fresh = hit && hit.expires > Date.now();
    span.setAttribute("cache.hit", Boolean(fresh));
    if (!fresh) return undefined;
    span.setAttribute("cache.item_age_seconds", Math.round((Date.now() - hit.storedAt) / 1000));
    return { value: hit.value, ageSeconds: Math.round((Date.now() - hit.storedAt) / 1000) };
  });
}

export function cachePut(key, value, ttlSeconds) {
  return Sentry.startSpan({ name: key, op: "cache.put", attributes: { "cache.key": [key], "cache.ttl": ttlSeconds } }, () => {
    store.set(key, { value, storedAt: Date.now(), expires: Date.now() + ttlSeconds * 1000 });
  });
}

export function cacheClear() {
  store.clear();
}
