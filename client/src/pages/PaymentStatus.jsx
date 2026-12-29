import { useEffect, useRef, useState } from "react";
import { useParams, Link } from "react-router-dom";
import { api, inr } from "../api.js";

const WORDS = { PROCESSING: "Waiting for UPI approval", PENDING: "Pending", AUTHORIZED: "Authorised, awaiting confirmation", PAID: "Paid" };
const TONE = { PROCESSING: "wait", PENDING: "wait", AUTHORIZED: "wait", PAID: "ok" };

function Receipt({ payRef }) {
  const [receipt, setReceipt] = useState(null);
  const [tries, setTries] = useState(0);
  useEffect(() => {
    let live = true;
    let attempts = 0;
    // Asks for the receipt and, if that fails, asks again two seconds later.
    // There is no limit and no back-off: the page will keep asking for as
    // long as it stays open.
    const attempt = async () => {
      attempts += 1;
      if (live) setTries(attempts);
      try {
        const r = await api(`/api/payments/${payRef}/receipt`);
        if (live) setReceipt(r);
      } catch {
        // Safety valve for the demo: stop after 5 minutes.
        if (live && attempts < 150) setTimeout(attempt, 2000);
      }
    };
    attempt();
    return () => { live = false; };
  }, [payRef]);

  if (!receipt) return <div className="notice wait"><span className="spinner" /> Preparing your receipt… {tries > 3 && <span className="small">(still working, attempt {tries})</span>}</div>;
  return (
    <dl className="review">
      <dt>Receipt number</dt><dd>{receipt.receiptNo}</dd>
      <dt>Paid by</dt><dd>{receipt.paidBy}</dd>
      <dt>Amount</dt><dd className="num">{inr(receipt.amount)}</dd>
      <dt>Settled on</dt><dd>{receipt.settledOn}</dd>
    </dl>
  );
}

export default function PaymentStatus() {
  const { ref } = useParams();
  const [status, setStatus] = useState("PROCESSING");
  const [amount, setAmount] = useState(null);
  const [trail, setTrail] = useState(["PROCESSING"]);
  const [showReceipt, setShowReceipt] = useState(false);
  const last = useRef("PROCESSING");

  useEffect(() => {
    let polls = 0;
    const t = setInterval(async () => {
      polls += 1;
      if (polls > 40) return clearInterval(t);
      try {
        const p = await api(`/api/payments/${ref}`, { quiet: true });
        if (p.amount != null) setAmount(p.amount);
        if (p.status !== last.current) {
          last.current = p.status;
          setStatus(p.status);
          setTrail((x) => [...x, p.status]);
        }
      } catch { /* the next poll tries again */ }
    }, 700);
    return () => clearInterval(t);
  }, [ref]);

  const wasPaid = trail.includes("PAID");
  return (
    <div className="stack-lg narrow">
      <div className="page-head" style={{ marginBottom: 0 }}><p className="small"><Link to="/loans">My loans</Link> / UPI payment</p><h1 style={{ marginTop: 6 }}>Payment status</h1></div>
      <section className="card stack">
        <div className="row between">
          <div>
            <div className="muted small">Reference {ref}</div>
            <div className="big-status">{WORDS[status]}</div>
          </div>
          {amount != null && <div className="big-status num">{inr(amount)}</div>}
        </div>
        <div>
          <div className="muted small" style={{ marginBottom: 8 }}>What we have been told so far</div>
          <div className="trail">
            {trail.map((s, i) => (<span key={i} className="row" style={{ gap: 8 }}>{i > 0 && <span className="sep">→</span>}<span className={"tag " + TONE[s]}>{WORDS[s]}</span></span>))}
          </div>
        </div>
        {wasPaid && status !== "PAID" && <div className="notice wait">Your bank has confirmed this payment, but our records show it as "{WORDS[status]}". You do not need to pay again.</div>}
        <p className="demo-note">Demo payment. No real money is charged.</p>
      </section>
      {wasPaid && (
        <section className="card stack">
          <div className="row between"><h2>Receipt</h2>{!showReceipt && <button className="btn quiet sm" onClick={() => setShowReceipt(true)}>View receipt</button>}</div>
          {showReceipt ? <Receipt payRef={ref} /> : <p className="muted">Download proof of this payment for your records.</p>}
        </section>
      )}
    </div>
  );
}
