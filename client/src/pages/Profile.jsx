import { useEffect, useState } from "react";
import { api } from "../api.js";
import { useCustomer } from "../customer.js";

export default function Profile() {
  const { customer, setCustomer } = useCustomer();
  const [form, setForm] = useState(null);
  const [notice, setNotice] = useState(null);
  useEffect(() => { if (customer && !form) setForm({ phone: customer.phone, address: customer.address, city: customer.city, pincode: String(customer.pincode) }); }, [customer, form]);
  if (!form) return <p className="muted">Loading your profile…</p>;
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));

  const save = async (e) => {
    e.preventDefault();
    setNotice(null);
    try {
      await api("/api/profile", { method: "PUT", body: form });
      setNotice({ text: "Your details have been saved." });
      api("/api/me").then(setCustomer).catch(() => {});
    } catch (err) {
      setNotice({ bad: true, text: err.status === 400 ? err.userMessage : "Your details could not be saved. Please try again." });
    }
  };

  return (
    <div className="narrow">
      <div className="page-head"><h1>Your profile</h1><p>Keep your address and phone number current so statements and reminders reach you.</p></div>
      <form className="card stack" onSubmit={save}>
        <div className="form-grid">
          <label className="field">Full name<input value={customer.name} readOnly /></label>
          <label className="field">Email<input value={customer.email} readOnly /></label>
          <label className="field">PAN<input className="sentry-mask" value={customer.panMasked} readOnly /></label>
          <label className="field">Aadhaar<input className="sentry-mask" value={customer.aadhaarMasked} readOnly /></label>
          <label className="field">Mobile number<input value={form.phone} onChange={set("phone")} /></label>
          <label className="field">City<input value={form.city} onChange={set("city")} /></label>
          <label className="field wide">Address<input value={form.address} onChange={set("address")} /></label>
          <label className="field">PIN code<input value={form.pincode} onChange={set("pincode")} inputMode="numeric" /></label>
        </div>
        {notice && <div className={"notice" + (notice.bad ? " bad" : "")}>{notice.text}</div>}
        <div><button className="btn">Save changes</button></div>
      </form>
    </div>
  );
}
