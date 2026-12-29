import * as Sentry from "@sentry/node";
import { query } from "../db.js";
import { DayEndError } from "../errors.js";

// The day-end process. Branch staff start it from the back office once
// business closes; it must finish every day.
//
// The four steps run in order with no isolation between them, so a failure in
// one step leaves the later steps undone.

export const MONITOR_SLUG = "day-end-processing";
const MONITOR_CONFIG = {
  schedule: { type: "crontab", value: "0 18 * * *" }, // expected by 18:00 every day
  timezone: "Asia/Kolkata",
  checkinMargin: 120, // minutes late before it counts as missed
  maxRuntime: 10, // minutes before it counts as timed out
  failureIssueThreshold: 1,
  recoveryThreshold: 1,
};

const STEPS = [
  {
    name: "Accrue interest on running loans",
    run: async () => (await query("select count(*)::int as n from loans where status = 'ACTIVE'")).rows[0].n,
  },
  {
    name: "Reconcile gateway settlements",
    run: async () => {
      const intents = (await query("select ref, amount, created_at, settled_at from payment_intents where created_at::date = current_date order by created_at")).rows;
      for (const intent of intents) {
        // Assumes every payment received today has been settled. A payment
        // left half-finished by out-of-order webhooks has no settlement time.
        const minutesToSettle = (intent.settled_at.getTime() - intent.created_at.getTime()) / 60000;
        Sentry.logger.info(Sentry.logger.fmt`settlement ${intent.ref} reconciled`, { ref: intent.ref, minutesToSettle });
      }
      return intents.length;
    },
  },
  {
    name: "Mark overdue instalments and apply late fees",
    run: async () => (await query("select count(*)::int as n from emi_schedule where status = 'DUE' and due_date < current_date")).rows[0].n,
  },
  {
    name: "Queue tomorrow's EMI reminders",
    run: async () => (await query("select count(distinct l.customer_id)::int as n from emi_schedule e join loans l on l.id = e.loan_id where e.status = 'DUE' and e.due_date <= current_date + 7")).rows[0].n,
  },
];

export const stepNames = STEPS.map((s) => s.name);

export async function runDayEnd(trigger) {
  return Sentry.withIsolationScope(async (scope) => {
    scope.setTags({ "job.name": MONITOR_SLUG, "job.trigger": trigger });
    const run = (await query("insert into job_runs (job, status) values ($1, 'RUNNING') returning id", [MONITOR_SLUG])).rows[0];
    const steps = STEPS.map((s) => ({ name: s.name, status: "not run", records: null }));
    let failed = null;
    try {
      await Sentry.withMonitor(
        MONITOR_SLUG,
        () =>
          Sentry.startSpan({ name: `job ${MONITOR_SLUG}`, op: "queue.task", forceTransaction: true }, async () => {
            for (const [i, step] of STEPS.entries()) {
              try {
                steps[i].records = await Sentry.startSpan({ name: step.name, op: "function" }, step.run);
                steps[i].status = "done";
              } catch (err) {
                steps[i].status = "failed";
                throw new DayEndError(`Day-end stopped at step ${i + 1} of ${STEPS.length} (${step.name}): ${err.message}`, {
                  cause: err,
                  context: { failedStep: step.name, stepNumber: i + 1, stepsNotRun: STEPS.slice(i + 1).map((s) => s.name) },
                });
              }
            }
          }),
        MONITOR_CONFIG,
      );
    } catch (err) {
      failed = err;
      if (err.context) scope.setContext("day_end_run", { ...err.context, steps });
      scope.setTags({ "dayend.failed_step": err.context?.failedStep || "unknown" });
      Sentry.captureException(err);
    }
    await query("update job_runs set status = $1, steps = $2::jsonb, detail = $3 where id = $4", [failed ? "FAILED" : "COMPLETED", JSON.stringify(steps), failed ? String(failed.message).slice(0, 300) : null, run.id]);
    return { status: failed ? "failed" : "completed", steps, error: failed ? failed.message : null };
  });
}

export async function lastRuns() {
  return (await query("select id, status, steps, detail, started_at from job_runs where job = $1 order by id desc limit 5", [MONITOR_SLUG])).rows;
}
