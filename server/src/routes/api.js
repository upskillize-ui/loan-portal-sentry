import express from "express";
import crypto from "node:crypto";
import * as Sentry from "@sentry/node";
import { query, getClient, getSetting, CURRENT_CUSTOMER_ID } from "../db.js";
import { buildSchedule } from "../lib/emi.js";
import { cacheGet, cachePut } from "../lib/cache.js";
import {
  ValidationError, SessionExpiredError, NotFoundError, DuplicateDebitError, BankTransferError,
  InvalidPaymentTransitionError, RateMismatchError, StorageTimeoutError, AppError,
} from "../errors.js";

export const api = express.Router();
const json = express.json({ limit: "200kb" });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const selfUrl = (path) => `http://127.0.0.1:${process.env.PORT || 4000}${path}`;

// ---------- The signed-in customer ----------
// There is no login in this demo: every customer page acts as one customer.
// Each Sentry event still records who was affected.
async function loadCustomer(req, _res, next) {
  const r = await query("select id, name, email, phone, segment, city, address, pincode, pan, aadhaar from customers where id = $1", [CURRENT_CUSTOMER_ID]);
  req.customer = r.rows[0];
  Sentry.setUser({ id: String(req.customer.id), username: req.customer.name, email: req.customer.email });
  Sentry.setTags({ "customer.segment": req.customer.segment, "customer.city": req.customer.city });
  next();
}

const mask = (value, keep = 4) => (value ? "•".repeat(Math.max(0, value.replace(/\s/g, "").length - keep)) + value.replace(/\s/g, "").slice(-keep) : "");
const publicProfile = (c) => ({ id: c.id, name: c.name, email: c.email, phone: c.phone, city: c.city, address: c.address, pincode: c.pincode, panMasked: mask(c.pan), aadhaarMasked: mask(c.aadhaar) });

api.get("/me", loadCustomer, async (req, res) => {
  const balance = (await query("select balance from accounts where customer_id = $1", [req.customer.id])).rows[0].balance;
  res.json({ ...publicProfile(req.customer), accountBalance: balance });
});

// ---------- Profile ----------
api.put("/profile", loadCustomer, json, async (req, res) => {
  const { address, city, pincode, phone } = req.body || {};
  if (!address || !city || !pincode) throw new ValidationError("Address, city and PIN code are required");

  // The whole record, PAN and Aadhaar included, is attached to any error
  // "for debugging". The scrubbing step in instrument.js is what keeps those
  // numbers out of Sentry.
  Sentry.setContext("profile_update", { submitted: req.body, existingRecord: req.customer });

  // The PIN code is passed straight to an integer column. "560 001" (with a
  // space, as many people type it) is rejected by the database.
  await query("update customers set address = $1, city = $2, pincode = $3, phone = $4 where id = $5", [address, city, pincode, phone || req.customer.phone, req.customer.id]);
  res.json({ ok: true });
});

// ---------- Loans ----------
api.get("/loans", loadCustomer, async (req, res) => {
  const loans = await query(
    `select l.id, l.product, l.principal, l.rate, l.tenure_months, l.status, l.purpose, l.created_at,
            (select coalesce(sum(amount), 0) from payments p where p.loan_id = l.id and p.status = 'SUCCESS') as total_paid,
            (select count(*)::int from emi_schedule e where e.loan_id = l.id and e.status = 'PAID') as paid_count
     from loans l where l.customer_id = $1 order by (l.status = 'CLOSED'), l.created_at desc`,
    [req.customer.id],
  );
  const next = await query(
    `select distinct on (loan_id) loan_id, installment_no, due_date, amount from emi_schedule
     where loan_id = any($1) and status = 'DUE' order by loan_id, installment_no`,
    [loans.rows.map((l) => l.id)],
  );
  const nextBy = new Map(next.rows.map((x) => [x.loan_id, x]));
  res.json(loans.rows.map((l) => ({ ...l, nextEmi: nextBy.get(l.id) || null })));
});

api.get("/transactions", loadCustomer, async (req, res) => {
  const r = await query(
    `select p.id, p.amount, p.method, p.created_at, l.product from payments p join loans l on l.id = p.loan_id
     where l.customer_id = $1 and p.status = 'SUCCESS' order by p.created_at desc, p.id desc limit 5`,
    [req.customer.id],
  );
  res.json(r.rows);
});

async function ownLoan(req) {
  const r = await query("select * from loans where id = $1 and customer_id = $2", [Number(req.params.id), req.customer.id]);
  if (!r.rows.length) throw new NotFoundError("Loan");
  return r.rows[0];
}

api.get("/loans/:id", loadCustomer, async (req, res) => {
  const loan = await ownLoan(req);
  const emis = (await query("select installment_no, due_date, amount, status from emi_schedule where loan_id = $1 order by installment_no", [loan.id])).rows;
  const schedule = buildSchedule(Number(loan.principal), Number(loan.rate), loan.tenure_months);
  const nextEmi = emis.find((e) => e.status === "DUE") || null; // null once the loan is fully repaid
  res.json({
    id: loan.id, product: loan.product, principal: Number(loan.principal), rate: Number(loan.rate), tenureMonths: loan.tenure_months,
    status: loan.status, purpose: loan.purpose, emi: schedule.emi, nextEmi,
    schedule: schedule.rows.map((row, i) => ({ ...row, dueDate: emis[i]?.due_date, status: emis[i]?.status })),
  });
});

async function dueInstalment(loan, installmentNo) {
  const inst = (await query("select * from emi_schedule where loan_id = $1 and installment_no = $2", [loan.id, installmentNo])).rows[0];
  if (!inst) throw new NotFoundError("Instalment");
  if (inst.status === "PAID") throw new ValidationError("This instalment is already paid", { status: 409, code: "ALREADY_PAID" });
  return inst;
}

// Pay an EMI from the linked bank account.
api.post("/loans/:id/pay", loadCustomer, json, async (req, res) => {
  const loan = await ownLoan(req);
  const installmentNo = Number(req.body?.installmentNo);
  const inst = await dueInstalment(loan, installmentNo);

  // Read the balance, charge the gateway, then write the new balance.
  // There is no lock and no idempotency key, so two requests that arrive
  // together both pass the "already paid?" check above.
  const account = (await query("select balance from accounts where customer_id = $1", [req.customer.id])).rows[0];
  const charge = await fetch(selfUrl("/mock/gateway/charge"), {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ amount: inst.amount, loanId: loan.id, installmentNo }),
  }).then((r) => r.json());

  const newBalance = Number(account.balance) - Number(inst.amount);
  await query("update accounts set balance = $1 where customer_id = $2", [newBalance, req.customer.id]);
  await query("insert into payments (loan_id, installment_no, amount, method, status, gateway_ref) values ($1, $2, $3, 'BANK', 'SUCCESS', $4)", [loan.id, installmentNo, inst.amount, charge.ref]);
  await query("update emi_schedule set status = 'PAID' where id = $1", [inst.id]);

  // Post-payment reconciliation catches what the missing lock allowed.
  const dup = await query("select id, gateway_ref, created_at from payments where loan_id = $1 and installment_no = $2 and status = 'SUCCESS' order by id", [loan.id, installmentNo]);
  if (dup.rows.length > 1 && dup.rows[0].gateway_ref !== charge.ref) {
    throw new DuplicateDebitError(`Customer charged ${dup.rows.length} times for one EMI`, {
      tags: { "payment.duplicate": "true", "loan.product": loan.product },
      context: {
        loanId: loan.id, installmentNo, amount: Number(inst.amount), gatewayCharges: dup.rows.map((p) => p.gateway_ref),
        ledgerBalanceAfter: newBalance, note: "Gateway charged twice; ledger debited once (lost update).",
      },
    });
  }
  res.json({ ok: true, paid: Number(inst.amount), balance: newBalance, gatewayRef: charge.ref });
});

// ---------- UPI payments ----------
export const pendingUpi = new Map();
// The gateway confirms a UPI payment by calling our webhook. Those calls can
// arrive late, out of order, or more than once.
function simulateGatewayWebhooks(ref, amount) {
  const id = () => "evt_" + crypto.randomBytes(5).toString("hex");
  const success = id();
  const deliveries = [
    [900, { eventId: success, type: "payment.success", ref, amount }], // arrives first
    [2600, { eventId: id(), type: "payment.created", ref, amount }], // late
    [4300, { eventId: id(), type: "payment.authorized", ref, amount }], // late
    [6000, { eventId: success, type: "payment.success", ref, amount }], // retry of the first one
  ];
  for (const [delay, event] of deliveries) {
    setTimeout(() => {
      // Each delivery is its own request from the gateway, with its own trace.
      Sentry.suppressTracing(() =>
        fetch(selfUrl("/api/webhooks/payment"), { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(event) }).catch(() => {}),
      );
    }, delay);
  }
}

api.post("/loans/:id/pay-upi", loadCustomer, json, async (req, res) => {
  const loan = await ownLoan(req);
  const installmentNo = Number(req.body?.installmentNo);
  const inst = await dueInstalment(loan, installmentNo);
  const ref = "upi_" + crypto.randomBytes(6).toString("hex");
  Sentry.setTag("payment.ref", ref);
  Sentry.logger.info(Sentry.logger.fmt`UPI collect request sent for ${ref}`, { ref, loanId: loan.id, installmentNo, amount: Number(inst.amount) });
  // The webhook handler needs to know which EMI this reference pays for.
  pendingUpi.set(ref, { loanId: loan.id, installmentNo, amount: Number(inst.amount), customerId: req.customer.id });
  simulateGatewayWebhooks(ref, Number(inst.amount));
  res.status(202).json({ ref });
});

const ALLOWED_FROM = { "payment.created": [null], "payment.authorized": ["PENDING"], "payment.success": ["AUTHORIZED"] };

api.post("/webhooks/payment", json, async (req, res) => {
  const { eventId, type, ref } = req.body || {};
  if (!eventId || !ALLOWED_FROM[type] || !ref) throw new ValidationError("Malformed webhook");
  const order = pendingUpi.get(ref);
  if (!order) throw new NotFoundError("Payment reference");
  Sentry.setTags({ "webhook.type": type, "payment.ref": ref });

  // Retries of an event we have already handled are skipped...
  const seen = await query("select 1 from webhook_events where event_id = $1", [eventId]);
  if (seen.rows.length) {
    Sentry.logger.info(Sentry.logger.fmt`webhook ${type} for ${ref} ignored: duplicate of ${eventId}`, { eventId, type, ref });
    await query("insert into webhook_events (event_id, ref, type, outcome) values ($1, $2, $3, 'duplicate-ignored')", [eventId, ref, type]);
    return res.json({ ok: true, duplicate: true });
  }

  const current = (await query("select status from payment_intents where ref = $1", [ref])).rows[0]?.status ?? null;
  Sentry.logger.info(Sentry.logger.fmt`webhook ${type} received for ${ref} while status is ${current ?? "NONE"}`, { eventId, type, ref, currentStatus: current ?? "NONE" });

  // ...but nothing checks the ORDER of events before writing. Each handler
  // overwrites the record as if it were the latest news.
  if (type === "payment.created") {
    await query(
      `insert into payment_intents (ref, loan_id, installment_no, amount, status) values ($1, $2, $3, $4, 'PENDING')
       on conflict (ref) do update set status = 'PENDING', authorized_at = null, settled_at = null, updated_at = now()`,
      [ref, order.loanId, order.installmentNo, order.amount],
    );
  } else if (type === "payment.authorized") {
    await query("update payment_intents set status = 'AUTHORIZED', authorized_at = now(), updated_at = now() where ref = $1", [ref]);
  } else {
    await query(
      `insert into payment_intents (ref, loan_id, installment_no, amount, status, settled_at) values ($1, $2, $3, $4, 'PAID', now())
       on conflict (ref) do update set status = 'PAID', settled_at = now(), updated_at = now()`,
      [ref, order.loanId, order.installmentNo, order.amount],
    );
    await query("update emi_schedule set status = 'PAID' where loan_id = $1 and installment_no = $2", [order.loanId, order.installmentNo]);
    await query("insert into payments (loan_id, installment_no, amount, method, status, gateway_ref) values ($1, $2, $3, 'UPI', 'SUCCESS', $4)", [order.loanId, order.installmentNo, order.amount, ref]);
    await query("update accounts set balance = balance - $1 where customer_id = $2", [order.amount, order.customerId]);
  }

  const target = { "payment.created": "PENDING", "payment.authorized": "AUTHORIZED", "payment.success": "PAID" }[type];
  const legal = ALLOWED_FROM[type].includes(current);
  await query("insert into webhook_events (event_id, ref, type, outcome) values ($1, $2, $3, $4)", [eventId, ref, type, legal ? "applied" : "applied-out-of-order"]);
  if (!legal) {
    Sentry.logger.warn(Sentry.logger.fmt`payment ${ref} moved ${current ?? "NONE"} -> ${target} out of order`, { eventId, ref, from: current ?? "NONE", to: target });
    throw new InvalidPaymentTransitionError(`Payment status moved ${current ?? "NONE"} → ${target} on ${type}`, {
      tags: { "payment.transition": `${current ?? "NONE"}->${target}` },
      context: { eventId, ref, from: current ?? "NONE", to: target, note: "The record was overwritten before the order of events was checked." },
      // One issue for the whole problem, whichever transition triggered it.
      fingerprint: ["payment-webhook-out-of-order"],
    });
  }
  res.json({ ok: true, status: target });
});

api.get("/payments/:ref", async (req, res) => {
  const intent = (await query("select ref, loan_id, installment_no, amount, status, settled_at, updated_at from payment_intents where ref = $1", [req.params.ref])).rows[0] || null;
  const events = (await query("select type, outcome, received_at from webhook_events where ref = $1 order by id", [req.params.ref])).rows;
  res.json({ ref: req.params.ref, status: intent?.status ?? "PROCESSING", amount: intent?.amount ?? pendingUpi.get(req.params.ref)?.amount ?? null, events });
});

// Receipt for a UPI payment.
api.get("/payments/:ref/receipt", loadCustomer, async (req, res) => {
  const intent = (await query("select * from payment_intents where ref = $1", [req.params.ref])).rows[0];
  if (!intent) throw new NotFoundError("Payment");
  Sentry.setTag("payment.ref", intent.ref);
  // Assumes every payment that reaches this page has a settlement time. A
  // payment left half-finished by out-of-order webhooks does not.
  const settledOn = intent.settled_at.toISOString().slice(0, 10);
  res.json({ receiptNo: "RCPT-" + intent.ref.slice(-8).toUpperCase(), paidBy: req.customer.name, amount: Number(intent.amount), settledOn, loanId: intent.loan_id, installmentNo: intent.installment_no });
});

// ---------- Offers and rate lock ----------
async function currentRateFromDb() {
  return Number(await getSetting("base_rate", 10.5));
}

api.get("/offers", async (_req, res) => {
  // The headline rate is cached for 10 minutes. Nothing invalidates the
  // cache when the rate is changed in the back office.
  let rate;
  let source = "cache";
  const cached = cacheGet("rates:base");
  if (cached) {
    rate = cached.value;
  } else {
    rate = await currentRateFromDb();
    cachePut("rates:base", rate, 600);
    source = "database";
  }
  res.json({
    personalRate: rate,
    rateSource: source,
    offers: [
      { id: "pl", title: "Personal Loan", detail: "Up to ₹5,00,000, decided in 24 hours", rate },
      { id: "tw", title: "Two-Wheeler Loan", detail: "Up to 95% of the on-road price", rate: 11.0 },
      { id: "gl", title: "Gold Loan", detail: "Funds the same day against pledged gold", rate: 9.0 },
      { id: "ms", title: "MSME Working Capital", detail: "Collateral-free up to ₹10,00,000", rate: 13.25 },
    ],
  });
});

api.post("/offers/lock", loadCustomer, json, async (req, res) => {
  const offered = Number(req.body?.offeredRate);
  const current = await currentRateFromDb();
  const cached = cacheGet("rates:base");
  if (offered !== current) {
    throw new RateMismatchError(`Offer shown at ${offered}% but the sanction rate is ${current}%`, {
      tags: { "rate.offered": String(offered), "rate.current": String(current), "rate.source": cached ? "stale-cache" : "database" },
      context: { offeredRate: offered, currentRate: current, cacheAgeSeconds: cached?.ageSeconds ?? null, cacheTtlSeconds: 600, note: "Rate was changed in the database; the cache was not invalidated." },
    });
  }
  res.json({ ok: true, lockedRate: current });
});

// ---------- Eligibility check ----------
api.post("/eligibility", json, async (req, res) => {
  const pan = String(req.body?.pan || "");
  const income = Number(req.body?.income || 0);
  if (!/^[A-Z]{5}[0-9]{4}[A-Z]$/.test(pan)) throw new ValidationError("Enter a valid PAN");

  // A database connection is taken first and held for the whole request,
  // including the 12-second call to the credit bureau, which has no timeout.
  // The pool has 5 connections.
  const client = await getClient();
  try {
    await client.query("select 1 from customers limit 1");
    const bureau = await fetch(selfUrl(`/mock/bureau/score?pan=${pan}`)).then((r) => r.json());
    const eligible = bureau.score >= 650 && income >= 15000;
    await client.query("insert into eligibility_checks (pan_last4, score, eligible) values ($1, $2, $3)", [pan.slice(-4), bureau.score, eligible]);
    res.json({ eligible, score: bureau.score, maxAmount: eligible ? Math.round(income * 18) : 0 });
  } finally {
    client.release();
  }
});

// ---------- Loan application ----------
const FORM_SESSION_SECONDS = 120;

api.post("/applications/session", async (_req, res) => {
  const token = crypto.randomBytes(18).toString("hex");
  await query("insert into form_sessions (token, expires_at) values ($1, now() + ($2 || ' seconds')::interval)", [token, String(FORM_SESSION_SECONDS)]);
  res.json({ token });
});

api.post("/applications", loadCustomer, json, async (req, res) => {
  // The form session lasts 2 minutes from the moment the form is opened and
  // is never renewed while the customer is typing.
  const token = req.get("x-form-session") || "";
  const live = await query("select 1 from form_sessions where token = $1 and expires_at > now()", [token]);
  if (!live.rows.length) throw new SessionExpiredError();

  const body = req.body || {};
  if (!(Number(body.amount) > 0) || !(Number(body.tenureMonths) > 0)) throw new ValidationError("Enter a loan amount and tenure");
  await fetch(selfUrl("/mock/kyc/verify"), { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ customerId: req.customer.id }) });
  const loan = (
    await query(
      "insert into loans (customer_id, product, principal, rate, tenure_months, status, purpose) values ($1, $2, $3, $4, $5, 'APPLIED', $6) returning id",
      [req.customer.id, body.product || "Personal Loan", Number(body.amount), 12.5, Number(body.tenureMonths), body.purpose || null],
    )
  ).rows[0];
  res.status(201).json({ ok: true, applicationId: loan.id });
});

// ---------- Documents ----------
const STORAGE_DEADLINE_MS = 4000;
const STORAGE_BYTES_PER_SEC = 700 * 1024;

api.post("/documents", loadCustomer, express.raw({ type: () => true, limit: "25mb" }), async (req, res) => {
  const filename = String(req.query.filename || "document.pdf").slice(0, 120);
  const received = Buffer.isBuffer(req.body) ? req.body.length : 0;
  if (!received) throw new ValidationError("Empty upload");
  // The two sample links send a small placeholder and state the size they
  // stand for, so the walkthrough takes the same time on a slow connection.
  // A real file chosen from the computer is measured as received.
  const declared = Number(req.query.sample_bytes);
  const size = Number.isInteger(declared) && declared > received && declared <= 25 * 1048576 ? declared : received;
  const doc = (await query("insert into documents (customer_id, filename, size_bytes, status) values ($1, $2, $3, 'UPLOADING') returning id", [req.customer.id, filename, size])).rows[0];
  Sentry.setTags({ "upload.size_mb": (size / 1048576).toFixed(1) });

  // Writes to object storage in chunks, with a 4-second deadline. Files
  // above roughly 2.7 MB do not finish in time.
  const started = Date.now();
  let stored = 0;
  await Sentry.startSpan({ name: "object-storage put", op: "file.write", attributes: { "file.size": size } }, async () => {
    const chunk = 256 * 1024;
    while (stored < size) {
      if (Date.now() - started > STORAGE_DEADLINE_MS) break;
      await sleep((chunk / STORAGE_BYTES_PER_SEC) * 1000);
      stored = Math.min(size, stored + chunk);
    }
  });

  if (stored < size) {
    await query("update documents set status = 'PARTIAL', stored_bytes = $1 where id = $2", [stored, doc.id]);
    throw new StorageTimeoutError(`Upload timed out after ${STORAGE_DEADLINE_MS / 1000}s with ${Math.round((stored / size) * 100)}% stored`, {
      status: 504,
      tags: { "upload.outcome": "partial" },
      context: { documentId: doc.id, filename, sizeBytes: size, storedBytes: stored, deadlineMs: STORAGE_DEADLINE_MS },
    });
  }
  await query("update documents set status = 'STORED', stored_bytes = $1 where id = $2", [stored, doc.id]);
  res.status(201).json({ ok: true, documentId: doc.id });
});

api.get("/documents", loadCustomer, async (req, res) => {
  const r = await query("select id, filename, size_bytes, stored_bytes, status, created_at from documents where customer_id = $1 order by id desc limit 20", [req.customer.id]);
  res.json(r.rows);
});

// Shared with the disbursement queue and the back office.
export async function disburseLoan(loan, beneficiary) {
  const client = await getClient();
  try {
    await client.query("begin");
    await client.query("update loans set status = 'DISBURSED' where id = $1", [loan.id]);
    await client.query("commit"); // committed before the money has moved
  } finally {
    client.release();
  }
  // Every disbursement goes by IMPS, whatever the amount.
  const resp = await fetch(selfUrl("/mock/bank/imps-transfer"), {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ amount: Number(loan.principal), ifsc: beneficiary.ifsc, account: beneficiary.account }),
  });
  if (!resp.ok) {
    const body = await resp.json().catch(() => ({}));
    throw new BankTransferError(`Bank transfer failed (${resp.status} ${body.error || ""}) after the loan was marked DISBURSED`, {
      tags: { "bank.status": String(resp.status), "bank.error": body.error || "unknown", "loan.state_inconsistent": "true" },
      context: { loanId: loan.id, amount: Number(loan.principal), bankResponse: body, loanStatusInDb: "DISBURSED", moneyMoved: false, note: "No rollback or compensation step exists." },
    });
  }
  return resp.json();
}

export const notFound = (_req, _res, next) => next(new AppError("Not found", { status: 404, code: "NOT_FOUND" }));
