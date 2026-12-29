import { useEffect, useState, useCallback } from "react";
import { Link } from "react-router-dom";
import { api, inr0 } from "../api.js";
import { useCustomer } from "../customer.js";

const blank = { product: "Personal Loan", amount: 150000, tenureMonths: 24, employment: "Salaried", employer: "", income: 65000, purpose: "Home renovation", agree: false };

export default function Apply() {
  const { customer } = useCustomer();
  const [step, setStep] = useState(1);
  const [form, setForm] = useState(blank);
  const [session, setSession] = useState(null);
  const [done, setDone] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  // The form session starts when the page opens and lasts two minutes.
  const startSession = useCallback(() => api("/api/applications/session", { method: "POST" }).then((r) => setSession(r.token)).catch(() => {}), []);
  useEffect(() => { startSession(); }, [startSession]);

  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.type === "checkbox" ? e.target.checked : e.target.value }));

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      setDone(await api("/api/applications", { method: "POST", body: form, headers: { "x-form-session": session || "" } }));
    } catch (e) {
      if (e.code === "SESSION_EXPIRED") {
        // Meant to tell the customer and keep what they typed. Instead it
        // quietly starts a new session and puts them back at step 1 with an
        // empty form.
        setForm(blank);
        setStep(1);
        startSession();
      } else {
        setError("Your application could not be submitted. Please try again.");
      }
    } finally {
      setBusy(false);
    }
  };

  if (done) {
    return (
      <div className="card narrow stack">
        <h1>Application received</h1>
        <p>Your reference is <strong>#{done.applicationId}</strong>. We will call you within one working day.</p>
        <div className="row"><Link className="btn" to="/loans">View my loans</Link></div>
      </div>
    );
  }

  return (
    <div className="narrow">
      <div className="page-head"><h1>Apply for a loan</h1><p>Four short steps. Have your employer's name and monthly income to hand.</p></div>
      <ol className="steps">{["Loan", "Work and income", "Purpose", "Review"].map((s, i) => <li key={s} className={step === i + 1 ? "on" : step > i + 1 ? "past" : ""}>{s}</li>)}</ol>
      <div className="card stack">
        {step === 1 && (
          <div className="form-grid">
            <label className="field wide">Loan type<select value={form.product} onChange={set("product")}><option>Personal Loan</option><option>Two-Wheeler Loan</option><option>Gold Loan</option><option>Home Loan</option></select></label>
            <label className="field">Amount (₹)<input type="number" min="10000" step="5000" value={form.amount} onChange={set("amount")} /></label>
            <label className="field">Tenure (months)<input type="number" min="6" max="240" value={form.tenureMonths} onChange={set("tenureMonths")} /></label>
          </div>
        )}
        {step === 2 && (
          <div className="form-grid">
            <label className="field">Employment<select value={form.employment} onChange={set("employment")}><option>Salaried</option><option>Self-employed</option><option>Business owner</option></select></label>
            <label className="field">Monthly income (₹)<input type="number" value={form.income} onChange={set("income")} /></label>
            <label className="field wide">Employer or business name<input value={form.employer} onChange={set("employer")} placeholder="e.g. Deccan Textiles Pvt Ltd" /></label>
          </div>
        )}
        {step === 3 && (
          <>
            <label className="field">What is the loan for?<textarea rows="3" value={form.purpose} onChange={set("purpose")} /></label>
            <label className="choice"><input type="checkbox" checked={form.agree} onChange={set("agree")} /><span>I confirm these details are correct and agree to a credit bureau check.</span></label>
          </>
        )}
        {step === 4 && (
          <>
            <dl className="review">
              <dt>Applicant</dt><dd>{customer?.name}</dd>
              <dt>Loan</dt><dd>{form.product}, {inr0(form.amount)} over {form.tenureMonths} months</dd>
              <dt>Work</dt><dd>{form.employment}{form.employer ? `, ${form.employer}` : ""}</dd>
              <dt>Monthly income</dt><dd className="num">{inr0(form.income)}</dd>
              <dt>Purpose</dt><dd>{form.purpose}</dd>
            </dl>
            {error && <div className="notice bad">{error}</div>}
          </>
        )}
        <div className="row between">
          <button className="btn quiet" disabled={step === 1} onClick={() => setStep(step - 1)}>Back</button>
          {step < 4
            ? <button className="btn" onClick={() => setStep(step + 1)} disabled={step === 3 && !form.agree}>Continue</button>
            : <button className="btn accent" disabled={busy} onClick={submit}>{busy ? "Submitting…" : "Submit application"}</button>}
        </div>
      </div>
    </div>
  );
}
