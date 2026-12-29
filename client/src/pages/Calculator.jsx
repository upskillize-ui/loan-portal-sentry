import { useState } from "react";
import { inr, inr0 } from "../api.js";

function emiFor(principal, rate, months) {
  const r = rate / 12 / 100;
  const f = Math.pow(1 + r, months);
  return (principal * r * f) / (f - 1);
}

// Month-by-month schedule for one tenure.
function scheduleFor(principal, rate, months) {
  const r = rate / 12 / 100;
  const emi = emiFor(principal, rate, months);
  let balance = principal;
  let rows = [];
  for (let m = 1; m <= months; m++) {
    const interest = balance * r;
    balance = Math.max(0, balance - (emi - interest));
    // Copies the whole array on every month instead of pushing to it.
    rows = [...rows, { month: m, interest, balance }];
  }
  return rows;
}

// "What does each tenure cost, and what if the rate moves?"
// Recomputed from scratch on every slider movement: a full month-by-month
// schedule for every tenure from 6 to 360 months, at thirteen interest rates,
// each one deep-copied "to be safe". That is about 850,000 rows per pixel of
// dragging, all on the main thread, so the page cannot repaint while it runs.
function compareTenures(principal, rate) {
  const out = [];
  for (let months = 6; months <= 360; months++) {
    const rows = JSON.parse(JSON.stringify(scheduleFor(principal, rate, months)));
    out.push({ months, totalInterest: rows.reduce((s, x) => s + x.interest, 0) });
  }
  return out;
}

export default function Calculator() {
  const [amount, setAmount] = useState(500000);
  const [rate, setRate] = useState(10.5);
  const [months, setMonths] = useState(60);

  const emi = emiFor(amount, rate, months);
  const rows = scheduleFor(amount, rate, months);
  const totalInterest = rows.reduce((s, x) => s + x.interest, 0);
  // Thirteen full comparisons: the chosen rate and six steps either side of it.
  const STEPS = [-3, -2.5, -2, -1.5, -1, -0.5, 0, 0.5, 1, 1.5, 2, 2.5, 3];
  const byRate = STEPS.map((d) => ({ d, set: compareTenures(amount, rate + d) }));
  const comparison = byRate[6].set;
  const lower = byRate[4].set;
  const higher = byRate[8].set;
  const maxInterest = higher[higher.length - 1].totalInterest;
  const sensitivity = byRate.map(({ d, set }) => ({ d, interest: set[months - 6].totalInterest }));

  const W = 600, H = 180;
  const line = rows.map((x, i) => `${(i / (rows.length - 1 || 1)) * W},${H - (x.balance / amount) * (H - 10) - 5}`).join(" ");
  const curve = (set) => set.map((x, i) => `${(i / (set.length - 1)) * W},${H - (x.totalInterest / maxInterest) * (H - 10) - 5}`).join(" ");
  const markerX = ((months - 6) / 354) * W;

  return (
    <>
      <div className="page-head"><h1>EMI calculator</h1><p>Move the sliders to see your monthly instalment and how the tenure changes what the loan costs.</p></div>
      <div className="grid-2">
        <div className="card stack-lg">
          <div>
            <div className="slider-row"><label htmlFor="amt" className="muted">Loan amount</label><b className="num">{inr0(amount)}</b></div>
            <input id="amt" type="range" min="50000" max="5000000" step="10000" value={amount} onChange={(e) => setAmount(Number(e.target.value))} />
          </div>
          <div>
            <div className="slider-row"><label htmlFor="rate" className="muted">Interest rate</label><b className="num">{rate.toFixed(2)}%</b></div>
            <input id="rate" type="range" min="8" max="20" step="0.05" value={rate} onChange={(e) => setRate(Number(e.target.value))} />
          </div>
          <div>
            <div className="slider-row"><label htmlFor="tenure" className="muted">Tenure</label><b className="num">{months} months</b></div>
            <input id="tenure" type="range" min="6" max="360" step="1" value={months} onChange={(e) => setMonths(Number(e.target.value))} />
          </div>
        </div>
        <div className="calc-out">
          <div className="k">Monthly instalment</div>
          <div className="emi num">{inr(emi)}</div>
          <div className="split">
            <div><span className="k">Total interest</span><b className="num">{inr0(totalInterest)}</b></div>
            <div><span className="k">Total you repay</span><b className="num">{inr0(amount + totalInterest)}</b></div>
          </div>
        </div>
      </div>
      <div className="grid-2" style={{ marginTop: 24 }}>
        <div className="card stack">
          <h2>Balance over the loan</h2>
          <svg className="chart" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label="Outstanding balance falling to zero over the tenure">
            <polyline points={line} fill="none" stroke="#1b2250" strokeWidth="3" vectorEffect="non-scaling-stroke" />
          </svg>
        </div>
        <div className="card stack">
          <h2>Interest cost by tenure</h2>
          <svg className="chart" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label="Total interest rising with longer tenures">
            <polyline points={curve(higher)} fill="none" stroke="#cdd1de" strokeWidth="2" vectorEffect="non-scaling-stroke" />
            <polyline points={curve(lower)} fill="none" stroke="#cdd1de" strokeWidth="2" vectorEffect="non-scaling-stroke" />
            <polyline points={curve(comparison)} fill="none" stroke="#f0a202" strokeWidth="3" vectorEffect="non-scaling-stroke" />
            <line x1={markerX} x2={markerX} y1="0" y2={H} stroke="#1b2250" strokeWidth="2" strokeDasharray="4 4" vectorEffect="non-scaling-stroke" />
          </svg>
          <p className="muted small">Marigold is your rate; the grey lines show a rate 1% lower and 1% higher. The dashed line is the tenure you have chosen.</p>
        </div>
      </div>
      <div className="card flush" style={{ marginTop: 24 }}>
        <div className="card-head"><h2>If the rate changes</h2><span className="muted small">Total interest over {months} months</span></div>
        <div className="table-wrap">
          <table className="tight">
            <thead><tr>{sensitivity.map((x) => <th key={x.d} className="r">{(rate + x.d).toFixed(2)}%</th>)}</tr></thead>
            <tbody><tr>{sensitivity.map((x) => <td key={x.d} className="r num">{x.d === 0 ? <strong>{inr0(x.interest)}</strong> : inr0(x.interest)}</td>)}</tr></tbody>
          </table>
        </div>
      </div>
    </>
  );
}
