import { useEffect, useState } from "react";
import { api } from "../api.js";

export default function Offers() {
  const [data, setData] = useState(null);
  const [lock, setLock] = useState(null);
  useEffect(() => { api("/api/offers").then(setData).catch(() => setData({ offers: [], personalRate: null })); }, []);

  const lockRate = async () => {
    try {
      const r = await api("/api/offers/lock", { method: "POST", body: { offeredRate: data.personalRate } });
      setLock({ text: `Rate locked at ${r.lockedRate}% until this time next week.` });
    } catch {
      setLock({ bad: true, text: "This rate could not be locked. Please try again in a few minutes." });
    }
  };

  if (!data) return <p className="muted">Loading today's rates…</p>;
  return (
    <div className="stack-lg">
      <div className="page-head" style={{ marginBottom: 0 }}><h1>Today's rates</h1><p>Rates are reviewed by our credit desk and can change during the day. Lock one to keep it for seven days.</p></div>
      {data.personalRate != null && (
        <section className="card row between">
          <div>
            <div className="muted small">Your personal loan rate today</div>
            <div className="big-status num">{data.personalRate}% a year</div>
          </div>
          <div className="stack" style={{ textAlign: "right" }}>
            <button className="btn accent" onClick={lockRate}>Lock this rate for 7 days</button>
          </div>
          {lock && <div className={"notice" + (lock.bad ? " bad" : "")} style={{ flexBasis: "100%" }}>{lock.text}</div>}
        </section>
      )}
      <section className="card flush">
        <table>
          <thead><tr><th>Loan</th><th>What you get</th><th className="r">Rate from</th></tr></thead>
          <tbody>{data.offers.map((o) => <tr key={o.id}><td><strong>{o.title}</strong></td><td className="muted">{o.detail}</td><td className="r num"><strong>{o.rate}%</strong></td></tr>)}</tbody>
        </table>
      </section>
    </div>
  );
}
