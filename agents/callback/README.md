# Callback agent

When a client's phone call goes unanswered, this agent texts the caller, answers
simple questions, follows up by text and email, and hands bookings, complaints and
urgent problems to the owner. One deployment serves many client businesses.

## What happens

1. A customer calls the client's Twilio number and the owner's phone rings.
2. Nobody answers, so the customer gets a text and the owner gets an alert.
3. The customer replies. Gemini answers using only the client's `facts`.
4. For a booking, a complaint or anything urgent, the agent tells the owner and stops replying.
5. With no reply, up to three follow-ups go out during the client's local hours.

## Built-in limits

- New clients start in test mode (`"live": false`). Only `testPhones` and `testEmails` get customer messages. Owner alerts are always sent.
- STOP, and phrases like "don't text me", end all messages to that person.
- Links, dollar amounts and phone numbers that are not in the client's facts are blocked, and the owner is told.
- If Gemini fails, the customer gets a short holding reply and the owner is told.
- There is a daily text limit per client, and at most 10 replies per customer per day.

## Accounts needed

- **Cloudflare**, Workers Paid plan, for hosting, the database and email. Email needs a domain set up in Cloudflare Email Sending.
- **Twilio**, with one voice and SMS number per client. US texting needs A2P 10DLC registration for each client, which takes time to approve.
- **Gemini API key** on a paid tier. Check Google's data terms before sending real customer messages through the free tier.

## Set up once

```bash
npm install
npx wrangler login
npx wrangler d1 create influct-callback
```

Put the printed `database_id` in `wrangler.jsonc`, then:

```bash
npx wrangler d1 migrations apply influct-callback --remote
npx wrangler secret put TWILIO_ACCOUNT_SID
npx wrangler secret put TWILIO_AUTH_TOKEN
npx wrangler secret put GEMINI_API_KEY
npx wrangler email sending enable yourdomain.com
npm run deploy
```

## Add a client

1. Copy `businesses/example.json` to `businesses/<client>.json` and fill it in. These files are not committed, so keep a backup.
2. Check and save it:

   ```bash
   npm run business -- save businesses/<client>.json
   ```

3. In Twilio, open the client's number and set these, all as HTTP POST:

   | Setting | URL |
   |---|---|
   | A call comes in | `https://<your-worker>/twilio/voice` |
   | Call status changes | `https://<your-worker>/twilio/call-ended` |
   | A message comes in | `https://<your-worker>/twilio/sms` |

   If the client uses a Messaging Service, set the message URL there too and add its `messagingServiceSid` to the file.
4. Call the number from a phone in `testPhones`, let it ring out, and text back.
5. When the client approves the wording, set `"live": true` and save again.

The owner must press a key to accept a forwarded call. That stops their voicemail from counting as an answer.

## Not covered

- It does not write to calendars or booking systems. It collects details and tells the owner.
- It does not read incoming email. Replies go to the owner's inbox.
- Rules on business texting, consent and quiet hours vary by place. Have each client confirm theirs.

## Develop

```bash
npm test
npm run check
```
