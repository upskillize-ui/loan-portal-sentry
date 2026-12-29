import { useState } from "react";
import { api, inr0 } from "../api.js";

export default function Eligibility() {
  const [pan, setPan] = useState("ABCPV1234L");
  const [income, setIncome] = useState(65000);
  const [result, setResult] = useState(null);
  const [failed, setFailed] = useState(null);

  // The check takes about 12 seconds, and nothing on the page says so: no
  // spinner, and the button stays active. People click it again.
  const check = async (e) => {
    e.preventDefault();
    try {
      setResult(await api("/api/eligibility", { method: "POST", body: { pan, income: Number(income) } }));
      setFailed(null);
    } catch (err) {
      setFailed(err.status === 400 ? err.userMessage : "We could not complete the check. Please try again later.");
    }
  };

  return (
    <div className="narrow">
      <div className="page-head"><h1>Check your eligibility</h1><p>We ask the credit bureau for your score and tell you how much you can borrow. It does not affect your score.</p></div>
      <form className="card stack" onSubmit={check}>
        <div className="form-grid">
          <label className="field">PAN <span className="hint">(sample value)</span><input value={pan} onChange={(e) => setPan(e.target.value.toUpperCase())} /></label>
          <label className="field">Monthly income (₹)<input type="number" value={income} onChange={(e) => setIncome(e.target.value)} /></label>
        </div>
        <div><button className="btn">Check eligibility</button></div>
      </form>
      {result && (
        <div className="card stack" style={{ marginTop: 24 }}>
          <h2>{result.eligible ? "You are eligible" : "Not eligible right now"}</h2>
          <div className="kv" style={{ gridTemplateColumns: "1fr 1fr" }}>
            <div><div className="k">Credit score</div><div className="v num">{result.score}</div></div>
            <div><div className="k">You can borrow up to</div><div className="v num">{inr0(result.maxAmount)}</div></div>
          </div>
        </div>
      )}
      {failed && <div className="notice bad" style={{ marginTop: 24 }}>{failed}</div>}
    </div>
  );
}
