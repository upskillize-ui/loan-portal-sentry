import { useEffect, useState, useCallback } from "react";
import { useParams, useNavigate, Link } from "react-router-dom";
import { api, inr, inr0, day } from "../api.js";
import { useCustomer } from "../customer.js";

function PayDialog({ loan, onClose, onPaid }) {
  const { customer } = useCustomer();
  const navigate = useNavigate();
  const [method, setMethod] = useState("bank");
  const [error, setError] = useState(null);
  const emi = loan.nextEmi;

  // Nothing stops this from running twice: the button stays active while the
  // first request is in flight, so a double-click sends two payments.
  const pay = async () => {
    setError(null);
    try {
      if (method === "upi") {
        const r = await api(`/api/loans/${loan.id}/pay-upi`, { method: "POST", body: { installmentNo: emi.installment_no } });
        navigate(`/payments/${r.ref}`);
        return;
      }
      const r = await api(`/api/loans/${loan.id}/pay`, { method: "POST", body: { installmentNo: emi.installment_no } });
      onPaid(`EMI of ${inr(r.paid)} paid. Reference ${r.gatewayRef}.`);
    } catch (e) {
      if (e.code === "ALREADY_PAID") return onPaid("This instalment is already paid.");
      setError("We could not confirm your payment. Check your loan before trying again.");
    }
  };

  return (
    <div className="scrim" role="dialog" aria-modal="true" aria-labelledby="pay-title">
      <div className="modal stack">
        <div>
          <h2 id="pay-title">Pay instalment {emi.installment_no}</h2>
          <p className="muted">{loan.product}, due {day(emi.due_date)}</p>
        </div>
        <div className="big-status num">{inr(emi.amount)}</div>
        <label className={"choice" + (method === "bank" ? " on" : "")}>
          <input type="radio" name="method" checked={method === "bank"} onChange={() => setMethod("bank")} />
          <span><strong>Linked bank account</strong><br /><span className="muted small">Account ending 4821{customer ? `, balance ${inr0(customer.accountBalance)}` : ""}</span></span>
        </label>
        <label className={"choice" + (method === "upi" ? " on" : "")}>
          <input type="radio" name="method" checked={method === "upi"} onChange={() => setMethod("upi")} />
          <span><strong>UPI</strong><br /><span className="muted small">asha.verma@demobank, approved automatically</span></span>
        </label>
        {error && <div className="notice bad">{error}</div>}
        <div className="row between">
          <button className="btn quiet" onClick={onClose}>Cancel</button>
          <button className="btn" onClick={pay}>Pay {inr(emi.amount)}</button>
        </div>
        <p className="demo-note">Demo payment. No real money is charged.</p>
      </div>
    </div>
  );
}

export default function LoanDetail() {
  const { id } = useParams();
  const { setCustomer } = useCustomer();
  const [loan, setLoan] = useState(null);
  const [missing, setMissing] = useState(false);
  const [paying, setPaying] = useState(false);
  const [notice, setNotice] = useState(null);

  const load = useCallback(() => api(`/api/loans/${id}`).then(setLoan).catch(() => setMissing(true)), [id]);
  useEffect(() => { load(); }, [load]);

  if (missing) return <div className="card"><h1>Loan not found</h1><p className="muted"><Link to="/loans">Back to my loans</Link></p></div>;
  if (!loan) return <p className="muted">Loading the schedule…</p>;

  const paidCount = loan.schedule.filter((r) => r.status === "PAID").length;
  return (
    <div className="stack-lg">
      <div className="page-head" style={{ marginBottom: 0 }}>
        <p className="small"><Link to="/loans">My loans</Link> / Loan #{loan.id}</p>
        <h1 style={{ marginTop: 6 }}>{loan.product}</h1>
      </div>
      {notice && <div className="notice">{notice}</div>}
      <section className="card">
        <div className="kv">
          <div><div className="k">Loan amount</div><div className="v num">{inr0(loan.principal)}</div></div>
          <div><div className="k">Monthly EMI</div><div className="v num">{inr(loan.emi)}</div></div>
          <div><div className="k">Instalments paid</div><div className="v num">{paidCount} of {loan.tenureMonths}</div></div>
          {/* Every loan is assumed to have a next instalment. */}
          <div><div className="k">Next instalment due</div><div className="v">{day(loan.nextEmi.due_date)}</div></div>
        </div>
        <div className="row" style={{ marginTop: 22 }}>
          <button className="btn accent" onClick={() => { setNotice(null); setPaying(true); }}>Pay instalment {loan.nextEmi.installment_no}</button>
          <span className="muted small">{loan.rate}% a year · {loan.purpose}</span>
        </div>
      </section>
      <section className="card flush">
        <div className="card-head"><h2>Repayment schedule</h2></div>
        <div className="table-wrap">
          <table>
            <thead><tr><th>No.</th><th>Due date</th><th className="r">EMI</th><th className="r">Interest</th><th className="r">Principal</th><th className="r">Balance after</th><th>Status</th></tr></thead>
            <tbody>
              {loan.schedule.map((r) => (
                <tr key={r.installmentNo}>
                  <td className="num">{r.installmentNo}</td><td>{r.dueDate ? day(r.dueDate) : "—"}</td>
                  <td className="r num">{inr(r.emi)}</td><td className="r num">{inr(r.interest)}</td><td className="r num">{inr(r.principal)}</td><td className="r num">{inr(r.balance)}</td>
                  <td>{r.status === "PAID" ? <span className="tag ok">Paid</span> : <span className="tag">Due</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      {paying && (
        <PayDialog loan={loan} onClose={() => setPaying(false)} onPaid={(text) => { setPaying(false); setNotice(text); load(); api("/api/me").then((c) => setCustomer(c)).catch(() => {}); }} />
      )}
    </div>
  );
}
