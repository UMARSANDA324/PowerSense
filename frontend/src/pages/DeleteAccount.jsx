import { useState } from "react";
import { Link } from "react-router-dom";

const copy = {
  en: {
    title: "Request deletion of your Nikola account", intro: "Use this secure website form even if you have removed the app. We verify ownership using your existing consumer account credentials. Your password is not included in the deletion request.",
    data: "Deletion covers your account and associated personal data, including profile, device tokens, notifications and identified issue reports. Information required for security, legal obligations or legitimate dispute resolution may be retained only where necessary. Backups and service providers are handled as part of the review; we will not call a request complete until fulfillment has been checked.",
    note: "Submitting this form requests deletion, not immediate deletion. The platform owner reviews your verified request. You can return here and use the same account details to check its status while it is pending.",
    email: "Account email", password: "Current password", confirm: "I understand and request deletion of my Nikola account and associated personal data.", submit: "Request account deletion / check status", reset: "Forgot password?", received: "Verified request received. Save your reference.", pending: "Pending review", in_review: "Under review", completed: "Deletion completed", lookup:"Check status using receipt", error: "Could not verify or submit your request. Check your details and try again. If needed, reset your password.", back: "Back to Nikola",
  },
  ha: {
    title: "Nemi a goge asusun Nikola", intro: "Yi amfani da wannan shafi ko da ka cire app ɗin. Za mu tabbatar da mallakar asusun ta bayanan shiga na asusun mabukaci. Ba za a adana kalmar sirrinka a cikin buƙatar gogewa ba.",
    data: "Gogewa ta shafi asusu da bayanan sirri masu alaƙa: profile, device tokens, sanarwa da rahotannin matsala da aka danganta da kai. Ana iya riƙe bayanan da doka, tsaro ko warware rikici ke buƙata kawai. Za a duba backups da masu samar da sabis kafin a tabbatar an kammala gogewar.",
    note: "Wannan buƙata ce, ba gogewa nan take ba. Mai kula da dandali zai duba ta. Kana iya dawowa nan ka yi amfani da bayanan shiga don duba matsayin buƙatar yayin da ake nazarinta.",
    email: "Imel na asusu", password: "Kalmar sirri ta yanzu", confirm: "Na fahimta kuma ina neman a goge asusun Nikola da bayanan sirri masu alaƙa da ni.", submit: "Nemi gogewa / duba matsayin buƙata", reset: "Ka manta kalmar sirri?", received: "An karɓi buƙatarka. Ka adana lambar buƙata.", pending: "Ana jiran dubawa", in_review: "Ana dubawa", completed: "An kammala gogewa", lookup:"Duba matsayin buƙata da lambar buƙata", error: "Ba a iya tabbatarwa ko karɓar buƙatarka ba. Duba bayanan shiga ko sake saita kalmar sirri.", back: "Koma Nikola",
  },
};

export default function DeleteAccount() {
  const [lang, setLang] = useState(() => new URLSearchParams(window.location.search).get("lang") === "ha" ? "ha" : "en");
  const c = copy[lang];
  const [email, setEmail] = useState(""), [password, setPassword] = useState(""), [confirm, setConfirm] = useState(false);
  const [lookup, setLookup] = useState("");
  const [busy, setBusy] = useState(false), [error, setError] = useState(false), [receipt, setReceipt] = useState(null);
  async function submit(event) {
    event.preventDefault();
    if (busy || !confirm) return;
    setBusy(true); setError(false); setReceipt(null);
    try {
      const origin = (import.meta.env.VITE_API_URL || (import.meta.env.DEV ? "http://localhost:5002" : "")).trim().replace(/\/+$/, "");
      const res = await fetch(origin + "/api/auth/account-deletion/request", { method: "POST", credentials: "omit", cache: "no-store", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email, password, confirm: true }) });
      const result = await res.json();
      if (res.status !== 202 || !result.success || typeof result.reference !== "string" || !["pending", "in_review"].includes(result.status)) throw new Error("Request failed");
      setReceipt(result); setEmail(""); setConfirm(false);
    } catch { setError(true); }
    finally { setPassword(""); setBusy(false); }
  }
  async function track(event) {
    event.preventDefault(); if (busy) return;
    setBusy(true);setReceipt(null);setError(false);
    try {
      const origin=(import.meta.env.VITE_API_URL || (import.meta.env.DEV ? "http://localhost:5002" : "")).trim().replace(/\/+$/, "");
      const res=await fetch(origin+"/api/auth/account-deletion/status",{method:"POST",cache:"no-store",credentials:"omit",headers:{"Content-Type":"application/json"},body:JSON.stringify({reference:lookup.trim()})});
      const result=await res.json(); if(!res.ok||!result.success||!["pending","in_review","completed"].includes(result.status))throw Error("Unavailable");
      setReceipt(result);
    }catch{setError(true);}finally{setBusy(false);}
  }
  return <main lang={lang} className="max-w-xl mx-auto p-5 sm:p-8 space-y-5">
    <div className="flex justify-between"><Link className="text-blue-700 underline" to="/">{c.back}</Link><button className="border rounded px-3 py-1" onClick={() => setLang(lang === "en" ? "ha" : "en")}>{lang === "en" ? "Hausa" : "English"}</button></div>
    <h1 className="text-3xl font-bold">{c.title}</h1><p>{c.intro}</p><p>{c.data}</p><p>{c.note}</p>
    <form onSubmit={submit} className="space-y-4 border border-slate-300 rounded-xl p-4">
      <label className="block">{c.email}<input required maxLength={254} type="email" autoComplete="username" value={email} onChange={e => setEmail(e.target.value)} className="block border rounded-lg w-full p-2"/></label>
      <label className="block">{c.password}<input required maxLength={72} type="password" autoComplete="current-password" value={password} onChange={e => setPassword(e.target.value)} className="block border rounded-lg w-full p-2"/></label>
      <label className="flex gap-2 items-start"><input required type="checkbox" checked={confirm} onChange={e => setConfirm(e.target.checked)}/><span>{c.confirm}</span></label>
      <button disabled={busy || !confirm} className="rounded-lg bg-blue-700 text-white py-3 px-4 disabled:opacity-50">{busy ? "…" : c.submit}</button>
      <Link className="block text-blue-700 underline" to="/forgot-password">{c.reset}</Link>
    </form>
    <form onSubmit={track} className="space-y-2"><label className="block">{c.lookup}<input required maxLength={36} value={lookup} onChange={e=>setLookup(e.target.value)} className="block border rounded-lg w-full p-2"/></label><button disabled={busy} className="border px-4 py-2 rounded-lg">{c.lookup}</button></form>
    {error && <p role="alert" className="text-red-700">{c.error}</p>}
    {receipt && <section role="status" className="bg-green-50 border border-green-300 p-4 rounded-lg"><b>{c.received}</b><p className="break-all">{receipt.reference}</p><p>{c[receipt.status]}</p></section>}
  </main>;
}
