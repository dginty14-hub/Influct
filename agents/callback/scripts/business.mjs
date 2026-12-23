// Check a client's settings file, or save it to the database.
//   npm run business -- check businesses/acme.json
//   npm run business -- save  businesses/acme.json [--local]
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { problems } from "../src/config.ts";

const [action, file, flag] = process.argv.slice(2);
if (!["check", "save"].includes(action) || !file) {
  console.error("Usage: npm run business -- <check|save> <file.json> [--local]");
  process.exit(2);
}
let business;
try {
  business = JSON.parse(readFileSync(file, "utf8"));
} catch (e) {
  console.error(`Cannot read ${file}: ${e.message}`);
  process.exit(1);
}
const found = problems(business);
if (found.length) {
  console.error(`${file} needs fixing:\n- ${found.join("\n- ")}`);
  process.exit(1);
}
console.log(`${business.name}: settings are valid. ${business.live ? "LIVE: real customers will be messaged." : "Test mode."}`);

if (action === "save") {
  const q = (s) => `'${s.replaceAll("'", "''")}'`;
  const dir = mkdtempSync(join(tmpdir(), "business-"));
  const sql = join(dir, "save.sql");
  writeFileSync(sql, `INSERT INTO businesses (id, twilio_number, config) VALUES (${q(business.id)}, ${q(business.twilioNumber)}, ${q(JSON.stringify(business))})
ON CONFLICT(id) DO UPDATE SET twilio_number = excluded.twilio_number, config = excluded.config;`);
  const run = spawnSync("npx", ["wrangler", "d1", "execute", "influct-callback", flag === "--local" ? "--local" : "--remote", "--yes", "--file", sql], { stdio: "inherit" });
  rmSync(dir, { recursive: true });
  process.exit(run.status ?? 1);
}
