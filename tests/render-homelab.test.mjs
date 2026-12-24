import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { renderHomelab, FRESH_MS, SILENT_MS, homelabState } from "../lib/render-homelab.mjs";

const fixture = JSON.parse(fs.readFileSync(new URL("./fixtures/homelab-snapshot.sample.json", import.meta.url), "utf8"));
const NOW = new Date("2026-12-14T12:00:00Z");
const MIN = 60_000;
const clone = () => structuredClone(fixture);
const aged = (ms, s = clone()) => {
  s.source.fetchedAt = new Date(NOW.getTime() - ms).toISOString();
  s.generatedAt = s.source.fetchedAt;
  return s;
};
const render = (s = fixture) => renderHomelab(s, NOW);
const NR = "Homelab checker not reporting";

test("constants", () => {
  assert.equal(FRESH_MS, 5 * MIN);
  assert.equal(SILENT_MS, 15 * MIN);
});

test("fresh: strip counts, three groups, age, no stale marker", () => {
  const html = render();
  assert.match(html, /<b>3 of 4<\/b><span>services up<\/span>/);
  assert.match(html, /<b>2 of 3<\/b><span>devices up<\/span>/);
  assert.match(html, /<b>2 of 2<\/b><span>connections up<\/span>/);
  assert.match(html, /Checked 2 minutes ago/);
  for (const g of ["Services", "Devices", "Connections"]) assert.match(html, new RegExp(`<h4[^>]*>${g}</h4>`));
  assert.match(html, /hl-state-fresh/);
  assert.doesNotMatch(html, /STALE|hl-muted|not reporting/i);
  assert.doesNotMatch(html, /\u2014/);
});

test("alert style on a stat only when something is down or degraded", () => {
  const html = render();
  assert.match(html, /ov-stat alert"><b>3 of 4<\/b>/);
  assert.match(html, /ov-stat alert"><b>2 of 3<\/b>/);
  assert.match(html, /ov-stat"><b>2 of 2<\/b>/);
  assert.doesNotMatch(html, /ov-stat alert"><b>Checked|ov-stat alert"><b>2 min/);
});

test("boundaries: exactly 5 min is fresh, just over is stale; exactly 15 is stale, just over is silent", () => {
  assert.equal(homelabState(aged(5 * MIN), NOW).state, "fresh");
  assert.equal(homelabState(aged(5 * MIN + 1), NOW).state, "stale");
  assert.equal(homelabState(aged(15 * MIN), NOW).state, "stale");
  assert.equal(homelabState(aged(15 * MIN + 1), NOW).state, "silent");
  assert.equal(homelabState(aged(0), NOW).state, "fresh");
});

test("stale: shows last data, a visible stale marker, the age and muted items", () => {
  const html = render(aged(8 * MIN));
  assert.match(html, /hl-state-stale/);
  assert.match(html, /STALE/);
  assert.match(html, /Checked 8 minutes ago/);
  assert.match(html, /hl-muted/);
  assert.match(html, /Sample Wiki/);
  assert.match(html, /ov-stat alert"><b>8 min/);
});

test("silent: exact sentence, last report age, no item statuses or names", () => {
  const html = render(aged(20 * MIN));
  assert.ok(html.includes(NR));
  assert.match(html, /Last report 20 minutes ago\./);
  assert.doesNotMatch(html, /Sample Wiki|sample-hub-a|hl-state up|hl-state down|hl-grid|of \d+<\/b>|services up/);
});

test("null snapshot: not reporting with no age", () => {
  for (const s of [null, undefined, "x", 5, []]) {
    const html = renderHomelab(s, NOW);
    assert.ok(html.includes(NR));
    assert.doesNotMatch(html, /Last report|Checked/);
    assert.doesNotMatch(html, /hl-grid/);
  }
});

test("unparseable or future time counts as not reporting", () => {
  const bad = clone();
  bad.source.fetchedAt = "garbage";
  delete bad.generatedAt;
  const html = render(bad);
  assert.ok(html.includes(NR));
  assert.doesNotMatch(html, /Last report/);
  const future = aged(-3 * MIN);
  const f = render(future);
  assert.ok(f.includes(NR));
  assert.doesNotMatch(f, /Sample Wiki/);
});

test("falls back to generatedAt when source.fetchedAt is missing", () => {
  const s = clone();
  delete s.source;
  s.generatedAt = new Date(NOW.getTime() - 3 * MIN).toISOString();
  assert.match(render(s), /Checked 3 minutes ago/);
});

test("source.error is stale and shows the lastGoodAt age", () => {
  const s = clone();
  s.source.error = { message: "sample upstream refused", lastGoodAt: new Date(NOW.getTime() - 9 * MIN).toISOString() };
  const html = render(s);
  assert.match(html, /hl-state-stale/);
  assert.match(html, /STALE/);
  assert.match(html, /Last good data 9 minutes ago/);
  assert.match(html, /sample upstream refused/);
  const none = clone();
  none.source.error = { lastGoodAt: null };
  assert.match(render(none), /Last good data time unknown/);
});

test("age wording: just now, singular, plural, hours", () => {
  assert.match(render(aged(30_000)), /Checked just now/);
  assert.match(render(aged(MIN)), /Checked 1 minute ago/);
  assert.doesNotMatch(render(aged(MIN)), /1 minutes/);
  assert.match(render(aged(2 * MIN)), /Checked 2 minutes ago/);
  assert.match(render(aged(16 * MIN)), /Last report 16 minutes ago\./);
  assert.match(render(aged(61 * MIN)), /Last report 1 hour ago\./);
  assert.match(render(aged(3 * 3600_000)), /Last report 3 hours ago\./);
});

test("each status gets a dot and a visible word; unknown is neither up nor an alert", () => {
  const s = clone();
  s.services = [
    { id: "a", name: "A", status: "up", checkedAt: "x" },
    { id: "b", name: "B", status: "degraded", checkedAt: "x" },
    { id: "c", name: "C", status: "down", checkedAt: "x" },
    { id: "d", name: "D", status: "unknown", checkedAt: "x" },
    { id: "e", name: "E", status: "bogus", checkedAt: "x" },
  ];
  s.devices = [{ id: "f", name: "F", status: "unknown", checkedAt: "x" }];
  const html = render(s);
  for (const w of ["up", "degraded", "down", "unknown"]) assert.match(html, new RegExp(`class="hl-state ${w}">${w}<`));
  assert.match(html, /<b>1 of 5<\/b><span>services up/);
  assert.match(html, /dot warn/);
  assert.match(html, /dot down/);
  // devices: one unknown only, so no alert
  assert.match(html, /ov-stat"><b>0 of 1<\/b><span>devices up/);
});

test("empty groups render a none reported line", () => {
  const s = clone();
  s.connections = [];
  s.devices = "nope";
  const html = render(s);
  assert.equal((html.match(/none reported/g) || []).length, 2);
  assert.match(html, /<b>0 of 0<\/b><span>connections up/);
});

test("meters only for fields present, clamped, non-finite ignored", () => {
  const s = clone();
  s.devices = [
    { id: "a", name: "M1", status: "up", checkedAt: "x", cpuPct: 250, memPct: -5, diskPct: Infinity },
    { id: "b", name: "M2", status: "up", checkedAt: "x", cpuPct: NaN, memPct: "50" },
    { id: "c", name: "M3", status: "up", checkedAt: "x", cpuPct: 55.5 },
  ];
  const html = render(s);
  assert.match(html, /style="width:100%"/);
  assert.match(html, /style="width:0%"/);
  assert.match(html, /CPU<\/span>[^]*?<span class="hl-num">100%/);
  assert.equal((html.match(/class="meter"/g) || []).length, 3);
  assert.doesNotMatch(html, /DISK[^]*DISK/);
  assert.doesNotMatch(html, /NaN|Infinity|50%<\/span>/);
});

test("uptime and latency render when valid and are skipped otherwise", () => {
  const html = render();
  assert.match(html, /99\.98%/);
  assert.match(html, /42 ms/);
  const s = clone();
  s.services = [{ id: "a", name: "A", status: "up", checkedAt: "x", uptimePct: "high", latencyMs: -3 }];
  assert.doesNotMatch(render(s), /high|-3 ms|NaN/);
});

test("connections show from and to when present", () => {
  const html = render();
  assert.match(html, /sample-hub-a[^]*?→[^]*?Sample Edge/);
  const s = clone();
  s.connections = [{ id: "a", name: "Half", status: "up", checkedAt: "x", from: "only-from" }];
  const h = render(s);
  assert.match(h, /only-from/);
  assert.doesNotMatch(h, /→/);
});

test("detailUrl links only for https URLs", () => {
  const html = render();
  assert.match(html, /<a class="hl-link" href="https:\/\/wiki\.example\.invalid\/"/);
  for (const bad of ["javascript:alert(1)", "http://plain.example.invalid/", "data:text/html,x", "//x.example.invalid", 5, {}]) {
    const s = clone();
    s.services = [{ id: "a", name: "A", status: "up", checkedAt: "x", detailUrl: bad }];
    assert.doesNotMatch(render(s), /<a /, String(bad));
  }
});

test("XSS strings in name, detail, detailUrl, from, to and error message are escaped", () => {
  const x = '<img src=x onerror=alert(1)>"\'&';
  const s = clone();
  s.services = [{ id: "a", name: x, status: "up", checkedAt: "x", detail: x, detailUrl: `https://a.example.invalid/"><script>alert(1)</script>` }];
  s.connections = [{ id: "c", name: x, status: "up", checkedAt: "x", from: x, to: x }];
  s.source.error = { message: x, lastGoodAt: null };
  const html = render(s);
  assert.doesNotMatch(html, /<img|<script|onerror=alert\(1\)>/);
  assert.match(html, /&lt;img src=x/);
  assert.doesNotMatch(html, /href="[^"]*"><script/);
});

test("malformed input never throws and renders only whitelisted fields", () => {
  const junk = [
    {},
    { source: 5, services: [null, 1, "x", [], { name: {} }], devices: { a: 1 }, connections: [{ status: {}, name: [] }] },
    { source: { fetchedAt: 5 }, generatedAt: {}, services: "no" },
    { ...fixture, extra: "<b>", services: [{ ...fixture.services[0], secret: "TOPSECRET", id: "TOPSECRETID", checkedAt: "TOPSECRETTIME" }] },
  ];
  for (const j of junk) assert.doesNotThrow(() => renderHomelab(j, NOW));
  const html = renderHomelab(junk[3], NOW);
  assert.doesNotMatch(html, /TOPSECRET/);
  assert.doesNotThrow(() => renderHomelab(fixture, "not a date"));
  assert.doesNotThrow(() => renderHomelab(fixture));
});

test("name falls back when missing or not a string", () => {
  const s = clone();
  s.services = [{ id: "a", status: "up", checkedAt: "x" }, { id: "b", name: { x: 1 }, status: "up", checkedAt: "x" }];
  assert.match(render(s), /unnamed/);
});
