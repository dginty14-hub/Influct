CREATE TABLE businesses (
  id TEXT PRIMARY KEY,
  twilio_number TEXT NOT NULL UNIQUE,
  config TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE leads (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  business_id TEXT NOT NULL REFERENCES businesses(id),
  phone TEXT NOT NULL,
  name TEXT,
  email TEXT,
  -- open: waiting on the customer. talking: agent is replying. handoff: owner has it. closed: opted out.
  status TEXT NOT NULL DEFAULT 'open',
  step INTEGER NOT NULL DEFAULT 0,
  next_at INTEGER,
  reply_due_at INTEGER,
  created_at INTEGER NOT NULL,
  UNIQUE (business_id, phone)
);
CREATE INDEX leads_next ON leads (next_at) WHERE next_at IS NOT NULL;
CREATE INDEX leads_reply ON leads (reply_due_at) WHERE reply_due_at IS NOT NULL;

CREATE TABLE messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  lead_id INTEGER NOT NULL REFERENCES leads(id),
  direction TEXT NOT NULL,
  channel TEXT NOT NULL,
  body TEXT NOT NULL,
  status TEXT NOT NULL,
  sid TEXT UNIQUE,
  created_at INTEGER NOT NULL
);
CREATE INDEX messages_lead ON messages (lead_id, created_at);

CREATE TABLE opt_outs (
  business_id TEXT NOT NULL,
  phone TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (business_id, phone)
);

CREATE TABLE seen_calls (
  sid TEXT PRIMARY KEY,
  created_at INTEGER NOT NULL
);
