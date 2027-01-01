// Render Free blocks SMTP ports. Use a separately configured HTTPS
// transactional sender; never redirect password-reset codes to an operator.
export async function sendResendEmail({from,to,subject,html,text},{apiKey,allowRecipient,fetchImpl=fetch,timeoutMs=10000}={}) {
  if (typeof apiKey!=="string" || !apiKey.trim() || typeof from!=="string" || !from.trim()) throw Error("HTTPS email sender not configured");
  if (typeof to!=="string" || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to) || to.length>254) throw Error("Invalid recipient");
  if (allowRecipient && to.toLowerCase() !== allowRecipient.trim().toLowerCase()) throw Error("Staging recipient not permitted");
  if (typeof subject!=="string"||!subject.trim()||subject.length>250||/[\r\n]/.test(subject)) throw Error("Invalid email subject");
  if (typeof html!=="string"||!html) throw Error("Email body required");
  const signal=AbortSignal.timeout(timeoutMs);
  const res=await fetchImpl("https://api.resend.com/emails",{
    method:"POST",headers:{"Authorization":"Bearer "+apiKey,"Content-Type":"application/json"},
    body:JSON.stringify({from,to:[to],subject,html,...(text?{text}:{})}),signal,redirect:"error"
  });
  if(!res.ok)throw Error("HTTPS email delivery rejected ("+res.status+")");
  const result=await res.json();
  if(typeof result.id!=="string"||!result.id)throw Error("Email service did not accept send");
  return {messageId:result.id};
}
