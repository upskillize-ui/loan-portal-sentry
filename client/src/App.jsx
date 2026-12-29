import { useEffect, useState } from "react";
import { Routes, Route, NavLink, Link, Outlet } from "react-router-dom";
import * as Sentry from "@sentry/react";
import { api } from "./api.js";
import { CustomerContext } from "./customer.js";
import { Logo } from "./Logo.jsx";
import Home from "./pages/Home.jsx";
import Loans from "./pages/Loans.jsx";
import LoanDetail from "./pages/LoanDetail.jsx";
import PaymentStatus from "./pages/PaymentStatus.jsx";
import Apply from "./pages/Apply.jsx";
import Documents from "./pages/Documents.jsx";
import Offers from "./pages/Offers.jsx";
import Calculator from "./pages/Calculator.jsx";
import Eligibility from "./pages/Eligibility.jsx";
import Profile from "./pages/Profile.jsx";
import { BackOffice, Overview, LoanBook, Customers, Disbursements, BulkApproval, Rates, DayEnd, Settings } from "./pages/BackOffice.jsx";

// Route names in Sentry become "/loans/:id" instead of raw URLs.
const SentryRoutes = Sentry.withSentryReactRouterV7Routing(Routes);

// Shown when a page fails to render. The customer can say what they were
// doing; their note is attached to the exact error in Sentry.
function CrashScreen({ eventId, resetError }) {
  const [note, setNote] = useState("");
  const [sent, setSent] = useState(false);
  return (
    <div className="card crash stack">
      <h1>This page could not be shown</h1>
      <p className="muted">Something went wrong while loading it. Our team has been told. Your loans and payments are not affected.</p>
      {!sent ? (
        <>
          <label className="field">What were you trying to do? <span className="hint">(optional)</span>
            <textarea rows="3" value={note} onChange={(e) => setNote(e.target.value)} placeholder="I opened the schedule for my old loan…" />
          </label>
          <div className="row">
            <button className="btn" disabled={!note.trim()} onClick={() => { Sentry.captureFeedback({ message: note, associatedEventId: eventId }); setSent(true); }}>Send to support</button>
            <Link className="btn quiet" to="/" onClick={resetError}>Back to home</Link>
          </div>
        </>
      ) : (
        <>
          <div className="notice">Sent. Thank you, this helps us fix it faster.</div>
          <Link className="btn quiet" to="/" onClick={resetError}>Back to home</Link>
        </>
      )}
      <p className="demo-note">Reference {eventId ? eventId.slice(0, 8) : "unavailable"}</p>
    </div>
  );
}

function CustomerSite() {
  const [customer, setCustomer] = useState(null);
  useEffect(() => {
    api("/api/me").then((c) => {
      setCustomer(c);
      Sentry.setUser({ id: String(c.id), username: c.name, email: c.email });
    }).catch(() => {});
  }, []);
  const initials = customer ? customer.name.split(" ").map((w) => w[0]).join("") : "";
  return (
    <CustomerContext.Provider value={{ customer, setCustomer }}>
      <header className="site-head">
        <div className="in">
          <Link to="/" className="brand"><Logo />Sahyadri Finance</Link>
          <nav className="nav" aria-label="Main">
            <NavLink to="/" end>Home</NavLink>
            <NavLink to="/loans">My loans</NavLink>
            <NavLink to="/apply">Apply</NavLink>
            <NavLink to="/documents">Documents</NavLink>
            <NavLink to="/offers">Offers</NavLink>
            <NavLink to="/calculator">EMI calculator</NavLink>
            <NavLink to="/eligibility">Eligibility</NavLink>
          </nav>
          <div className="head-right">
            <Link to="/backoffice" className="staff-link">Back office</Link>
            <Link to="/profile" className="avatar" title="Your profile" aria-label="Your profile">{initials}</Link>
          </div>
        </div>
      </header>
      <main className="page">
        <Sentry.ErrorBoundary fallback={(props) => <CrashScreen {...props} />}>
          <Outlet />
        </Sentry.ErrorBoundary>
      </main>
      <footer className="site-foot">
        <div className="in">
          <span>© Sahyadri Finance. A fictional lender built for training; all names and figures are sample data.</span>
          <span>Help line 1800 000 0000 (sample)</span>
        </div>
      </footer>
    </CustomerContext.Provider>
  );
}

export default function App() {
  return (
    <SentryRoutes>
      <Route element={<CustomerSite />}>
        <Route path="/" element={<Home />} />
        <Route path="/loans" element={<Loans />} />
        <Route path="/loans/:id" element={<LoanDetail />} />
        <Route path="/payments/:ref" element={<PaymentStatus />} />
        <Route path="/apply" element={<Apply />} />
        <Route path="/documents" element={<Documents />} />
        <Route path="/offers" element={<Offers />} />
        <Route path="/calculator" element={<Calculator />} />
        <Route path="/eligibility" element={<Eligibility />} />
        <Route path="/profile" element={<Profile />} />
        <Route path="*" element={<div className="card"><h1>Page not found</h1><p className="muted">That address does not exist. <Link to="/">Go to home</Link>.</p></div>} />
      </Route>
      <Route path="/backoffice" element={<BackOffice />}>
        <Route index element={<Overview />} />
        <Route path="loans" element={<LoanBook />} />
        <Route path="customers" element={<Customers />} />
        <Route path="disbursements" element={<Disbursements />} />
        <Route path="bulk-approval" element={<BulkApproval />} />
        <Route path="rates" element={<Rates />} />
        <Route path="day-end" element={<DayEnd />} />
        <Route path="settings" element={<Settings />} />
      </Route>
    </SentryRoutes>
  );
}
