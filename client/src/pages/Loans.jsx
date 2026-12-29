import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api, inr, inr0, day } from "../api.js";

const TAG = { ACTIVE: "ok", CLOSED: "", APPLIED: "wait", APPROVED: "wait", SANCTIONED: "wait", DISBURSED: "ok" };
const LABEL = { ACTIVE: "Running", CLOSED: "Fully repaid", APPLIED: "Application received", APPROVED: "Approved", SANCTIONED: "Sanctioned", DISBURSED: "Disbursed" };

export default function Loans() {
  const [loans, setLoans] = useState(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => { api("/api/loans").then(setLoans).catch(() => { setLoans([]); setFailed(true); }); }, []);
  return (
    <>
      <div className="page-head"><h1>My loans</h1><p>Open a loan to see its repayment schedule or pay an instalment.</p></div>
      {failed && <div className="notice bad">Your loans could not be loaded. Refresh the page to try again.</div>}
      <div className="card flush">
        {loans === null && <p className="muted" style={{ padding: 24 }}>Loading your loans…</p>}
        {loans?.map((l) => (
          <div className="loan" key={l.id}>
            <div>
              <h3>{l.product}</h3>
              <span className="muted small">Loan #{l.id} · {l.rate}% for {l.tenure_months} months</span>
              <div className="bar" title={`${l.paid_count} of ${l.tenure_months} instalments paid`}><i style={{ width: `${(l.paid_count / l.tenure_months) * 100}%` }} /></div>
            </div>
            <div><div className="k">Loan amount</div><div className="v num">{inr0(l.principal)}</div></div>
            <div>
              <div className="k">{l.nextEmi ? "Next EMI" : "Status"}</div>
              <div className="v num">{l.nextEmi ? inr(l.nextEmi.amount) : <span className={"tag " + TAG[l.status]}>{LABEL[l.status] || l.status}</span>}</div>
              {l.nextEmi && <span className="muted small">due {day(l.nextEmi.due_date)}</span>}
            </div>
            <Link className="btn quiet sm" to={`/loans/${l.id}`}>View schedule</Link>
          </div>
        ))}
      </div>
    </>
  );
}
