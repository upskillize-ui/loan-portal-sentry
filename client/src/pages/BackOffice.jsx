import { useEffect, useState, useCallback } from "react";
import { NavLink, Link, Outlet } from "react-router-dom";
import * as Sentry from "@sentry/react";
import { api, inr0, inr, day } from "../api.js";
import { Logo } from "../Logo.jsx";

const bo = (path, opts) => api(`/api/backoffice${path}`, opts);
const Head = ({ title, children }) => (<div className="page-head"><h1>{title}</h1>{children && <p>{children}</p>}</div>);

function Crash({ resetError }) {
  return (<div className="card stack"><h1>This screen could not be shown</h1><p className="muted">The error has been reported.</p><div><button className="btn quiet" onClick={resetError}>Try again</button></div></div>);
}

export function BackOffice() {
  useEffect(() => { Sentry.setUser({ id: "staff-ops-1", username: "Operations desk" }); }, []);
  const item = ({ isActive }) => "item" + (isActive ? " active" : "");
  return (
    <div className="bo">
      <aside className="bo-side">
        <Link to="/backoffice" className="brand"><Logo />Sahyadri Finance</Link>
        <div className="sub">Back office</div>
        <NavLink className={item} to="/backoffice" end>Overview</NavLink>
        <NavLink className={item} to="/backoffice/loans">Loan book</NavLink>
        <NavLink className={item} to="/backoffice/customers">Customers</NavLink>
        <NavLink className={item} to="/backoffice/disbursements">Disbursements</NavLink>
        <NavLink className={item} to="/backoffice/bulk-approval">Bulk approval</NavLink>
        <NavLink className={item} to="/backoffice/rates">Interest rates</NavLink>
        <NavLink className={item} to="/backoffice/day-end">Day-end</NavLink>
        <NavLink className={item} to="/backoffice/settings">Settings</NavLink>
        <div className="foot"><Link to="/">Open the customer site</Link></div>
      </aside>
      <div className="bo-main">
        <Sentry.ErrorBoundary fallback={(p) => <Crash {...p} />}><Outlet /></Sentry.ErrorBoundary>
      </div>
    </div>
  );
}

export function Overview() {
  const [d, setD] = useState(null);
  useEffect(() => { bo("/overview").then(setD).catch(() => {}); }, []);
  return (
    <>
      <Head title="Overview">Branch position as of today.</Head>
      {!d ? <p className="muted">Loading…</p> : (
        <div className="grid-4">
          <div className="stat"><div className="k">Running loans</div><div className="v num">{d.active_loans}</div></div>
          <div className="stat"><div className="k">Loan book</div><div className="v num">{inr0(d.book_value)}</div></div>
          <div className="stat"><div className="k">Awaiting disbursal</div><div className="v num">{d.awaiting_disbursal}</div></div>
          <div className="stat"><div className="k">Personal loan base rate</div><div className="v num">{d.baseRate}%</div></div>
        </div>
      )}
    </>
  );
}

export function LoanBook() {
  const [loans, setLoans] = useState(null);
  const [ms, setMs] = useState(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const t = performance.now();
    bo("/loans").then((l) => { setLoans(l); setMs(Math.round(performance.now() - t)); }).catch(() => setFailed(true));
  }, []);
  return (
    <>
      <Head title="Loan book">The 250 most recent loans on the branch's books.</Head>
      {failed && <div className="notice bad">The loan book could not be loaded.</div>}
      {!loans && !failed && <p className="muted"><span className="spinner" /> Loading the loan book…</p>}
      {loans && (
        <div className="card flush">
          <div className="card-head"><h2>{loans.length} loans</h2><span className="muted small">Loaded in {ms} ms</span></div>
          <div className="table-wrap">
            <table>
              <thead><tr><th>Loan</th><th>Customer</th><th className="r">Amount</th><th>Next EMI</th><th>Status</th></tr></thead>
              <tbody>
                {loans.map((l) => (
                  <tr key={l.id}>
                    <td><strong>#{l.id}</strong><span className="sub">{l.product}</span></td>
                    <td>{l.customer?.name}<span className="sub">{l.customer?.city}</span></td>
                    <td className="r num">{inr0(l.principal)}</td>
                    <td className="num">{l.nextEmi ? <>{inr(l.nextEmi.amount)}<span className="sub">{day(l.nextEmi.due_date)}</span></> : "—"}</td>
                    <td><span className={"tag " + (l.status === "ACTIVE" ? "ok" : "wait")}>{l.status === "ACTIVE" ? "Running" : l.status === "DISBURSED" ? "Disbursed" : "Approved"}</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </>
  );
}

export function Customers() {
  const [q, setQ] = useState("");
  const [rows, setRows] = useState(null);
  const [failed, setFailed] = useState(false);
  const search = async (e) => {
    e?.preventDefault();
    setFailed(false);
    try { setRows(await bo(`/customers?q=${encodeURIComponent(q)}`)); }
    catch { setRows(null); setFailed(true); }
  };
  useEffect(() => { search(); /* first page of customers */ }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <>
      <Head title="Customers">Search the branch's customers by name.</Head>
      <form className="searchbar" onSubmit={search}>
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Customer name" aria-label="Customer name" />
        <button className="btn">Search</button>
      </form>
      {failed && <div className="notice bad" style={{ marginTop: 16 }}>The search failed. Please try a different name.</div>}
      {rows && (
        <div className="card flush" style={{ marginTop: 20 }}>
          <table>
            <thead><tr><th>Customer</th><th>City</th><th>Mobile</th><th>Segment</th></tr></thead>
            <tbody>
              {rows.length === 0 && <tr><td colSpan="4" className="muted">No customers match that name.</td></tr>}
              {rows.map((c) => <tr key={c.id}><td><strong>{c.name}</strong><span className="sub">Customer #{c.id}</span></td><td>{c.city}</td><td className="num">{c.phone}</td><td>{c.segment}</td></tr>)}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

export function Disbursements() {
  const [rows, setRows] = useState(null);
  const [notice, setNotice] = useState(null);
  const [busy, setBusy] = useState(null);
  const load = useCallback(() => bo("/disbursements").then(setRows).catch(() => {}), []);
  useEffect(() => { load(); }, [load]);
  const disburse = async (l) => {
    setBusy(l.id); setNotice(null);
    try {
      const r = await bo(`/disbursements/${l.id}`, { method: "POST" });
      setNotice({ text: `${inr0(l.principal)} sent to ${l.customer}. UTR ${r.utr}.` });
    } catch {
      setNotice({ bad: true, text: `The transfer for loan #${l.id} did not go through. Check with the bank before retrying.` });
    }
    setBusy(null); load();
  };
  return (
    <>
      <Head title="Disbursements">Approved loans waiting for their funds to be released to the customer's bank account.</Head>
      {notice && <div className={"notice" + (notice.bad ? " bad" : "")} style={{ marginBottom: 16 }}>{notice.text}</div>}
      <div className="card flush">
        <table>
          <thead><tr><th>Loan</th><th>Customer</th><th className="r">Amount</th><th>Status</th><th></th></tr></thead>
          <tbody>
            {rows?.map((l) => (
              <tr key={l.id}>
                <td><strong>#{l.id}</strong><span className="sub">{l.product}</span></td><td>{l.customer}<span className="sub">{l.city}</span></td>
                <td className="r num">{inr0(l.principal)}</td>
                <td>{l.status === "DISBURSED" ? <span className="tag ok">Disbursed</span> : <span className="tag wait">Awaiting disbursal</span>}</td>
                <td className="r">{l.status === "APPROVED" && <button className="btn sm" disabled={busy === l.id} onClick={() => disburse(l)}>{busy === l.id ? "Sending…" : "Disburse"}</button>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

const JOB = { PENDING: ["Queued", "wait"], RETRYING: ["Failing, will retry", "bad"], DONE: ["Disbursed", "ok"], CANCELLED: ["Removed", ""], PARKED: ["Stopped after repeated failures", "bad"] };

export function BulkApproval() {
  const [jobs, setJobs] = useState([]);
  const [notice, setNotice] = useState(null);
  const load = useCallback(() => bo("/jobs", { quiet: true }).then(setJobs).catch(() => {}), []);
  useEffect(() => { load(); const t = setInterval(load, 2000); return () => clearInterval(t); }, [load]);

  const upload = async (file) => {
    setNotice(null);
    try {
      const r = await bo("/bulk-approval", { method: "POST", body: await file.text(), raw: true, headers: { "content-type": "text/csv" } });
      setNotice({ text: `${r.queued.length} loans approved and queued for disbursal.` });
    } catch (e) {
      setNotice({ bad: true, text: e.status === 400 ? e.userMessage : "The file could not be processed." });
    }
    load();
  };
  const cancel = async (id) => { await bo(`/jobs/${id}/cancel`, { method: "POST" }).catch(() => {}); load(); };

  return (
    <>
      <Head title="Bulk approval">Approve a batch of sanctioned loans from a spreadsheet. Each row is queued and disbursed in order.</Head>
      <div className="card stack">
        <p>1. <a href="/api/backoffice/bulk-approval/sample.csv">Download this week's batch (CSV)</a></p>
        <div className="row"><span>2.</span><label className="btn">Upload the approved batch<input type="file" accept=".csv,text/csv" hidden onChange={(e) => { if (e.target.files[0]) upload(e.target.files[0]); e.target.value = ""; }} /></label></div>
        {notice && <div className={"notice" + (notice.bad ? " bad" : "")}>{notice.text}</div>}
      </div>
      <div className="card flush" style={{ marginTop: 24 }}>
        <div className="card-head"><h2>Disbursal queue</h2><span className="muted small">Updates every 2 seconds</span></div>
        <table>
          <thead><tr><th>Job</th><th>Loan</th><th>Customer</th><th>Attempts</th><th>Status</th><th></th></tr></thead>
          <tbody>
            {jobs.length === 0 && <tr><td colSpan="6" className="muted">The queue is empty.</td></tr>}
            {jobs.slice().reverse().map((j) => (
              <tr key={j.id}>
                <td className="num">#{j.id}</td><td className="num">#{j.payload.loanId}</td><td>{j.payload.customer}</td><td className="num">{j.attempts}</td>
                <td><span className={"tag " + JOB[j.status][1]}>{JOB[j.status][0]}</span>{j.last_error && j.status !== "DONE" && <span className="sub">{j.last_error}</span>}</td>
                <td className="r">{["RETRYING", "PARKED"].includes(j.status) && <button className="btn quiet sm" onClick={() => cancel(j.id)}>Remove from queue</button>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

export function Rates() {
  const [rate, setRate] = useState("");
  const [saved, setSaved] = useState(null);
  const [notice, setNotice] = useState(null);
  useEffect(() => { bo("/rates").then((r) => { setRate(String(r.baseRate)); setSaved(r.baseRate); }).catch(() => {}); }, []);
  const save = async (e) => {
    e.preventDefault();
    try {
      const r = await bo("/rates", { method: "PUT", body: { baseRate: Number(rate) } });
      setSaved(r.baseRate); setNotice({ text: `Base rate is now ${r.baseRate}%. New offers use it immediately.` });
    } catch (err) { setNotice({ bad: true, text: err.status === 400 ? err.userMessage : "The rate could not be saved." }); }
  };
  return (
    <div className="narrow">
      <Head title="Interest rates">The personal loan base rate shown to customers on the Offers page.</Head>
      <form className="card stack" onSubmit={save}>
        <p className="muted">Current base rate: <strong className="num">{saved ?? "…"}%</strong></p>
        <label className="field" style={{ maxWidth: 220 }}>New base rate (% a year)<input type="number" step="0.05" min="5" max="30" value={rate} onChange={(e) => setRate(e.target.value)} /></label>
        {notice && <div className={"notice" + (notice.bad ? " bad" : "")}>{notice.text}</div>}
        <div><button className="btn">Save rate</button></div>
      </form>
    </div>
  );
}

const STEP = { done: ["Done", "ok"], failed: ["Failed", "bad"], "not run": ["Not run", ""] };

export function DayEnd() {
  const [info, setInfo] = useState(null);
  const [result, setResult] = useState(null);
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => bo("/day-end").then(setInfo).catch(() => {}), []);
  useEffect(() => { load(); }, [load]);
  const run = async () => {
    setBusy(true); setResult(null);
    try { setResult(await bo("/day-end/run", { method: "POST" })); } catch { setResult({ status: "failed", steps: [], error: "The day-end process could not be started." }); }
    setBusy(false); load();
  };
  const steps = result?.steps?.length ? result.steps : (info?.steps || []).map((name) => ({ name, status: null }));
  return (
    <>
      <Head title="Day-end">Run once business closes. All four steps must finish before the branch opens tomorrow.</Head>
      <div className="card flush">
        <div className="card-head"><h2>Today's run</h2><button className="btn" disabled={busy} onClick={run}>{busy ? "Running…" : "Run day-end"}</button></div>
        <ol className="steplist">
          {steps.map((s, i) => (
            <li key={s.name}><span>{i + 1}. {s.name}{s.records != null && <span className="muted small"> · {s.records} records</span>}</span>{s.status && <span className={"tag " + STEP[s.status][1]}>{STEP[s.status][0]}</span>}</li>
          ))}
        </ol>
      </div>
      {result && <div className={"notice" + (result.status === "failed" ? " bad" : "")} style={{ marginTop: 16 }}>{result.status === "failed" ? "Day-end did not finish. The steps marked \"Not run\" still have to be completed." : "Day-end finished. All four steps are done."}</div>}
      {info?.runs?.length > 0 && (
        <div className="card flush" style={{ marginTop: 24 }}>
          <div className="card-head"><h2>Previous runs</h2></div>
          <table><thead><tr><th>Started</th><th>Result</th><th>Steps finished</th></tr></thead>
            <tbody>{info.runs.map((r) => <tr key={r.id}><td>{new Date(r.started_at).toLocaleString("en-IN")}</td><td><span className={"tag " + (r.status === "COMPLETED" ? "ok" : "bad")}>{r.status === "COMPLETED" ? "Completed" : "Failed"}</span></td><td className="num">{r.steps.filter((s) => s.status === "done").length} of {r.steps.length || 4}</td></tr>)}</tbody>
          </table>
        </div>
      )}
    </>
  );
}

export function Settings() {
  const [notice, setNotice] = useState(null);
  const [busy, setBusy] = useState(false);
  const restore = async () => {
    if (!window.confirm("Restore all sample data? Payments, uploads and queue entries made during this session will be cleared.")) return;
    setBusy(true);
    try { await bo("/restore", { method: "POST" }); setNotice({ text: "Sample data restored." }); }
    catch (e) { setNotice({ bad: true, text: e.userMessage }); }
    setBusy(false);
  };
  return (
    <div className="narrow">
      <Head title="Settings" />
      <div className="card stack">
        <h2>Sample data</h2>
        <p className="muted">Puts every loan, payment, document and rate back to its starting state, so a walkthrough can be repeated.</p>
        {notice && <div className={"notice" + (notice.bad ? " bad" : "")}>{notice.text}</div>}
        <div><button className="btn quiet" disabled={busy} onClick={restore}>{busy ? "Restoring…" : "Restore sample data"}</button></div>
      </div>
    </div>
  );
}
