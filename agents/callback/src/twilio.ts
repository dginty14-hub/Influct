const encoder = new TextEncoder();

/** https://www.twilio.com/docs/usage/webhooks/webhooks-security */
export async function validSignature(url: string, params: URLSearchParams, signature: string | null, token: string): Promise<boolean> {
  if (!signature || !token) return false;
  let given: Uint8Array;
  try { given = Uint8Array.from(atob(signature), (c) => c.charCodeAt(0)); } catch { return false; }
  const data = url + [...new Set(params.keys())].sort()
    .map((k) => [...new Set(params.getAll(k))].sort().map((v) => k + v).join("")).join("");
  const key = await crypto.subtle.importKey("raw", encoder.encode(token), { name: "HMAC", hash: "SHA-1" }, false, ["verify"]);
  return crypto.subtle.verify("HMAC", key, given, encoder.encode(data));
}

export class TwilioError extends Error {
  code: number;
  constructor(code: number, message: string) {
    super(message);
    this.code = code;
  }
}

export async function postText(
  env: Env, from: { twilioNumber: string; messagingServiceSid?: string }, to: string, body: string,
): Promise<string> {
  const form = new URLSearchParams({ To: to, Body: body });
  if (from.messagingServiceSid) form.set("MessagingServiceSid", from.messagingServiceSid);
  form.set("From", from.twilioNumber);
  const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${env.TWILIO_ACCOUNT_SID}/Messages.json`, {
    method: "POST",
    headers: { Authorization: "Basic " + btoa(`${env.TWILIO_ACCOUNT_SID}:${env.TWILIO_AUTH_TOKEN}`) },
    body: form,
    signal: AbortSignal.timeout(10_000),
  });
  const data = await res.json<{ sid?: string; code?: number; message?: string }>().catch(() => null);
  if (!res.ok || !data?.sid) throw new TwilioError(data?.code ?? res.status, data?.message ?? `HTTP ${res.status}`);
  return data.sid;
}

const escape = (s: string) => s.replace(/[<>&"']/g, (c) => `&#${c.charCodeAt(0)};`);
const xml = (inner: string) =>
  new Response(`<?xml version="1.0" encoding="UTF-8"?><Response>${inner}</Response>`, { headers: { "Content-Type": "text/xml" } });

export const twiml = {
  empty: () => xml(""),
  // answerOnBridge makes a caller who hangs up early show as "no-answer".
  ring: (forwardTo: string, seconds: number) =>
    xml(`<Dial answerOnBridge="true" timeout="${seconds}" action="/twilio/dial-result"><Number url="/twilio/screen">${escape(forwardTo)}</Number></Dial>`),
  // Asking for a key press stops the owner's voicemail from "answering".
  screen: () =>
    xml(`<Gather numDigits="1" timeout="6" action="/twilio/accept"><Say>Business call. Press any key to answer.</Say></Gather><Hangup/>`),
  say: (text: string) => xml(`<Say>${escape(text)}</Say><Hangup/>`),
};
