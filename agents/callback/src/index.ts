import { businessByNumber, incomingText, missedCall, reply, REPLY_DELAY, tick } from "./agent";
import { twiml, validSignature } from "./twilio";

export default {
  async fetch(request, env, ctx): Promise<Response> {
    const { pathname } = new URL(request.url);
    if (pathname === "/health") return new Response("ok");
    if (request.method !== "POST" || !pathname.startsWith("/twilio/")) return new Response("Not found", { status: 404 });

    const form = new URLSearchParams(await request.text());
    if (!(await validSignature(request.url, form, request.headers.get("X-Twilio-Signature"), env.TWILIO_AUTH_TOKEN))) {
      return new Response("Forbidden", { status: 403 });
    }
    const get = (key: string) => form.get(key) ?? "";

    // These two belong to the owner's side of the call.
    if (pathname === "/twilio/screen") return twiml.screen();
    if (pathname === "/twilio/accept") return twiml.empty();

    const business = await businessByNumber(env, get("To"));
    if (!business) {
      return pathname === "/twilio/voice" ? twiml.say("Sorry, this number is not in service.") : twiml.empty();
    }

    switch (pathname) {
      case "/twilio/voice":
        return twiml.ring(business.forwardTo, business.ringSeconds);

      case "/twilio/dial-result":
        if (get("DialCallStatus") === "completed" && get("DialBridged") !== "false") return twiml.empty();
        ctx.waitUntil(missedCall(env, business, get("From"), get("CallSid")));
        return twiml.say(`Sorry we missed you. ${business.name} will text you in a moment.`);

      case "/twilio/call-ended": // The caller hung up while it was still ringing.
        if (["no-answer", "busy", "failed", "canceled"].includes(get("CallStatus"))) {
          ctx.waitUntil(missedCall(env, business, get("From"), get("CallSid")));
        }
        return twiml.empty();

      case "/twilio/sms": {
        const leadId = await incomingText(env, business, get("From"), get("Body"), get("MessageSid"));
        if (leadId !== null) {
          ctx.waitUntil(scheduler.wait(REPLY_DELAY + 50).then(() => reply(env, leadId)));
        }
        return twiml.empty();
      }
    }
    return new Response("Not found", { status: 404 });
  },

  async scheduled(_controller, env): Promise<void> {
    await tick(env);
  },
} satisfies ExportedHandler<Env>;
