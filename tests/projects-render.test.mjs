import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { renderProjectRows, ageLabel, hoursAgoLabel } from "../lib/render-projects.mjs";

const fixture = JSON.parse(fs.readFileSync(new URL("./fixtures/public-snapshot.sample.json", import.meta.url), "utf8"));
const NOW = new Date("2026-12-14T12:00:00Z");
const clone = () => structuredClone(fixture);

test("ageLabel gives today, Nd ago, and nothing for bad input", () => {
  assert.equal(ageLabel("2026-12-14T08:00:00Z", NOW), "today");
  assert.equal(ageLabel("2026-12-12T09:00:00Z", NOW), "2d ago");
  assert.equal(ageLabel(undefined, NOW), "");
  assert.equal(ageLabel("nope", NOW), "");
});

test("hoursAgoLabel rounds to hours, then days", () => {
  assert.equal(hoursAgoLabel("2026-12-14T09:00:00Z", NOW), "updated 3 h ago");
  assert.equal(hoursAgoLabel("2026-12-14T11:59:00Z", NOW), "updated under 1 h ago");
  assert.equal(hoursAgoLabel("2026-12-10T12:00:00Z", NOW), "updated 4 d ago");
  assert.equal(hoursAgoLabel(null, NOW), "update time unknown");
});

test("rows are grouped by section in first-seen order with sprites", () => {
  const html = renderProjectRows(fixture, NOW);
  const heads = [...html.matchAll(/<h3>(.*?)<\/h3>/g)].map((m) => m[1]);
  assert.deepEqual(heads, ["Projects with roadmaps", "Tools &amp; AI", "Home &amp; hardware"]);
  assert.match(html, /sprites\/projects\/janus\.png/);
  assert.match(html, /sprites\/projects\/tools-ai\.png/);
  assert.match(html, /projects-section-icon glyph/);
});

test("a plain row shows name link, badge, description, release, commit age, CI and repo link", () => {
  const html = renderProjectRows(fixture, NOW);
  assert.match(html, /<a class="pj-name" href="https:\/\/github\.com\/example-org\/sample-tool"><strong>sample-tool<\/strong><\/a>/);
  assert.match(html, /<span class="badge public">public<\/span>/);
  assert.match(html, /A small invented command line tool\./);
  assert.match(html, /v1\.4\.1 <span class="sub">2026-11-05<\/span>/);
  assert.match(html, /today/);
  assert.match(html, /<span class="dot none"><\/span>no CI/);
  assert.match(html, /<a href="https:\/\/github\.com\/example-org\/sample-tool">\[repo\]<\/a>/);
});

test("codeberg host builds the repo link on codeberg", () => {
  const html = renderProjectRows(fixture, NOW);
  assert.match(html, /<a href="https:\/\/codeberg\.org\/example-org\/sample-mapper">\[repo\]<\/a>/);
});

test("roadmap block renders only when the snapshot carries it", () => {
  const html = renderProjectRows(fixture, NOW);
  assert.equal((html.match(/class="rm"/g) || []).length, 2);
  assert.match(html, /<span class="ver">v4<\/span>/);
  assert.match(html, /<span class="ver">v2<\/span>/);
  assert.match(html, /aria-label="22 of 43 issues done"><i style="width:51%">/);
  assert.match(html, /22\/43 issues done/);
  assert.match(html, /Sample epic/);
  assert.match(html, /2 in progress/);
  assert.match(html, /<span class="pill bl">2 blocked<\/span>/);
  assert.match(html, /<span class="pill z">0 blocked<\/span>/);
  assert.match(html, /2026-12-14<\/span> Sample milestone reached/);
  assert.match(html, /\[roadmap\]/);
});

test("a null latestTimeline omits the latest line", () => {
  const html = renderProjectRows(fixture, NOW);
  const mapper = html.split("<strong>sample-mapper</strong>")[1].split("</li>")[0];
  assert.doesNotMatch(mapper, /class="k">latest/);
});

test("zero issuesTotal does not divide by zero", () => {
  const s = clone();
  s.projects[0].roadmap.issuesTotal = 0;
  s.projects[0].roadmap.issuesDone = 0;
  assert.match(renderProjectRows(s, NOW), /<i style="width:0%">/);
});

test("html in snapshot text is escaped", () => {
  const s = clone();
  s.projects[2].description = '<img src=x onerror="alert(1)">';
  s.projects[2].name = "<b>x</b>";
  const html = renderProjectRows(s, NOW);
  assert.doesNotMatch(html, /<img src=x/);
  assert.doesNotMatch(html, /<b>x<\/b>/);
  assert.match(html, /&lt;img src=x/);
});

test("non-http urls are not linked", () => {
  const s = clone();
  s.projects[2].url = "javascript:alert(1)";
  s.projects[2].roadmapUrl = "javascript:alert(1)";
  assert.doesNotMatch(renderProjectRows(s, NOW), /javascript:/);
});

test("an unsafe sprite name falls back to the glyph", () => {
  const s = clone();
  s.projects[2].sprite = "../../x";
  assert.doesNotMatch(renderProjectRows(s, NOW), /\.\.\/\.\.\/x/);
});

test("a source with an error marks its projects stale with age from lastGoodAt", () => {
  const s = clone();
  s.sources.codeberg = { fetchedAt: "2026-12-14T12:00:00Z", error: { lastGoodAt: "2026-12-14T07:00:00Z" } };
  const html = renderProjectRows(s, NOW);
  assert.match(html, /<span class="stale">stale<\/span>/);
  assert.match(html, /updated 5 h ago/);
  const mapper = html.split("<strong>sample-mapper</strong>")[1].split("</li>")[0];
  assert.match(mapper, /class="stale"/);
  const tool = html.split("<strong>sample-tool</strong>")[1].split("</li>")[0];
  assert.doesNotMatch(tool, /stale/);
});

test("an errored source with no lastGoodAt still renders a marker", () => {
  const s = clone();
  s.sources.github = { fetchedAt: "2026-12-14T12:00:00Z", error: { lastGoodAt: null } };
  assert.match(renderProjectRows(s, NOW), /update time unknown/);
});

test("empty, missing or malformed snapshots give a plain message", () => {
  for (const bad of [null, undefined, {}, { projects: [] }, { projects: "x" }, 42]) {
    const html = renderProjectRows(bad, NOW);
    assert.match(html, /class="projects-empty"/);
    assert.match(html, /unavailable/);
  }
});

test("an off-schema ci.status falls back to CI unknown instead of throwing", () => {
  for (const status of ["constructor", "__proto__", "toString", "hasOwnProperty", "nope"]) {
    const s = clone();
    s.projects[0].ci = { status };
    const html = renderProjectRows(s, NOW);
    assert.match(html, /CI unknown/);
  }
});
