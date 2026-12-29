import * as Sentry from "@sentry/node";
import { pool, query } from "./db.js";

// A small Postgres-backed job queue. The worker runs inside the web process
// because Render's free plan has no background workers.
//
// Jobs are processed strictly in order and a failing job is retried without
// a limit, so one bad job blocks everything behind it.

const POLL_MS = 2000;
const RETRY_DELAY_MS = 5000;
// Safety valve for the demo, not part of the bug: after this many attempts
// the job is parked so a forgotten tab cannot use up the Sentry error quota.
const SAFETY_PARK_AFTER = 20;

let handlers = {};
export function registerHandler(queue, fn) {
  handlers[queue] = fn;
}

export async function enqueue(queue, payload) {
  return Sentry.startSpan(
    { name: queue, op: "queue.publish", attributes: { "messaging.destination.name": queue, "messaging.system": "postgres", "messaging.message.body.size": JSON.stringify(payload).length } },
    async (span) => {
      // Trace headers travel with the job so the worker continues the same trace.
      const trace = Sentry.getTraceData();
      const r = await query("insert into jobs (queue, payload, trace_headers) values ($1, $2::jsonb, $3::jsonb) returning id", [queue, JSON.stringify(payload), JSON.stringify(trace)]);
      span.setAttribute("messaging.message.id", String(r.rows[0].id));
      return r.rows[0];
    },
  );
}

async function nextJob() {
  // Strict FIFO: always the oldest unfinished job, even if it keeps failing.
  const r = await pool.query(
    "select * from jobs where status in ('PENDING', 'RETRYING') order by id limit 1",
  );
  return r.rows[0];
}

async function processJob(job) {
  const trace = job.trace_headers || {};
  await Sentry.withIsolationScope(async (scope) => {
    scope.setTags({ "job.id": String(job.id), "job.queue": job.queue, "job.attempt": String(job.attempts + 1) });
    await Sentry.continueTrace({ sentryTrace: trace["sentry-trace"], baggage: trace.baggage }, async () => {
      await Sentry.startSpan({ name: `worker ${job.queue}`, op: "queue.task", forceTransaction: true }, async () => {
        await Sentry.startSpan(
          {
            name: job.queue,
            op: "queue.process",
            attributes: {
              "messaging.message.id": String(job.id),
              "messaging.destination.name": job.queue,
              "messaging.system": "postgres",
              "messaging.message.retry.count": job.attempts,
              "messaging.message.receive.latency": Date.now() - new Date(job.created_at).getTime(),
            },
          },
          async (span) => {
            try {
              await handlers[job.queue](job.payload, job);
              await query("update jobs set status = 'DONE', attempts = attempts + 1, updated_at = now() where id = $1", [job.id]);
            } catch (err) {
              span.setStatus({ code: 2, message: "internal_error" });
              const attempts = job.attempts + 1;
              const waiting = (await query("select count(*)::int as n from jobs where status = 'PENDING' and id > $1", [job.id])).rows[0].n;
              scope.setContext("queue", { jobId: job.id, attempts, jobsBlockedBehindThisOne: waiting, payload: job.payload });
              Sentry.captureException(err);
              const parked = attempts >= SAFETY_PARK_AFTER;
              await query("update jobs set status = $1, attempts = $2, last_error = $3, updated_at = now() where id = $4", [parked ? "PARKED" : "RETRYING", attempts, String(err.message).slice(0, 300), job.id]);
            }
          },
        );
      });
    });
  });
}

let timer = null;
let busy = false;
let nextRetryAt = 0;

async function tick() {
  if (busy) return;
  busy = true;
  try {
    // The poll query is not traced; only real job runs are.
    const job = await Sentry.suppressTracing(() => nextJob());
    if (!job) return;
    if (job.status === "RETRYING" && Date.now() < nextRetryAt) return;
    await processJob(job);
    nextRetryAt = Date.now() + RETRY_DELAY_MS;
  } catch (err) {
    console.error("[worker] poll failed:", err.message);
  } finally {
    busy = false;
  }
}

export function startWorker() {
  if (timer) return;
  timer = setInterval(tick, POLL_MS);
  timer.unref?.();
}

export async function listJobs() {
  const r = await query("select id, payload, status, attempts, last_error, created_at, updated_at from jobs order by id desc limit 30");
  return r.rows;
}
