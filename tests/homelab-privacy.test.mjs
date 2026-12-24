import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

// The site repo is public. The homelab files may hold only invented data.
const FILES = [
  "lib/homelab-snapshot.mjs",
  "lib/render-homelab.mjs",
  "lib/overview-route.mjs",
  "src/overview.njk",
  "scripts/dev-overview.mjs",
  "tests/render-homelab.test.mjs",
  "tests/homelab-snapshot.test.mjs",
  "tests/fixtures/homelab-snapshot.sample.json",
];
const HOUSE = "doyled-it" + "\\.com";
const RULES = [
  ["IPv4 literal", /\b\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}\b/],
  ["host:port literal", /\b[a-z0-9-]+(?:\.[a-z0-9-]+)+:\d{2,5}\b/i],
  ["bare host:port literal", /\b[a-z][a-z0-9-]*:\d{4,5}\b/i],
  ["house hostname", new RegExp(`[a-z0-9-]+\\.${HOUSE}`, "i")],
  ["tunnel hostname", /\b[a-z0-9-]+\.(?:trycloudflare\.com|cfargotunnel\.com)\b/i],
  ["email", /[\w.+-]+@[\w-]+\.[\w.-]+/],
];

export function findLeaks(text) {
  const out = [];
  for (const [name, re] of RULES) {
    // allow the reserved invented domain and the invented org
    // and the dev harness's own loopback address (it binds nothing else)
    const cleaned = text.replace(/example\.invalid|example-org|127\.0\.0\.1|localhost:\$\{port\}/g, "");
    if (re.test(cleaned)) out.push(name);
  }
  return out;
}

test("the scanner flags real-looking values and allows invented ones", () => {
  assert.deepEqual(findLeaks("host 192.168.1.20 up"), ["IPv4 literal"]);
  assert.ok(findLeaks("box.local:8080").includes("host:port literal"));
  assert.ok(findLeaks("nas:8080").includes("bare host:port literal"));
  assert.deepEqual(findLeaks("at 2026-12-14T12:00:00Z"), []);
  assert.deepEqual(findLeaks("wiki." + "doyled-it" + ".com"), ["house hostname"]);
  assert.deepEqual(findLeaks("a@b.co"), ["email"]);
  assert.deepEqual(findLeaks("https://wiki.example.invalid/ example-org"), []);
});

test("the new and changed homelab files hold no private hostnames, addresses or ports", () => {
  for (const f of FILES) {
    const text = fs.readFileSync(new URL(`../${f}`, import.meta.url), "utf8");
    assert.deepEqual(findLeaks(text), [], f);
  }
});
