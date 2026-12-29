import { useEffect, useState, useCallback, useRef } from "react";
import * as Sentry from "@sentry/react";
import { api, day } from "../api.js";

class DocumentIntegrityError extends Error {
  constructor(message) { super(message); this.name = "DocumentIntegrityError"; }
}
const mb = (n) => (Number(n) / 1048576).toFixed(1) + " MB";

export default function Documents() {
  const [docs, setDocs] = useState([]);
  const [message, setMessage] = useState(null);
  const [busy, setBusy] = useState(false);
  const reported = useRef(new Set());

  const load = useCallback(async () => {
    const list = await api("/api/documents").catch(() => []);
    setDocs(list);
    // A document the customer was told is uploaded, but which is not fully
    // stored, is reported once.
    for (const d of list) {
      if (d.status === "PARTIAL" && !reported.current.has(d.id)) {
        reported.current.add(d.id);
        Sentry.withScope((scope) => {
          scope.setTags({ "document.status": d.status });
          scope.setContext("document", { id: d.id, filename: d.filename, sizeBytes: Number(d.size_bytes), storedBytes: Number(d.stored_bytes) });
          Sentry.captureException(new DocumentIntegrityError("Customer was shown 'Upload complete' but the document is incomplete"));
        });
      }
    }
  }, []);
  useEffect(() => { load(); }, [load]);

  const upload = async (blob, filename, sampleBytes) => {
    setBusy(true);
    setMessage(null);
    const sample = sampleBytes ? `&sample_bytes=${sampleBytes}` : "";
    // The response status is never checked: a timeout from the server still
    // ends in a green "Upload complete" message.
    await fetch(`/api/documents?filename=${encodeURIComponent(filename)}${sample}`, { method: "POST", headers: { "content-type": "application/octet-stream" }, body: blob }).catch(() => {});
    setMessage(`Upload complete: ${filename}`);
    setBusy(false);
    load();
  };

  return (
    <>
      <div className="page-head"><h1>Documents</h1><p>We need your last 12 months of bank statements and your three latest salary slips. PDF, up to 20 MB each.</p></div>
      <div className="card stack">
        <div className="row">
          <label className="btn">Choose a file<input type="file" hidden disabled={busy} onChange={(e) => e.target.files[0] && upload(e.target.files[0], e.target.files[0].name)} /></label>
          {busy && <span className="muted"><span className="spinner" /> Uploading…</span>}
        </div>
        <p className="muted small">
          No file to hand? Use a sample: <button className="linkish" disabled={busy} onClick={() => upload(new Blob([new Uint8Array(1024)]), "salary-slip-november.pdf", Math.round(1.2 * 1048576))}>salary slip (1 MB)</button> or <button className="linkish" disabled={busy} onClick={() => upload(new Blob([new Uint8Array(1024)]), "bank-statement-12-months.pdf", 6 * 1048576)}>12-month bank statement (6 MB)</button>.
        </p>
        {message && <div className="notice">{message}</div>}
      </div>
      <div className="card flush" style={{ marginTop: 24 }}>
        <div className="card-head"><h2>Uploaded documents</h2></div>
        <table>
          <thead><tr><th>File</th><th>Size</th><th>Uploaded</th><th>Status</th></tr></thead>
          <tbody>
            {docs.length === 0 && <tr><td colSpan="4" className="muted">Nothing uploaded yet.</td></tr>}
            {docs.map((d) => (
              <tr key={d.id}>
                <td>{d.filename}</td><td className="num">{mb(d.size_bytes)}</td><td>{day(d.created_at)}</td>
                <td>{d.status === "STORED" ? <span className="tag ok">Received</span> : <span className="tag bad">Incomplete, upload again</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
