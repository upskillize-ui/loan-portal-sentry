import pg from "pg";
import * as Sentry from "@sentry/node";
import { DbPoolTimeoutError } from "./errors.js";
import { monthlyEmi } from "./lib/emi.js";

const url = process.env.DATABASE_URL || "postgres://postgres:postgres@127.0.0.1:5433/loanportal";

function sslConfig() {
  const mode = process.env.PGSSL; // "off" | "strict" | "relaxed"
  if (mode === "off") return false;
  if (mode === "strict") return true;
  if (mode === "relaxed") return { rejectUnauthorized: false };
  // Managed databases reached over the public internet need TLS.
  return /\.render\.com|neon\.tech|supabase\.co|sslmode=require/.test(url) ? { rejectUnauthorized: false } : false;
}

// A small pool, sized for a small instance.
export const pool = new pg.Pool({
  connectionString: url,
  ssl: sslConfig(),
  max: 5,
  connectionTimeoutMillis: 4000,
  idleTimeoutMillis: 30000,
});
pool.on("error", (err) => console.error("[pg] idle client error", err.message));

function poolStats() {
  return { total: pool.totalCount, idle: pool.idleCount, waiting: pool.waitingCount, max: 5 };
}

function wrapPoolError(err) {
  if (/timeout exceeded when trying to connect/i.test(err.message)) {
    return new DbPoolTimeoutError("Database connection pool exhausted: no free connection after 4s", {
      status: 503,
      tags: { "db.pool.exhausted": "true" },
      context: { pool: poolStats() },
      cause: err,
    });
  }
  return err;
}

export async function query(text, params) {
  try {
    return await pool.query(text, params);
  } catch (err) {
    throw wrapPoolError(err);
  }
}

export async function getClient() {
  try {
    return await pool.connect();
  } catch (err) {
    throw wrapPoolError(err);
  }
}

// Bump this when the tables change. On a mismatch the demo database is
// rebuilt from scratch (it only ever holds sample data).
const SCHEMA_VERSION = 4;

const SCHEMA = `
create table if not exists settings (key text primary key, value jsonb not null);
create table if not exists customers (
  id serial primary key, name text not null, email text not null, phone text,
  segment text not null default 'retail', city text, address text, pincode integer,
  pan text, aadhaar text, created_at timestamptz not null default now());
create table if not exists accounts (customer_id int primary key references customers(id), balance numeric(14,2) not null);
create table if not exists form_sessions (token text primary key, expires_at timestamptz not null);
create table if not exists loans (
  id serial primary key, customer_id int not null references customers(id), product text not null,
  principal numeric(14,2) not null, rate numeric(5,2) not null, tenure_months int not null,
  status text not null, purpose text, created_at timestamptz not null default now());
create index if not exists loans_customer_idx on loans(customer_id);
create table if not exists emi_schedule (
  id serial primary key, loan_id int not null references loans(id) on delete cascade, installment_no int not null,
  due_date date not null, amount numeric(14,2) not null, status text not null default 'DUE');
create index if not exists emi_loan_idx on emi_schedule(loan_id);
create table if not exists payments (
  id serial primary key, loan_id int not null references loans(id) on delete cascade, installment_no int not null,
  amount numeric(14,2) not null, method text not null default 'BANK', status text not null, gateway_ref text,
  created_at timestamptz not null default now());
create index if not exists payments_loan_idx on payments(loan_id);
create table if not exists payment_intents (
  ref text primary key, loan_id int not null, installment_no int not null, amount numeric(14,2) not null,
  status text not null, authorized_at timestamptz, settled_at timestamptz,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now());
create table if not exists webhook_events (id serial primary key, event_id text not null, ref text not null, type text not null, outcome text not null, received_at timestamptz not null default now());
create table if not exists documents (
  id serial primary key, customer_id int not null references customers(id), filename text not null,
  size_bytes bigint not null, stored_bytes bigint not null default 0, status text not null, created_at timestamptz not null default now());
create table if not exists jobs (
  id serial primary key, queue text not null, payload jsonb not null, status text not null default 'PENDING',
  attempts int not null default 0, last_error text, trace_headers jsonb, created_at timestamptz not null default now(), updated_at timestamptz not null default now());
create table if not exists eligibility_checks (id serial primary key, pan_last4 text, score int, eligible boolean, created_at timestamptz not null default now());
create table if not exists job_runs (id serial primary key, job text not null, status text not null, steps jsonb not null default '[]', detail text, started_at timestamptz not null default now());
`;

const FIRST = ["Aarav", "Diya", "Kabir", "Ananya", "Vivaan", "Ishita", "Arjun", "Saanvi", "Reyansh", "Myra", "Aditya", "Kiara", "Vihaan", "Anika", "Krishna", "Riya", "Sai", "Navya", "Dhruv", "Tara"];
const LAST = ["Sharma", "Patil", "Reddy", "Nair", "Gupta", "Deshmukh", "Rao", "Joshi", "Menon", "Singh", "Kulkarni", "Shetty", "Pillai", "Chavan", "Bose", "Mehta"];
const CITIES = ["Latur", "Pune", "Bengaluru", "Hyderabad", "Nagpur", "Kochi", "Mysuru", "Nashik"];

// The website always acts as this customer. There is no login.
export const CURRENT_CUSTOMER_ID = 1;

async function insertSchedule(client, loanId, principal, rate, months, paidUpTo, startOffsetMonths) {
  const emi = Math.round(monthlyEmi(principal, rate, months) * 100) / 100;
  await client.query(
    `insert into emi_schedule (loan_id, installment_no, due_date, amount, status)
     select $1, g, (date_trunc('month', now()) + ((g + $5) || ' months')::interval)::date + 4, $2,
            case when g <= $3 then 'PAID' else 'DUE' end
     from generate_series(1, $4) g`,
    [loanId, emi, paidUpTo, months, startOffsetMonths],
  );
  await client.query(
    `insert into payments (loan_id, installment_no, amount, status, gateway_ref, created_at)
     select loan_id, installment_no, amount, 'SUCCESS', 'seed-' || id, due_date from emi_schedule where loan_id = $1 and status = 'PAID'`,
    [loanId],
  );
}

// All data is synthetic. Names, phone numbers, PAN and Aadhaar values are
// generated samples, not real identities.
export async function seed() {
  const client = await pool.connect();
  try {
    await client.query("begin");
    await client.query(
      "truncate job_runs, eligibility_checks, jobs, documents, webhook_events, payment_intents, payments, emi_schedule, loans, form_sessions, accounts, customers restart identity cascade",
    );

    await client.query(
      `insert into customers (name, email, phone, segment, city, address, pincode, pan, aadhaar)
       select ($1::text[])[1 + (g * 7) % $3] || ' ' || ($2::text[])[1 + (g * 11) % $4],
              'customer' || g || '@example.com',
              '+91 9' || lpad(((g * 7919) % 1000000000)::text, 9, '0'),
              case when g % 9 = 0 then 'msme' when g % 5 = 0 then 'agri' else 'retail' end,
              ($5::text[])[1 + g % $6],
              (10 + g % 80) || ', ' || (array['MG Road','Station Road','Gandhi Chowk','Market Yard','Lake View Colony'])[1 + g % 5],
              411001 + (g * 13) % 900,
              'ABCP' || chr(65 + g % 26) || lpad(((g * 37) % 10000)::text, 4, '0') || chr(65 + (g * 3) % 26),
              lpad(((g * 104729) % 10000)::text, 4, '0') || ' ' || lpad(((g * 7907) % 10000)::text, 4, '0') || ' ' || lpad(((g * 6007) % 10000)::text, 4, '0')
       from generate_series(1, 800) g`,
      [FIRST, LAST, FIRST.length, LAST.length, CITIES, CITIES.length],
    );
    await client.query(
      "update customers set name = 'Asha Verma', email = 'asha.verma@example.com', city = 'Bengaluru', address = '14, 2nd Cross, Indiranagar', pincode = 560038, pan = 'ABCPV1234L', aadhaar = '2345 6789 0123' where id = 1",
    );
    await client.query("update customers set name = 'Meera Iyer', city = 'Bengaluru' where id = 3");
    await client.query("update customers set name = 'Maria D''Souza', city = 'Kochi' where id = 7");
    await client.query("insert into accounts (customer_id, balance) select id, 250000 from customers");

    // Asha Verma: two running loans and one fully repaid loan.
    let r = await client.query(
      `insert into loans (customer_id, product, principal, rate, tenure_months, status, purpose, created_at) values
       (1, 'Personal Loan', 200000, 12.5, 24, 'ACTIVE', 'Home renovation', now() - interval '4 months'),
       (1, 'Two-Wheeler Loan', 85000, 11.0, 18, 'ACTIVE', 'Scooter purchase', now() - interval '2 months'),
       (1, 'Consumer Durable Loan', 48000, 13.0, 6, 'CLOSED', 'Refrigerator', now() - interval '9 months')
       returning id, principal, rate, tenure_months, status`,
    );
    const paidSoFar = { "Personal Loan": 3, "Two-Wheeler Loan": 1, "Consumer Durable Loan": 6 };
    const products = ["Personal Loan", "Two-Wheeler Loan", "Consumer Durable Loan"];
    for (const [idx, l] of r.rows.entries()) {
      const paid = paidSoFar[products[idx]];
      // The next unpaid instalment falls due early next month.
      await insertSchedule(client, l.id, Number(l.principal), Number(l.rate), l.tenure_months, paid, l.status === "CLOSED" ? -8 : -paid);
    }

    // Meera Iyer: a sanctioned home loan waiting to be disbursed.
    r = await client.query(
      "insert into loans (customer_id, product, principal, rate, tenure_months, status, purpose) values (3, 'Home Loan', 1800000, 9.25, 120, 'APPROVED', 'Flat purchase') returning id",
    );
    await insertSchedule(client, r.rows[0].id, 1800000, 9.25, 120, 0, 0);
    // A small sanctioned loan that disburses without trouble.
    r = await client.query(
      "insert into loans (customer_id, product, principal, rate, tenure_months, status, purpose) values (4, 'Two-Wheeler Loan', 92000, 11.0, 18, 'APPROVED', 'Motorcycle purchase') returning id",
    );
    await insertSchedule(client, r.rows[0].id, 92000, 11.0, 18, 0, 0);

    // Five applications awaiting a bulk approval decision.
    await client.query(
      `insert into loans (customer_id, product, principal, rate, tenure_months, status, purpose)
       select 20 + g, 'Personal Loan', 60000 + g * 15000, 12.5, 12, 'SANCTIONED', 'Education' from generate_series(1, 5) g`,
    );

    // Everyone else has one small running loan.
    await client.query(
      `insert into loans (customer_id, product, principal, rate, tenure_months, status, purpose, created_at)
       select id, (array['Personal Loan','Gold Loan','Two-Wheeler Loan','MSME Working Capital'])[1 + id % 4],
              40000 + (id * 911) % 160000, 10 + (id % 6) * 0.5, 6, 'ACTIVE', 'General', now() - ((id % 40) || ' days')::interval
       from customers where id > 30`,
    );
    await client.query(
      `insert into emi_schedule (loan_id, installment_no, due_date, amount, status)
       select l.id, g, (current_date + ((g - 2) * 30 + 2))::date, round(l.principal * 1.035 / 6, 2), case when g = 1 then 'PAID' else 'DUE' end
       from loans l cross join generate_series(1, 6) g where l.customer_id > 30`,
    );
    await client.query(
      `insert into payments (loan_id, installment_no, amount, status, gateway_ref)
       select e.loan_id, e.installment_no, e.amount, 'SUCCESS', 'seed-' || e.id
       from emi_schedule e join loans l on l.id = e.loan_id where l.customer_id > 30 and e.status = 'PAID'`,
    );
    await client.query("commit");
  } catch (err) {
    await client.query("rollback");
    throw err;
  } finally {
    client.release();
  }
  await saveSetting("base_rate", 10.5);
  await query("analyze");
}

export async function saveSetting(key, value) {
  await query("insert into settings (key, value) values ($1, $2::jsonb) on conflict (key) do update set value = excluded.value", [key, JSON.stringify(value)]);
}

export async function getSetting(key, fallback) {
  const r = await query("select value from settings where key = $1", [key]);
  return r.rows.length ? r.rows[0].value : fallback;
}

export async function initDb() {
  await Sentry.suppressTracing(async () => {
    const existing = await pool.query("select to_regclass('public.settings') as t");
    let current = null;
    if (existing.rows[0].t) {
      current = (await pool.query("select value from settings where key = 'schema_version'")).rows[0]?.value ?? null;
    }
    if (current !== SCHEMA_VERSION) {
      console.log("[db] preparing a fresh demo database...");
      await pool.query("drop schema public cascade; create schema public;");
      await pool.query(SCHEMA);
      await saveSetting("schema_version", SCHEMA_VERSION);
      await seed();
    }
  });
}
