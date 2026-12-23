import { draftReply, safeReply, type Draft } from "./ai";
import { EMAIL, isPhone, type Business } from "./config";
import { nextAllowed } from "./time";
import { postText, TwilioError } from "./twilio";

export interface Lead {
  id: number; business_id: string; phone: string; name: string | null; email: string | null;
  status: "open" | "talking" | "handoff" | "closed"; step: number; next_at: number | null; reply_due_at: number | null;
}
type Outcome = "sent" | "held" | "blocked" | "failed";

const MINUTE = 60_000, DAY = 24 * 60 * MINUTE;
const REPEAT_CALL_WINDOW = 6 * 60 * MINUTE;
const MAX_REPLIES_PER_DAY = 10;
/** Waits briefly so several quick texts get one reply. */
export const REPLY_DELAY = 4_000;
const REPLY_LEASE = 2 * MINUTE;

const log = (event: string, data: Record<string, unknown>) => console.log(JSON.stringify({ event, ...data }));
const reason = (e: unknown) => (e instanceof Error ? e.message : String(e)).slice(0, 200);

export async function businessByNumber(env: Env, number: string): Promise<Business | null> {
  const row = await env.DB.prepare("SELECT config FROM businesses WHERE twilio_number = ? AND active = 1").bind(number).first<{ config: string }>();
  return row ? JSON.parse(row.config) : null;
}
async function businessById(env: Env, id: string): Promise<Business | null> {
  const row = await env.DB.prepare("SELECT config FROM businesses WHERE id = ? AND active = 1").bind(id).first<{ config: string }>();
  return row ? JSON.parse(row.config) : null;
}

async function findOrAddLead(env: Env, b: Business, phone: string): Promise<Lead> {
  await env.DB.prepare("INSERT INTO leads (business_id, phone, created_at) VALUES (?, ?, ?) ON CONFLICT DO NOTHING").bind(b.id, phone, Date.now()).run();
  return (await env.DB.prepare("SELECT * FROM leads WHERE business_id = ? AND phone = ?").bind(b.id, phone).first<Lead>())!;
}
const setLead = (env: Env, id: number, status: Lead["status"], step: number, nextAt: number | null) =>
  env.DB.prepare("UPDATE leads SET status = ?, step = ?, next_at = ? WHERE id = ?").bind(status, step, nextAt, id).run();

async function optedOut(env: Env, b: Business, phone: string): Promise<boolean> {
  return Boolean(await env.DB.prepare("SELECT 1 FROM opt_outs WHERE business_id = ? AND phone = ?").bind(b.id, phone).first());
}
async function optOut(env: Env, b: Business, lead: Lead): Promise<void> {
  await env.DB.batch([
    env.DB.prepare("INSERT INTO opt_outs VALUES (?, ?, ?) ON CONFLICT DO NOTHING").bind(b.id, lead.phone, Date.now()),
    env.DB.prepare("UPDATE leads SET status = 'closed', next_at = NULL, reply_due_at = NULL WHERE id = ?").bind(lead.id),
  ]);
}

async function record(env: Env, lead: Lead, channel: string, body: string, status: Outcome, sid: string | null): Promise<void> {
  await env.DB.prepare("INSERT INTO messages (lead_id, direction, channel, body, status, sid, created_at) VALUES (?, 'out', ?, ?, ?, ?, ?)")
    .bind(lead.id, channel, body, status, sid, Date.now()).run();
  log("customer_message", { business: lead.business_id, lead: lead.id, channel, status });
}

/** Every customer text goes through here, so opt-outs, test mode and the daily cap always apply. */
async function textCustomer(env: Env, b: Business, lead: Lead, body: string): Promise<Outcome> {
  let status: Outcome = "sent";
  let sid: string | null = null;
  if (await optedOut(env, b, lead.phone)) status = "blocked";
  else if (!b.live && !b.testPhones.includes(lead.phone)) status = "held";
  else {
    const used = await env.DB.prepare(
      "SELECT COUNT(*) n FROM messages m JOIN leads l ON l.id = m.lead_id WHERE l.business_id = ? AND m.channel = 'sms' AND m.status = 'sent' AND m.created_at > ?",
    ).bind(b.id, Date.now() - DAY).first<{ n: number }>();
    if ((used?.n ?? 0) >= b.maxTextsPerDay) status = "blocked";
    else {
      try {
        sid = await postText(env, b, lead.phone, body);
      } catch (e) {
        status = "failed";
        log("text_failed", { business: b.id, lead: lead.id, error: reason(e) });
        if (e instanceof TwilioError && e.code === 21610) await optOut(env, b, lead); // Opted out at Twilio.
      }
    }
  }
  await record(env, lead, "sms", body, status, sid);
  return status;
}

const html = (s: string) => s.replace(/[<>&"]/g, (c) => `&#${c.charCodeAt(0)};`).replace(/\n/g, "<br>");

async function emailCustomer(env: Env, b: Business, lead: Lead, subject: string, body: string): Promise<Outcome> {
  if (!lead.email || !b.emailFrom || !b.postalAddress) return "blocked";
  let status: Outcome = "sent";
  if (await optedOut(env, b, lead.phone)) status = "blocked";
  else if (!b.live && !b.testEmails.includes(lead.email)) status = "held";
  else {
    const full = `${body}\n\n${b.name}, ${b.postalAddress}\nYou are getting this because you contacted us. Reply if you would rather not hear from us.`;
    try {
      await env.EMAIL.send({
        to: lead.email, from: { email: b.emailFrom, name: b.name }, subject, text: full, html: `<p>${html(full)}</p>`,
        ...(b.owner.email ? { replyTo: b.owner.email } : {}),
      });
    } catch (e) {
      status = "failed";
      log("email_failed", { business: b.id, lead: lead.id, error: reason(e) });
    }
  }
  await record(env, lead, "email", `${subject}\n${body}`, status, null);
  return status;
}

/** Tells the owner. A failed alert is logged and never stops the customer's side. */
async function alertOwner(env: Env, b: Business, message: string): Promise<void> {
  const jobs: Promise<unknown>[] = [];
  if (b.owner.phone) jobs.push(postText(env, b, b.owner.phone, message.slice(0, 600)));
  if (b.owner.email && b.emailFrom) {
    jobs.push(env.EMAIL.send({
      to: b.owner.email, from: { email: b.emailFrom, name: `${b.name} assistant` },
      subject: message.split("\n")[0].slice(0, 120), text: message, html: `<p>${html(message)}</p>`,
    }));
  }
  for (const r of await Promise.allSettled(jobs)) {
    if (r.status === "rejected") log("owner_alert_failed", { business: b.id, error: reason(r.reason) });
  }
}

const fill = (s: string, b: Business, lead: Lead) =>
  s.replaceAll("{business}", b.name).replaceAll("{bookingUrl}", b.bookingUrl ?? "").replaceAll("{name}", lead.name ?? "there");

const dueAt = (b: Business, step: number): number | null =>
  b.followUps[step] ? nextAllowed(Date.now() + b.followUps[step].afterMinutes * MINUTE, b.timezone, b.hours) : null;

export async function missedCall(env: Env, b: Business, from: string, callSid: string): Promise<void> {
  const first = await env.DB.prepare("INSERT INTO seen_calls VALUES (?, ?) ON CONFLICT DO NOTHING").bind(callSid, Date.now()).run();
  if (!first.meta.changes) return; // Twilio can report the same missed call twice.
  if (!isPhone(from)) return alertOwner(env, b, `Missed call for ${b.name} from a hidden number. No text was sent.`);
  if (from === b.owner.phone || from === b.forwardTo) return;

  const lead = await findOrAddLead(env, b, from);
  const who = lead.name ? `${lead.name} (${from})` : from;
  if (await optedOut(env, b, from)) return alertOwner(env, b, `Missed call for ${b.name} from ${who}. They opted out of texts, so please call them back.`);

  const recent = await env.DB.prepare("SELECT 1 FROM messages WHERE lead_id = ? AND direction = 'out' AND status IN ('sent', 'held') AND created_at > ?")
    .bind(lead.id, Date.now() - REPEAT_CALL_WINDOW).first();
  if (recent) return alertOwner(env, b, `${who} called ${b.name} again and was missed. They were already texted, so please call them back.`);

  const result = await textCustomer(env, b, lead, fill(b.missedCallText, b, lead));
  const reached = result === "sent" || result === "held";
  await setLead(env, lead.id, "open", 0, reached ? dueAt(b, 0) : null);
  await alertOwner(env, b, `Missed call for ${b.name} from ${who}. ` + {
    sent: "I texted them and will follow up.",
    held: "Test mode: the text was not sent.",
    blocked: "No text was sent because the daily limit was reached. Please call them back.",
    failed: "The text could not be delivered (it may be a landline). Please call them back.",
  }[result]);
}

const STOP = /^(stop|stopall|stop all|unsubscribe|cancel|end|quit|revoke|optout|opt out)$/;
const STOP_PHRASE = /\b(stop|quit) (texting|messaging|contacting)\b|\b(do not|don't|dont) (text|message|contact) me\b|\bremove me\b|\btake me off\b/;

/** Saves the text. Returns the lead id when the agent should reply. */
export async function incomingText(env: Env, b: Business, from: string, body: string, sid: string): Promise<number | null> {
  if (!isPhone(from) || from === b.owner.phone) return null;
  const lead = await findOrAddLead(env, b, from);
  const saved = await env.DB.prepare(
    "INSERT INTO messages (lead_id, direction, channel, body, status, sid, created_at) VALUES (?, 'in', 'sms', ?, 'received', ?, ?) ON CONFLICT DO NOTHING",
  ).bind(lead.id, body.slice(0, 1600), sid, Date.now()).run();
  if (!saved.meta.changes) return null;

  const word = body.trim().toLowerCase().replace(/[.!]+$/, "").replace(/’/g, "'");
  if (STOP.test(word) || STOP_PHRASE.test(word)) {
    await optOut(env, b, lead);
    await alertOwner(env, b, `${from} opted out of texts from ${b.name}. I will not text them again.`);
    return null;
  }
  if (word === "start" || word === "unstop") {
    await env.DB.prepare("DELETE FROM opt_outs WHERE business_id = ? AND phone = ?").bind(b.id, from).run();
    await setLead(env, lead.id, "open", 0, null);
    return null;
  }
  if (word === "help" || word === "info") return null; // Twilio answers these.

  const quote = `"${body.slice(0, 300)}"`;
  if (await optedOut(env, b, from)) {
    await alertOwner(env, b, `${from} texted ${b.name}: ${quote}\nThey opted out earlier, so I did not reply.`);
    return null;
  }
  if (lead.status === "handoff") {
    await env.DB.prepare("UPDATE leads SET next_at = NULL WHERE id = ?").bind(lead.id).run();
    await alertOwner(env, b, `${lead.name ?? from} (${from}) texted ${b.name}: ${quote}\nYou have this one, so I did not reply.`);
    return null;
  }
  await env.DB.prepare("UPDATE leads SET status = 'talking', next_at = NULL, reply_due_at = ? WHERE id = ?").bind(Date.now() + REPLY_DELAY, lead.id).run();
  return lead.id;
}

export async function reply(env: Env, leadId: number): Promise<void> {
  // The lease lets the minute timer retry if this run dies partway.
  const now = Date.now(), lease = now + REPLY_LEASE;
  const claim = await env.DB.prepare("UPDATE leads SET reply_due_at = ? WHERE id = ? AND reply_due_at <= ? AND status = 'talking'").bind(lease, leadId, now).run();
  if (!claim.meta.changes) return;
  const lead = (await env.DB.prepare("SELECT * FROM leads WHERE id = ?").bind(leadId).first<Lead>())!;
  const b = await businessById(env, lead.business_id);
  const release = () => env.DB.prepare("UPDATE leads SET reply_due_at = NULL WHERE id = ? AND reply_due_at = ?").bind(leadId, lease).run();
  if (!b) return void (await release());

  const { results } = await env.DB.prepare(
    "SELECT direction, body, status, created_at FROM messages WHERE lead_id = ? AND channel = 'sms' AND status IN ('sent', 'held', 'received') ORDER BY id DESC LIMIT 20",
  ).bind(leadId).all<{ direction: string; body: string; status: string; created_at: number }>();
  const history = results.reverse();
  const said = history.filter((m) => m.direction === "in").map((m) => m.body).join("\n");
  const last = history.filter((m) => m.direction === "in").at(-1)?.body ?? "";
  const overLimit = history.filter((m) => m.direction === "out" && m.created_at > now - DAY).length >= MAX_REPLIES_PER_DAY;

  let draft: Draft | null = null;
  if (!overLimit) {
    try {
      draft = await draftReply(env, b, history);
      if (!safeReply(draft.reply, b)) {
        log("draft_rejected", { business: b.id, lead: leadId });
        draft = null;
      }
    } catch (e) {
      log("draft_failed", { business: b.id, lead: leadId, error: reason(e) });
    }
  }

  // A newer text or an opt-out arrived while drafting: leave it to that run.
  const still = await env.DB.prepare("SELECT 1 FROM leads WHERE id = ? AND reply_due_at = ?").bind(leadId, lease).first();
  if (!still) return;

  if (draft?.intent === "opt_out") {
    await optOut(env, b, lead);
    return alertOwner(env, b, `${lead.phone} asked ${b.name} not to text them. I will not text them again.\nThey said: "${last.slice(0, 300)}"`);
  }

  const name = draft?.customer_name?.trim().slice(0, 60);
  if (name && said.toLowerCase().includes(name.toLowerCase())) lead.name = name;
  const email = draft?.customer_email?.trim().toLowerCase();
  const newEmail = Boolean(email && EMAIL.test(email) && said.toLowerCase().includes(email) && email !== lead.email);
  if (newEmail) lead.email = email!;
  await env.DB.prepare("UPDATE leads SET name = ?, email = ? WHERE id = ?").bind(lead.name, lead.email, leadId).run();

  const result = await textCustomer(env, b, lead, draft?.reply.trim() ?? `Thanks for your message. Someone from ${b.name} will get back to you soon.`);
  if (newEmail) {
    await emailCustomer(env, b, lead, `We got your message - ${b.name}`,
      `Hi ${lead.name ?? "there"},\n\nThanks for contacting ${b.name}. We have your details and someone will be in touch.`);
  }

  const undelivered = result === "failed" || result === "blocked";
  if (!draft || undelivered || draft.urgent || draft.intent !== "answer") {
    await setLead(env, leadId, "handoff", lead.step, null);
    const title = draft?.urgent ? "URGENT" : draft?.intent === "wants_booking" ? "Booking request" : "Needs you";
    await alertOwner(env, b, [
      `${title}: ${lead.name ?? "Customer"} (${lead.phone}) for ${b.name}`,
      draft?.summary, `They said: "${last.slice(0, 300)}"`, lead.email && `Email: ${lead.email}`,
      undelivered && "My reply could not be sent.", "I have stopped replying. Please take it from here.",
    ].filter(Boolean).join("\n"));
  }
  await release();
}

async function followUp(env: Env, lead: Lead): Promise<void> {
  const b = await businessById(env, lead.business_id);
  const step = b?.followUps[lead.step];
  if (!b || !step) return void (await setLead(env, lead.id, lead.status, lead.step, null));

  const allowed = nextAllowed(Date.now(), b.timezone, b.hours);
  const wait = allowed > Date.now();
  // Moving to the next step before sending means a crash can skip a message but never repeat one.
  const claim = await env.DB.prepare("UPDATE leads SET step = ?, next_at = ? WHERE id = ? AND step = ? AND next_at = ? AND status = 'open'")
    .bind(wait ? lead.step : lead.step + 1, wait ? allowed : dueAt(b, lead.step + 1), lead.id, lead.step, lead.next_at).run();
  if (wait || !claim.meta.changes) return;

  if (step.channel === "sms") await textCustomer(env, b, lead, fill(step.text, b, lead));
  else if (lead.email) await emailCustomer(env, b, lead, fill(step.subject ?? b.name, b, lead), fill(step.text, b, lead));
}

/** Runs every minute: sends due follow-ups and picks up replies that were interrupted. */
export async function tick(env: Env): Promise<void> {
  const now = Date.now();
  const due = await env.DB.prepare("SELECT * FROM leads WHERE next_at <= ? AND status = 'open' ORDER BY next_at LIMIT 40").bind(now).all<Lead>();
  const stuck = await env.DB.prepare("SELECT id FROM leads WHERE reply_due_at <= ? AND status = 'talking' LIMIT 10").bind(now - MINUTE / 2).all<{ id: number }>();
  const jobs = [...due.results.map((l) => followUp(env, l)), ...stuck.results.map((l) => reply(env, l.id))];
  for (const r of await Promise.allSettled(jobs)) {
    if (r.status === "rejected") log("tick_failed", { error: reason(r.reason) });
  }
}
