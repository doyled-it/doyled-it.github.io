import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { siteLink } from "../lib/site-link.mjs";
import { esc, renderProjectRows } from "../lib/render-projects.mjs";
import { renderOverviewRows } from "../lib/render-overview.mjs";

const NOW = new Date("2026-12-14T12:00:00Z");
const load = (f) => JSON.parse(fs.readFileSync(new URL(`./fixtures/${f}`, import.meta.url), "utf8"));
const pub = load("public-snapshot.sample.json");
const priv = load("private-snapshot.sample.json");

test("siteLink renders a small link for an https homepage", () => {
  const html = siteLink({ name: "sample-planner", homepage: "https://example.org/planner" }, esc);
  assert.equal(
    html,
    '<a href="https://example.org/planner" aria-label="Website for sample-planner">[site]</a>'
  );
});

test("siteLink renders nothing when the field is missing", () => {
  assert.equal(siteLink({ name: "x" }, esc), "");
});

for (const [label, value] of [
  ["http", "http://example.org/"],
  ["javascript", "javascript:alert(1)"],
  ["data", "data:text/html,<b>x</b>"],
  ["userinfo", "https://user:pw@example.org/"],
  ["username only", "https://user@example.org/"],
  ["not a URL", "example.org"],
  ["empty string", ""],
  ["number", 42],
  ["object", { href: "https://example.org/" }],
  ["array", ["https://example.org/"]],
  ["null", null],
]) {
  test(`siteLink renders nothing for a hostile or invalid value: ${label}`, () => {
    assert.equal(siteLink({ name: "x", homepage: value }, esc), "");
  });
}

test("siteLink escapes the href so a double quote cannot break out of the attribute", () => {
  const html = siteLink({ name: "x", homepage: 'https://example.org/a"onmouseover="alert(1)' }, esc);
  assert.doesNotMatch(html, /"onmouseover=/);
  assert.match(html, /^<a href="[^"]*"/);
  assert.equal((html.match(/"/g) || []).length, 4);
});

test("siteLink escapes the project name in the aria-label", () => {
  const html = siteLink({ name: '<b>"x"</b>', homepage: "https://example.org/" }, esc);
  assert.match(html, /aria-label="Website for &lt;b&gt;&quot;x&quot;&lt;\/b&gt;"/);
});

test("the public renderer shows the site link only on rows with a homepage", () => {
  const html = renderProjectRows(pub, NOW);
  const withLink = pub.projects.filter((p) => p.homepage);
  assert.ok(withLink.length >= 1 && withLink.length < pub.projects.length);
  for (const p of withLink) assert.ok(html.includes(`<a href="${p.homepage}" aria-label="Website for ${p.name}">[site]</a>`), p.name);
  assert.equal((html.match(/>\[site\]</g) || []).length, withLink.length);
  assert.match(html, /<span class="pj-links"><a href="[^"]+">\[repo\]<\/a>[^<]*<a href="[^"]+">\[roadmap\]<\/a> <a href="https:\/\/example\.org\/planner"/);
});

test("the private renderer shows the site link only on rows with a homepage", () => {
  const html = renderOverviewRows(priv, NOW);
  const withLink = priv.projects.filter((p) => p.homepage);
  assert.ok(withLink.length >= 1 && withLink.length < priv.projects.length);
  for (const p of withLink) assert.ok(html.includes(`<a href="${p.homepage}" aria-label="Website for ${p.name}">[site]</a>`), p.name);
  assert.equal((html.match(/>\[site\]</g) || []).length, withLink.length);
});

test("both renderers drop hostile homepage values on every row", () => {
  const bad = ["http://example.org/", "javascript:alert(1)", "https://u:p@example.org/", "", 7];
  for (const [snap, render] of [[pub, renderProjectRows], [priv, renderOverviewRows]]) {
    const s = structuredClone(snap);
    s.projects.forEach((p, i) => { p.homepage = bad[i % bad.length]; });
    const html = render(s, NOW);
    assert.doesNotMatch(html, /\[site\]/);
    assert.doesNotMatch(html, /javascript:/);
  }
});

test("a row without homepage renders exactly as it did before the field existed", () => {
  const s = structuredClone(pub);
  for (const p of s.projects) delete p.homepage;
  assert.doesNotMatch(renderProjectRows(s, NOW), /Website for/);
  const t = structuredClone(priv);
  for (const p of t.projects) delete p.homepage;
  assert.doesNotMatch(renderOverviewRows(t, NOW), /Website for/);
});

test("a roadmap-only row in the private page also gets the site link", () => {
  const s = { ...priv, projects: [{ name: "sample-idea", roadmapOnly: true, homepage: "https://example.org/idea" }] };
  assert.match(renderOverviewRows(s, NOW), /<span class="pj-links"><a href="https:\/\/example\.org\/idea" aria-label="Website for sample-idea">\[site\]<\/a><\/span>/);
});
