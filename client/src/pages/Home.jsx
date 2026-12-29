import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api, inr, inr0, day } from "../api.js";
import { useCustomer } from "../customer.js";

export default function Home() {
  const { customer } = useCustomer();
  const [loans, setLoans] = useState(null);
  const [txns, setTxns] = useState([]);
  useEffect(() => {
    api("/api/loans").then(setLoans).catch(() => setLoans([]));
    api("/api/transactions").then(setTxns).catch(() => {});
  }, []);

  const running = (loans || []).filter((l) => l.nextEmi);
  const next = running.slice().sort((a, b) => new Date(a.nextEmi.due_date) - new Date(b.nextEmi.due_date))[0];
  const outstanding = (loans || []).filter((l) => l.status === "ACTIVE").reduce((s, l) => s + Number(l.principal) - Number(l.total_paid), 0);

  return (
    <div className="stack-lg">
      <section className="passbook">
        <div className="due">
          <h1>{customer ? `Good to see you, ${customer.name.split(" ")[0]}` : "Welcome"}</h1>
          {loans === null ? <p className="when">Loading your account…</p> : next ? (
            <>
              <div className="amount num">{inr(next.nextEmi.amount)}</div>
              <p className="when">Next EMI, {next.product}. Due <b>{day(next.nextEmi.due_date)}</b>.</p>
              <Link className="btn accent" to={`/loans/${next.id}`}>Pay this EMI</Link>
            </>
          ) : (
            <>
              <div className="amount">All paid up</div>
              <p className="when">You have no instalments due.</p>
              <Link className="btn accent" to="/offers">See loan offers</Link>
            </>
          )}
        </div>
        <div className="ledger">
          <h2>Recent payments</h2>
          <ul>
            {txns.length === 0 && <li><span className="muted">No payments yet</span></li>}
            {txns.map((t) => (
              <li key={t.id}><span className="muted num">{day(t.created_at).replace(/ \d{4}$/, "")}</span><span>{t.product} EMI</span><span className="amt num">{inr(t.amount)}</span></li>
            ))}
          </ul>
        </div>
      </section>

      <section className="card">
        <div className="kv">
          <div><div className="k">Running loans</div><div className="v num">{running.length}</div></div>
          <div><div className="k">Outstanding principal</div><div className="v num">{inr0(Math.max(0, outstanding))}</div></div>
          <div><div className="k">Linked bank account</div><div className="v num">{customer ? inr0(customer.accountBalance) : "—"}</div></div>
          <div><div className="k">Customer since</div><div className="v">2024</div></div>
        </div>
      </section>

      <section className="stack">
        <h2>What would you like to do?</h2>
        <div className="grid-3 tiles">
          <Link to="/loans"><strong>View my loans</strong><span className="muted">Schedules, payments and statements</span></Link>
          <Link to="/apply"><strong>Apply for a new loan</strong><span className="muted">Four short steps, decided in a day</span></Link>
          <Link to="/documents"><strong>Upload a document</strong><span className="muted">Bank statements and salary slips</span></Link>
          <Link to="/offers"><strong>See today's rates</strong><span className="muted">Lock a rate for seven days</span></Link>
          <Link to="/calculator"><strong>Work out an EMI</strong><span className="muted">Try amounts, rates and tenures</span></Link>
          <Link to="/eligibility"><strong>Check eligibility</strong><span className="muted">See how much you can borrow</span></Link>
        </div>
      </section>
    </div>
  );
}
