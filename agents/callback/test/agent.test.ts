import { applyD1Migrations, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { env as realEnv } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import example from "../businesses/example.json";
import { safeReply } from "../src/ai";
import { problems, type Business } from "../src/config";
import worker from "../src/index";
import { localHour, nextAllowed } from "../src/time";

const OWNER = example.owner.phone, SHOP = example.twilioNumber, CUSTOMER = "+15555550177";
const NOON = Date.parse("2026-12-23T17:00:00Z"); // Wednesday, noon in New York.
const live = { ...example, live: true } as Business;

let texts: { to: string; body: string }[], emails: any[], drafts: any[], twilioFails: number | null, geminiInput: any[];
let env: any, sid = 0;
const toCustomer = () => texts.filter((t) => t.to === CUSTOMER).map((t) => t.body);
const toOwner = () => texts.filter((t) => t.to === OWNER).map((t) => t.body);
const draft = (over = {}) => ({ reply: "Happy to help. What is your name?", intent: "answer", urgent: false, customer_name: "", customer_email: "", summary: "Needs help.", ...over });

async function save(b: Business) {
  await env.DB.prepare("INSERT OR REPLACE INTO businesses (id, twilio_number, config) VALUES (?, ?, ?)").bind(b.id, b.twilioNumber, JSON.stringify(b)).run();
}
async function sign(url: string, form: URLSearchParams) {
  const data = url + [...form.keys()].sort().map((k) => k + form.get(k)).join("");
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode("fake-token"), { name: "HMAC", hash: "SHA-1" }, false, ["sign"]);
  return btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(data)))));
}
async function hook(path: string, params: Record<string, string>, signature?: string) {
  const url = `https://agent.test/twilio/${path}`, form = new URLSearchParams(params), ctx = createExecutionContext();
  const res = await worker.fetch(new Request(url, { method: "POST", body: form, headers: { "X-Twilio-Signature": signature ?? (await sign(url, form)) } }) as any, env, ctx);
  await waitOnExecutionContext(ctx);
  return { status: res.status, body: await res.text() };
}
const miss = (over = {}) => hook("dial-result", { From: CUSTOMER, To: SHOP, CallSid: `CA${++sid}`, DialCallStatus: "no-answer", ...over });
const text = (Body: string, over = {}) => hook("sms", { From: CUSTOMER, To: SHOP, MessageSid: `SM${++sid}`, Body, ...over });
const after = async (minutes: number) => { vi.setSystemTime(Date.now() + minutes * 60_000); await worker.scheduled({} as any, env); };
const lead = () => env.DB.prepare("SELECT * FROM leads WHERE phone = ?").bind(CUSTOMER).first();

beforeEach(async () => {
  texts = []; emails = []; drafts = []; twilioFails = null; geminiInput = [];
  env = { ...realEnv, EMAIL: { send: async (m: any) => { emails.push(m); return { messageId: "x" }; } } };
  await applyD1Migrations(env.DB, env.MIGRATIONS);
  for (const t of ["messages", "leads", "opt_outs", "seen_calls", "businesses"]) await env.DB.prepare(`DELETE FROM ${t}`).run();
  vi.useFakeTimers({ toFake: ["Date"], now: NOON });
  vi.spyOn(scheduler, "wait").mockImplementation(async (ms: any) => { vi.setSystemTime(Date.now() + ms); });
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.stubGlobal("fetch", async (url: string, init: any) => {
    if (url.includes("twilio.com")) {
      const to = init.body.get("To");
      if (twilioFails && to === CUSTOMER) return Response.json({ code: twilioFails, message: "nope" }, { status: 400 });
      texts.push({ to, body: init.body.get("Body") });
      return Response.json({ sid: `OUT${++sid}` }, { status: 201 });
    }
    geminiInput.push(JSON.parse(init.body));
    const next = drafts.shift();
    if (!next) return new Response("busy", { status: 503 });
    return Response.json({ steps: [{ type: "thought" }, { type: "model_output", content: [{ type: "text", text: JSON.stringify(next) }] }] });
  });
  await save(live);
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("calls", () => {
  it("rejects requests not signed by Twilio", async () => {
    expect((await hook("sms", { From: CUSTOMER, To: SHOP, Body: "hi", MessageSid: "x" }, "AAAA")).status).toBe(403);
    expect(texts).toEqual([]);
  });
  it("rings the owner and screens out voicemail", async () => {
    expect((await hook("voice", { From: CUSTOMER, To: SHOP })).body).toContain('answerOnBridge="true"');
    expect((await hook("screen", { From: CUSTOMER, To: OWNER })).body).toContain("Press any key");
  });
  it("does nothing when the call was answered", async () => {
    await miss({ DialCallStatus: "completed", DialBridged: "true" });
    expect(texts).toEqual([]);
  });
  it("counts the owner's voicemail as a missed call", async () => {
    await miss({ DialCallStatus: "completed", DialBridged: "false" });
    expect(toCustomer()).toEqual([live.missedCallText]);
  });
  it("texts once when Twilio reports the same call twice", async () => {
    const CallSid = "CAsame";
    await hook("call-ended", { From: CUSTOMER, To: SHOP, CallSid, CallStatus: "no-answer" });
    await miss({ CallSid });
    expect(toCustomer()).toHaveLength(1);
    expect(toOwner()).toHaveLength(1);
  });
  it("does not re-text a repeat caller, but tells the owner", async () => {
    await miss(); await miss();
    expect(toCustomer()).toHaveLength(1);
    expect(toOwner()[1]).toContain("again");
  });
  it("handles hidden numbers and landlines", async () => {
    await miss({ From: "anonymous" });
    twilioFails = 30006;
    await miss();
    expect(toCustomer()).toEqual([]);
    expect(toOwner()[1]).toContain("landline");
    expect((await lead()).next_at).toBeNull();
  });
});

describe("test mode and limits", () => {
  it("never messages a real customer in test mode", async () => {
    await save({ ...live, live: false });
    await miss(); await after(125);
    expect(toCustomer()).toEqual([]);
    expect(toOwner()[0]).toContain("Test mode");
  });
  it("stops at the daily limit", async () => {
    await save({ ...live, maxTextsPerDay: 1 });
    await miss(); await after(125);
    expect(toCustomer()).toHaveLength(1);
  });
});

describe("follow-ups", () => {
  it("sends each one once, then stops", async () => {
    await miss();
    await after(119); expect(toCustomer()).toHaveLength(1);
    await after(2); await after(0); expect(toCustomer()).toHaveLength(2);
    for (let i = 0; i < 5; i++) await after(1441);
    expect(toCustomer()).toHaveLength(3); // The email step is skipped with no address.
    expect(emails.filter((e) => e.to !== live.owner.email)).toEqual([]);
  });
  it("emails when the address is known", async () => {
    await miss();
    await env.DB.prepare("UPDATE leads SET email = 'sam@example.org', name = 'Sam'").run();
    await after(121); await after(1441);
    const mail = emails.find((e) => e.to === "sam@example.org");
    expect(mail.text).toContain("Hi Sam");
    expect(mail.text).toContain(live.postalAddress);
  });
  it("waits for morning instead of texting at night", async () => {
    vi.setSystemTime(Date.parse("2026-12-24T01:00:00Z")); // 8pm in New York.
    await miss();
    await after(180); expect(toCustomer()).toHaveLength(1);
    await after(60 * 10 + 1); expect(toCustomer()).toHaveLength(2);
    expect(localHour(Date.now(), live.timezone)).toBe(9);
  });
  it("stops when the customer replies", async () => {
    await miss(); drafts = [draft()]; await text("My sink leaks");
    await after(3000);
    expect(toCustomer()).toEqual([live.missedCallText, "Happy to help. What is your name?"]);
  });
});

describe("replies", () => {
  it("answers and does not store the chat at Google", async () => {
    await miss(); drafts = [draft()]; await text("Do you fix leaks?");
    expect(geminiInput[0].store).toBe(false);
    expect(geminiInput[0].input).toContain("Do you fix leaks?");
    expect(toCustomer()[1]).toBe("Happy to help. What is your name?");
  });
  it("ignores a repeated delivery of the same text", async () => {
    drafts = [draft(), draft()];
    await text("hello", { MessageSid: "SMsame" }); await text("hello", { MessageSid: "SMsame" });
    expect(toCustomer()).toHaveLength(1);
  });
  it("hands bookings to the owner and then stays quiet", async () => {
    drafts = [draft({ reply: "Thanks Sam. The team will confirm.", intent: "wants_booking", customer_name: "Sam", customer_email: "sam@example.org" })];
    await text("I'm Sam, sam@example.org, can you come Tuesday?");
    expect(toOwner()[0]).toContain("Booking request: Sam");
    expect(emails.some((e) => e.to === "sam@example.org")).toBe(true);
    await text("Or Wednesday");
    expect(toCustomer()).toHaveLength(1);
    expect(toOwner()[1]).toContain("Or Wednesday");
  });
  it("does not save an email the customer never gave", async () => {
    drafts = [draft({ customer_email: "made@up.com" })];
    await text("hi");
    expect((await lead()).email).toBeNull();
  });
  it("replaces an invented price and tells the owner", async () => {
    drafts = [draft({ reply: "That will be $45." })];
    await text("How much?");
    expect(toCustomer()[0]).toContain("will get back to you");
    expect(toOwner()[0]).toContain("Needs you");
  });
  it("still answers when Gemini is down", async () => {
    await text("Hello?");
    expect(toCustomer()[0]).toContain("will get back to you");
    expect(toOwner()).toHaveLength(1);
  });
});

describe("opting out", () => {
  for (const words of ["STOP", "Stop.", "please don’t text me"]) {
    it(`obeys "${words}" for good`, async () => {
      await miss(); await text(words); await after(3000);
      vi.setSystemTime(Date.now() + 9e8); await miss(); await text("actually, one question");
      expect(toCustomer()).toHaveLength(1);
      expect(toOwner().at(-1)).toContain("opted out");
    });
  }
  it("starts again on START", async () => {
    await text("STOP"); await text("START"); drafts = [draft()]; await text("hi");
    expect(toCustomer()).toHaveLength(1);
  });
  it("keeps clients separate", async () => {
    await save({ ...live, id: "other", name: "Other Co", twilioNumber: "+15555550199" });
    await text("STOP"); await miss({ To: "+15555550199" });
    expect(toCustomer()).toHaveLength(1);
  });
});

describe("checks", () => {
  it("only allows links, prices and numbers from the facts", () => {
    for (const ok of ["The fee is $89.", "Book at https://example.com/book.", "Open 8am to 6pm."]) expect(safeReply(ok, live)).toBe(true);
    for (const bad of ["It is $8", "Only $890", "See www.evil.com", "Pay at evil.co/x", "Call 555-867-5309"]) expect(safeReply(bad, live)).toBe(false);
  });
  it("finds mistakes in a client file", () => {
    expect(problems(live)).toEqual([]);
    expect(problems({ ...live, forwardTo: SHOP, missedCallText: "hey", hours: { start: 6, end: 23 }, timezone: "Mars" })).toHaveLength(5);
  });
  it("moves night times to opening", () => {
    const t = nextAllowed(Date.parse("2026-07-01T04:07:00Z"), "America/Los_Angeles", { start: 9, end: 19 });
    expect(new Date(t).toISOString()).toBe("2026-07-01T16:00:00.000Z");
  });
});
