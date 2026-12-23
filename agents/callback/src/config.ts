export interface FollowUp {
  /** Minutes after the previous message. */
  afterMinutes: number;
  channel: "sms" | "email";
  subject?: string;
  text: string;
}

export interface Business {
  id: string;
  name: string;
  /** false: only testPhones and testEmails can receive customer messages. */
  live: boolean;
  testPhones: string[];
  testEmails: string[];
  twilioNumber: string;
  messagingServiceSid?: string;
  /** The phone that rings when a customer calls. */
  forwardTo: string;
  ringSeconds: number;
  owner: { phone?: string; email?: string };
  /** Must be on a domain set up in Cloudflare Email Sending. */
  emailFrom?: string;
  postalAddress?: string;
  timezone: string;
  /** Follow-ups only go out between these local hours. */
  hours: { start: number; end: number };
  bookingUrl?: string;
  missedCallText: string;
  followUps: FollowUp[];
  /** The only things the agent may state as fact. */
  facts: string[];
  /** Plain-English rules for tone and behavior. */
  rules: string[];
  maxTextsPerDay: number;
}

const PHONE = /^\+[1-9]\d{7,14}$/;
export const EMAIL = /^[^\s@<>"]+@[^\s@<>"]+\.[a-z]{2,}$/i;
export const isPhone = (v: unknown): v is string => typeof v === "string" && PHONE.test(v);

/** Returns every problem found, so a client file can be fixed in one pass. */
export function problems(b: Business): string[] {
  const out: string[] = [];
  const need = (ok: unknown, message: string) => { if (!ok) out.push(message); };

  need(/^[a-z0-9-]+$/.test(b.id ?? ""), "id: use lowercase letters, numbers and dashes");
  need(b.name?.trim(), "name: missing");
  need(typeof b.live === "boolean", "live: must be true or false");
  need(isPhone(b.twilioNumber), "twilioNumber: use the +15551234567 format");
  need(isPhone(b.forwardTo), "forwardTo: use the +15551234567 format");
  need(b.forwardTo !== b.twilioNumber, "forwardTo: must differ from twilioNumber, or calls loop");
  need(b.ringSeconds >= 5 && b.ringSeconds <= 60, "ringSeconds: must be 5 to 60");
  need(b.owner?.phone || b.owner?.email, "owner: needs a phone or an email for alerts");
  need(!b.owner?.phone || isPhone(b.owner.phone), "owner.phone: use the +15551234567 format");
  need(!b.owner?.email || EMAIL.test(b.owner.email), "owner.email: not a valid address");
  need(b.owner?.phone !== b.twilioNumber, "owner.phone: must differ from twilioNumber");
  need(Array.isArray(b.testPhones) && b.testPhones.every(isPhone), "testPhones: must be a list of phone numbers");
  need(Array.isArray(b.testEmails) && b.testEmails.every((e) => EMAIL.test(e)), "testEmails: must be a list of emails");
  try { new Intl.DateTimeFormat("en-US", { timeZone: b.timezone || "missing" }); } catch { out.push("timezone: use a name like America/New_York"); }
  need(b.hours?.start >= 8 && b.hours?.end <= 21 && b.hours?.start < b.hours?.end, "hours: must fall between 8 and 21");
  need(b.maxTextsPerDay > 0, "maxTextsPerDay: must be above 0");
  need(b.missedCallText?.includes(b.name), "missedCallText: must include the business name");
  need(/\bSTOP\b/.test(b.missedCallText ?? ""), "missedCallText: must say how to opt out, e.g. Reply STOP to opt out");
  need(Array.isArray(b.facts) && b.facts.length > 0, "facts: add at least one");
  need(Array.isArray(b.rules), "rules: must be a list");
  need(Array.isArray(b.followUps) && b.followUps.length <= 3, "followUps: use a list of at most 3");

  let usesEmail = Boolean(b.owner?.email);
  (b.followUps ?? []).forEach((f, i) => {
    need(f.channel === "sms" || f.channel === "email", `followUps[${i}].channel: must be sms or email`);
    need(f.afterMinutes >= 30, `followUps[${i}].afterMinutes: must be 30 or more`);
    need(f.text?.trim(), `followUps[${i}].text: missing`);
    if (f.channel === "email") {
      usesEmail = true;
      need(f.subject?.trim(), `followUps[${i}].subject: missing`);
      need(b.postalAddress?.trim(), "postalAddress: needed for customer emails");
    }
  });
  need(!usesEmail || EMAIL.test(b.emailFrom ?? ""), "emailFrom: needed to send email");
  return out;
}
