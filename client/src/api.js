import * as Sentry from "@sentry/react";

export class ApiError extends Error {
  constructor(message, { status, code, method, route }) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.method = method;
    this.route = route;
  }
}

// "/api/loans/12/pay?x=1" -> "/api/loans/:id/pay", so errors group by endpoint.
const routeOf = (path) => path.split("?")[0].replace(/\/\d+(?=\/|$)/g, "/:id").replace(/\/upi_[a-z0-9]+/g, "/:ref");

// Every non-2xx response is reported to Sentry here, even if the screen that
// made the call ignores the failure. `quiet` is for background polling.
export async function api(path, { method = "GET", body, headers = {}, quiet = false, raw = false } = {}) {
  const res = await fetch(path, {
    method,
    headers: { ...(body !== undefined && !raw ? { "content-type": "application/json" } : {}), ...headers },
    body: body === undefined ? undefined : raw ? body : JSON.stringify(body),
  });
  const data = await res.json().catch(() => null);
  if (res.ok) return data;

  const route = routeOf(path);
  const err = new ApiError(`${method} ${route} failed with ${res.status}${data?.code ? ` (${data.code})` : ""}`, { status: res.status, code: data?.code, method, route });
  err.userMessage = data?.error || "Something went wrong.";
  if (quiet) throw err;
  err.sentryEventId = Sentry.withScope((scope) => {
    scope.setTags({ "http.status": String(res.status), "api.code": data?.code || "unknown", "api.route": route });
    scope.setContext("api", { method, route, status: res.status, code: data?.code, serverMessage: data?.error });
    scope.setFingerprint(["api-error", method, route, String(res.status), data?.code || ""]);
    scope.setLevel(res.status >= 500 ? "error" : "warning");
    return Sentry.captureException(err);
  });
  throw err;
}

export const inr = (n, digits = 2) => "₹" + Number(n).toLocaleString("en-IN", { minimumFractionDigits: digits, maximumFractionDigits: digits });
export const inr0 = (n) => inr(n, 0);
export const day = (d) => new Date(d).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
