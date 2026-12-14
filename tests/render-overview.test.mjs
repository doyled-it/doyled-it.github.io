import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { renderOverviewRows, EMPTY_OVERVIEW_HTML } from "../lib/render-overview.mjs";

const fixture = JSON.parse(fs.readFileSync(new URL("./fixtures/private-snapshot.sample.json", import.meta.url), "utf8"));
const NOW = new Date("2026-12-14T12:00:00Z");
const clone = () => structuredClone(fixture);
const render = (s = fixture) => renderOverviewRows(s, NOW);

test("summary strip counts projects, roadmaps, blocked projects and unhealthy sources", () => {
  const html = render();
  assert.match(html, /<b>5<\/b><span>projects<\/span>/);
  assert.match(html, /<b>3<\/b><span>with roadmaps<\/span>/);
  assert.match(html, /<b>1<\/b><span>projects with blocked issues<\/span>/);
  assert.match(html, /<b>1<\/b><span>sources stale or unavailable<\/span>/);
});

test("alert styling only when there is something to flag", () => {
  const calm = clone();
  calm.projects[1].roadmap.currentEpic.blocked = 0;
  delete calm.sources.roadmaps;
  const html = render(calm);
  assert.doesNotMatch(html, /ov-stat alert/);
  assert.match(render(), /ov-stat alert/);
});

test("projects are grouped by section in snapshot order with all rows", () => {
  const html = render();
  assert.ok(html.indexOf("Projects with roadmaps") < html.indexOf("Tools and AI"));
  for (const n of ["sample-planner", "sample-vault", "sample-ledger", "sample-codeberg-tool", "sample-notes"]) assert.match(html, new RegExp(n));
  assert.equal((html.match(/<li class="pj/g) || []).length, 5);
});

test("private rows get a private badge, public rows a public badge", () => {
  const html = render();
  assert.match(html, /<span class="badge private">private<\/span>/);
  assert.match(html, /<span class="badge public">public<\/span>/);
});

test("roadmap-only rows have no repo link, but show related repos", () => {
  const html = render();
  const row = html.split('<li class="pj').find((r) => r.includes("sample-ledger</strong>"));
  assert.ok(row);
  assert.doesNotMatch(row, /\[repo\]/);
  assert.doesNotMatch(row, /<a class="pj-name"/);
  assert.match(row, /roadmap only/);
  assert.match(row, /href="https:\/\/github.com\/example-org\/sample-ledger-api"/);
  assert.match(row, /example-org\/sample-ledger-ui/);
  assert.match(row, /roadmap<\/span> <span class="ver">v1/);
});

test("roadmap block shows version, bar, epic pills and latest entry", () => {
  const html = render();
  assert.match(html, /v4/);
  assert.match(html, /22\/43 issues done/);
  assert.match(html, /style="width:51%"/);
  assert.match(html, /2 blocked/);
  assert.match(html, /Sample milestone reached/);
});

test("a stale source marks its projects and the source list, with escaped message", () => {
  const s = clone();
  s.sources.github.error = { message: "<b>rate limited</b>", lastGoodAt: "2026-12-14T06:00:00Z" };
  const html = render(s);
  assert.match(html, /class="stale">stale<\/span>/);
  assert.match(html, /updated 6 h ago/);
  assert.match(html, /&lt;b&gt;rate limited&lt;\/b&gt;/);
  assert.doesNotMatch(html, /<b>rate limited/);
  assert.match(html, /<b>2<\/b><span>sources stale or unavailable<\/span>/);
});

test("an unavailable source shows its escaped note", () => {
  const s = clone();
  s.sources.roadmaps.note = "<script>x</script>";
  const html = render(s);
  assert.match(html, /unavailable/);
  assert.match(html, /&lt;script&gt;x&lt;\/script&gt;/);
  assert.doesNotMatch(html, /<script>x/);
});

test("a stale source with no lastGoodAt says the time is unknown", () => {
  const s = clone();
  s.sources.codeberg.error = { lastGoodAt: null };
  assert.match(render(s), /update time unknown/);
});

test("all snapshot text is escaped", () => {
  const s = clone();
  const p = s.projects[0];
  p.name = '<img src=x onerror=alert(1)>';
  p.description = '"><script>alert(2)</script>';
  p.section = "<i>sec</i>";
  p.roadmap.currentEpic.name = "<u>epic</u>";
  p.roadmap.latestTimeline.title = "<s>t</s>";
  p.roadmap.version = "<v>";
  p.latestRelease = { name: "<r>", date: "<d>" };
  s.projects[2].relatedRepos[0].repo = "<rr>";
  s.sources["<src>"] = { fetchedAt: "2026-12-14T12:00:00Z" };
  const html = render(s);
  for (const bad of ["<img src=x", "<script>alert", "<i>sec", "<u>epic", "<s>t", "<v>", "<r>", "<rr>", "<src>"]) {
    assert.ok(!html.includes(bad), `unescaped ${bad}`);
  }
});

test("only http(s) urls become links", () => {
  const s = clone();
  s.projects[0].url = "javascript:alert(1)";
  s.projects[0].repo = "not a repo";
  s.projects[0].roadmapUrl = "data:text/html,x";
  s.projects[0].ci = { status: "passing", url: "javascript:alert(3)" };
  s.projects[2].relatedRepos = [{ repo: "evil", url: "javascript:alert(4)" }, { repo: "ok", url: "https://github.com/example-org/ok" }];
  const html = render(s);
  assert.doesNotMatch(html, /javascript:/i);
  assert.doesNotMatch(html, /data:text/i);
  assert.match(html, /https:\/\/github.com\/example-org\/ok/);
});

test("a long unbroken name renders as one escaped name element", () => {
  const s = clone();
  s.projects[0].name = "x".repeat(300);
  assert.match(render(s), /x{300}/);
});

test("ci status lookup is guarded against prototype keys", () => {
  const s = clone();
  s.projects[0].ci = { status: "__proto__" };
  s.projects[1].ci = { status: "constructor" };
  assert.doesNotThrow(() => render(s));
  assert.match(render(s), /CI unknown/);
});

test("odd source and project shapes never throw", () => {
  const cases = [
    { ...fixture, sources: null },
    { ...fixture, sources: [] },
    { ...fixture, sources: { github: null, x: 5, y: { error: 5 }, z: { error: { lastGoodAt: 7 } } } },
    { ...fixture, projects: [null, 4, "x", {}, { name: "" }, { name: "ok", roadmap: 5 }, { name: "ok2", roadmap: { issuesDone: "a" } }] },
    { ...fixture, projects: [{ name: "r", roadmapOnly: true, relatedRepos: "no" }, { name: "r2", roadmapOnly: true, relatedRepos: [null, 4, {}] }] },
  ];
  for (const c of cases) assert.doesNotThrow(() => render(c));
});

test("empty, null and invalid snapshots render a plain message", () => {
  assert.equal(renderOverviewRows(null, NOW), EMPTY_OVERVIEW_HTML);
  assert.equal(renderOverviewRows({}, NOW), EMPTY_OVERVIEW_HTML);
  assert.equal(renderOverviewRows({ ...fixture, projects: "x" }, NOW), EMPTY_OVERVIEW_HTML);
  const empty = renderOverviewRows({ ...fixture, projects: [] }, NOW);
  assert.match(empty, /<b>0<\/b><span>projects<\/span>/);
  assert.match(empty, /no projects/i);
});

test("the render is identical for the same input and carries no private-looking fixture leaks", () => {
  assert.equal(render(), render());
  assert.doesNotMatch(render(), /@|Bearer|token/i);
});
