import express from "express";
import * as Sentry from "@sentry/node";
import { pool, query, seed, saveSetting, getSetting } from "../db.js";
import { cacheClear } from "../lib/cache.js";
import { enqueue, listJobs } from "../worker.js";
import { runDayEnd, lastRuns, stepNames } from "../jobs/dayEnd.js";
import { disburseLoan, pendingUpi } from "./api.js";
import { AppError, ValidationError, NotFoundError } from "../errors.js";

// Back-office API for branch staff. This demo has no login, so these routes
// are open; they only ever touch sample data.
export const backoffice = express.Router();
const json = express.json({ limit: "200kb" });

backoffice.use((_req, _res, next) => {
  Sentry.setUser({ id: "staff-ops-1", username: "Operations desk" });
  Sentry.setTag("area", "backoffice");
  next();
});

backoffice.get("/overview", async (_req, res) => {
  const r = await query(
    `select (select count(*)::int from loans where status = 'ACTIVE') as active_loans,
            (select coalesce(sum(principal), 0) from loans where status = 'ACTIVE') as book_value,
            (select count(*)::int from loans where status = 'APPROVED') as awaiting_disbursal,
            (select count(*)::int from loans where status = 'SANCTIONED') as awaiting_approval,
            (select count(*)::int from customers) as customers`,
  );
  res.json({ ...r.rows[0], baseRate: Number(await getSetting("base_rate", 10.5)) });
});

// ---------- Loan book ----------
backoffice.get("/loans", async (_req, res) => {
  const loans = (await query("select id, customer_id, product, principal, rate, status, created_at from loans where status in ('ACTIVE', 'APPROVED', 'DISBURSED') order by created_at desc, id limit 250")).rows;
  // Customer and next instalment are fetched one loan at a time: 250 loans
  // means 500 extra queries on every page load.
  for (const loan of loans) {
    const customer = await query("select name, city from customers where id = $1", [loan.customer_id]);
    loan.customer = customer.rows[0];
  }
  for (const loan of loans) {
    const next = await query("select due_date, amount from emi_schedule where loan_id = $1 and status = 'DUE' order by installment_no limit 1", [loan.id]);
    loan.nextEmi = next.rows[0] || null;
  }
  res.json(loans);
});

// ---------- Customer search ----------
backoffice.get("/customers", async (req, res) => {
  const q = String(req.query.q || "").trim().slice(0, 60);
  // The search text is pasted directly into the SQL. A name containing an
  // apostrophe (D'Souza, O'Brien) ends the string early and breaks the query.
  // This is also a SQL-injection hole; see README for how the demo contains it.
  const sql = `select id, name, city, phone, segment from customers where name ilike '%${q}%' order by name limit $1`;
  const client = await pool.connect();
  try {
    // Containment for a public demo: read-only transaction, short timeout,
    // and a bound parameter so the driver refuses stacked statements.
    await client.query("begin transaction read only");
    await client.query("set local statement_timeout = 2000");
    const r = await client.query(sql, [25]);
    res.json(r.rows);
  } finally {
    await client.query("rollback").catch(() => {});
    client.release();
  }
});

// ---------- Disbursements ----------
backoffice.get("/disbursements", async (_req, res) => {
  const r = await query(
    `select l.id, l.product, l.principal, l.status, c.name as customer, c.city
     from loans l join customers c on c.id = l.customer_id
     where l.status in ('APPROVED', 'DISBURSED') and l.customer_id <= 30 order by l.id`,
  );
  res.json(r.rows);
});

backoffice.post("/disbursements/:id", async (req, res) => {
  const loan = (await query("select * from loans where id = $1", [Number(req.params.id)])).rows[0];
  if (!loan) throw new NotFoundError("Loan");
  if (loan.status !== "APPROVED") throw new ValidationError(`Loan is ${loan.status}, not APPROVED`, { status: 409 });
  Sentry.setTags({ "loan.product": loan.product, "loan.amount_band": Number(loan.principal) > 500000 ? "above-5-lakh" : "up-to-5-lakh" });
  const transfer = await disburseLoan(loan, { ifsc: "DEMO0001234", account: "XXXXXX4821" });
  res.json({ ok: true, utr: transfer.utr });
});

// ---------- Bulk approval ----------
// A realistic export from a spreadsheet: one row has its bank details missing.
backoffice.get("/bulk-approval/sample.csv", async (_req, res) => {
  const loans = (await query("select l.id, c.name, l.principal from loans l join customers c on c.id = l.customer_id where l.status = 'SANCTIONED' order by l.id limit 5")).rows;
  const lines = ["loan_id,customer,amount,ifsc,account_number"];
  loans.forEach((l, i) => lines.push(`${l.id},${l.name},${Number(l.principal)},${i === 0 ? "," : `DEMO000${1200 + i},50100${String(40000 + l.id * 7)}`}`));
  res.type("text/csv").set("content-disposition", 'attachment; filename="approvals-batch.csv"').send(lines.join("\n") + "\n");
});

backoffice.post("/bulk-approval", express.text({ type: () => true, limit: "200kb" }), async (req, res) => {
  const rows = String(req.body || "").trim().split(/\r?\n/).slice(1).filter(Boolean);
  if (!rows.length) throw new ValidationError("The file has no rows");
  const queued = [];
  for (const row of rows) {
    const [loanId, customer, amount, ifsc, account] = row.split(",").map((x) => x.trim());
    if (!Number(loanId)) throw new ValidationError(`Row "${row}" has no loan id`);
    // Bank details are treated as optional here, so a row without them is
    // queued anyway with `beneficiary: null`.
    const beneficiary = ifsc && account ? { ifsc, account } : null;
    await query("update loans set status = 'APPROVED' where id = $1 and status = 'SANCTIONED'", [Number(loanId)]);
    const job = await enqueue("disbursements", { loanId: Number(loanId), customer, amount: Number(amount), beneficiary });
    queued.push(job.id);
  }
  res.status(202).json({ queued });
});

backoffice.get("/jobs", async (_req, res) => res.json(await listJobs()));

backoffice.post("/jobs/:id/cancel", async (req, res) => {
  const r = await query("update jobs set status = 'CANCELLED', updated_at = now() where id = $1 and status in ('PENDING', 'RETRYING', 'PARKED')", [Number(req.params.id)]);
  res.json({ cancelled: r.rowCount });
});

// ---------- Interest rates ----------
backoffice.get("/rates", async (_req, res) => res.json({ baseRate: Number(await getSetting("base_rate", 10.5)) }));

backoffice.put("/rates", json, async (req, res) => {
  const rate = Number(req.body?.baseRate);
  if (!(rate >= 5 && rate <= 30)) throw new ValidationError("Enter a rate between 5% and 30%");
  await saveSetting("base_rate", rate); // the offers cache is not cleared here
  res.json({ baseRate: rate });
});

// ---------- Day-end ----------
backoffice.get("/day-end", async (_req, res) => res.json({ steps: stepNames, runs: await lastRuns() }));

backoffice.post("/day-end/run", async (_req, res) => {
  // A job run is its own trace, not part of the button click.
  res.json(await Sentry.startNewTrace(() => runDayEnd("back-office")));
});

// ---------- Restore sample data ----------
let lastRestore = 0;
backoffice.post("/restore", async (_req, res) => {
  if (Date.now() - lastRestore < 15000) throw new AppError("Sample data was restored a moment ago. Try again in 15 seconds.", { status: 429, code: "RATE_LIMITED" });
  lastRestore = Date.now();
  cacheClear();
  pendingUpi.clear();
  await Sentry.suppressTracing(() => seed());
  res.json({ ok: true });
});
