import { useEffect, useState } from "react";
import api from "../services/api";
export default function AccountDeletionQueue() {
  const [rows, setRows] = useState([]), [page, setPage] = useState(1), [more, setMore] = useState(false), [error, setError] = useState(""), [busy, setBusy] = useState(false);
  async function load(p) {
    setBusy(true); setError("");
    try { const { data } = await api.get("/platform-security/account-deletion", { params: { page: p } }); setRows(data.requests); setMore(data.hasMore); setPage(data.page); }
    catch { setError("Could not load requests."); }
    finally { setBusy(false); }
  }
  useEffect(() => { void load(1); }, []);
  async function review(id) {
    setBusy(true); setError("");
    try { await api.post("/platform-security/account-deletion/" + id + "/review"); await load(page); }
    catch { setError("Review could not be recorded. Refresh the list."); setBusy(false); }
  }
  async function complete(id) {
    if (!window.confirm("Confirm you checked core deletion, external providers, sessions/caches, logs, audit retention, backups and user notification. This marks the request complete; it does not perform deletion.")) return;
    setBusy(true);setError("");
    try{await api.post("/platform-security/account-deletion/"+id+"/complete",{confirmExternalReview:true});await load(page);}
    catch{setError("Completion denied; confirm all account-linked data is gone and the external review is finished.");setBusy(false);}
  }
  return <section className="bg-slate-900 border border-slate-700 rounded-xl p-5 text-slate-100 space-y-4">
    <h2 className="text-xl font-bold">Consumer account deletion requests</h2>
    <p>Identity-verified requests only. Start review, then follow the documented deletion and retention procedure. Review does not delete data or close a request.</p>
    <button disabled={busy} onClick={() => void load(page)} className="bg-slate-700 px-4 py-2 rounded">Refresh</button>
    {error && <p role="alert">{error}</p>}
    {!rows.length && !busy && <p>No deletion requests found.</p>}
    <ul className="space-y-3">{rows.map(r => <li key={r._id} className="border border-slate-700 p-3 rounded-lg break-all">
      <p>Reference: {r.reference}</p><p>User ID: {r.userId}</p><p>Tenant: {r.companyId || "Unassigned"}</p>
      <p>Requested: {new Date(r.createdAt).toLocaleString()} · {r.status}</p>
      {r.status === "in_review" && <button disabled={busy} className="bg-emerald-700 px-3 py-2 rounded" onClick={() => void complete(r._id)}>Confirm verified fulfillment</button>}
      {r.status === "pending" && <button disabled={busy} className="bg-indigo-700 px-3 py-2 rounded" onClick={() => void review(r._id)}>Start review</button>}
    </li>)}</ul>
    <div className="flex gap-3"><button disabled={page === 1 || busy} onClick={() => void load(page - 1)}>Previous</button><span>Page {page}</span><button disabled={!more || busy} onClick={() => void load(page + 1)}>Next</button></div>
  </section>;
}
