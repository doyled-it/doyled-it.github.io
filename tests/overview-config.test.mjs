import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { accessConfig } from "../lib/access-jwt.mjs";

const read = (p) => fs.readFileSync(new URL(p, import.meta.url), "utf8");
const toml = read("../wrangler.toml");
const worker = read("../worker/index.js");

test("the private namespace is bound as OVERVIEW_PRIVATE", () => {
  assert.match(toml, /binding = "OVERVIEW_PRIVATE"\s*\nid = "4a1d674f07c24d3399ad8cefdb2e3061"/);
});

test("Access vars hold real values that the Worker's validation accepts", () => {
  const team = toml.match(/^ACCESS_TEAM_DOMAIN = "([^"]*)"/m)?.[1];
  const aud = toml.match(/^ACCESS_AUD = "([^"]*)"/m)?.[1];
  assert.ok(team && aud, "both vars are set and non-empty");
  assert.deepEqual(accessConfig({ ACCESS_TEAM_DOMAIN: team, ACCESS_AUD: aud }), { teamDomain: team, aud });
});

test("the Worker runs first for /overview and everything under or beside it", () => {
  const m = toml.match(/run_worker_first = \[([^\]]*)\]/);
  assert.ok(m);
  // Wrangler rejects a pattern that another one makes redundant, so one glob covers all.
  assert.ok(m[1].includes('"/overview*"'));
  assert.doesNotMatch(m[1], /"\/overview"|"\/overview\/\*"/);
});

test("the Worker hands every request to the overview gate before anything else", () => {
  const body = worker.slice(worker.indexOf("async fetch(request, env)"));
  const first = body.split("\n").slice(1, 6).join("\n");
  assert.match(first, /handleOverview\(request, env\)/);
  assert.ok(body.indexOf("handleOverview") < body.indexOf("/api/chat"));
  assert.ok(body.indexOf("handleOverview") < body.indexOf("env.ASSETS.fetch"));
});

test("the Worker does not import the dev harness or any fixture for the overview", () => {
  assert.doesNotMatch(worker, /dev-overview|private-snapshot\.sample|helpers\/access-keys/);
});

test("the dev harness is not imported by any production module", () => {
  for (const f of fs.readdirSync(new URL("../lib/", import.meta.url))) {
    assert.doesNotMatch(read(`../lib/${f}`), /dev-overview|access-keys/, f);
  }
});

test("the overview shell holds no data, is noindex and is not linked or listed", () => {
  const shell = read("../src/overview.njk");
  assert.match(shell, /noindex: true/);
  assert.match(shell, /<!--overview-rows-->/);
  assert.match(shell, /homelab/i);
  assert.match(shell, /permalink: \/overview\/index\.html/);
  assert.match(shell, /eleventyExcludeFromCollections: true/);
  const cards = JSON.parse(read("../src/_data/cards.json"));
  assert.ok(!cards.some((c) => /overview/i.test(JSON.stringify(c))));
  const sitemap = read("../src/sitemap.njk");
  assert.doesNotMatch(sitemap, /overview/i);
  assert.doesNotMatch(read("../src/robots.txt"), /overview/i);
  const base = read("../src/_includes/base.njk");
  assert.match(base, /noindex/);
});

test("no public page or include links to the overview", () => {
  const dirs = ["../src/", "../src/_includes/", "../src/_includes/layouts/"];
  for (const d of dirs) {
    for (const f of fs.readdirSync(new URL(d, import.meta.url))) {
      if (f === "overview.njk" || !/\.(njk|md|html|json|js)$/.test(f)) continue;
      assert.doesNotMatch(read(d + f), /["'(]\/overview|doyled-it\.com\/overview/i, d + f);
    }
  }
});

test("og and twitter tags are suppressed on noindex pages but kept on public pages", () => {
  const base = read("../src/_includes/base.njk");
  const a = base.indexOf("{% if not noindex %}");
  const b = base.indexOf('<link rel="icon"', a);
  const block = base.slice(a, b);
  for (const t of ["og:title", "og:description", "og:url", "og:locale", "twitter:card"]) assert.ok(block.includes(t), t);
  if (fs.existsSync(new URL("../_site/overview/index.html", import.meta.url))) {
    const shell = read("../_site/overview/index.html");
    assert.doesNotMatch(shell, /og:|twitter:card|canonical/);
    assert.match(read("../_site/projects/index.html"), /og:locale[\s\S]*twitter:card/);
  }
});

// The private page reloads itself every 60 seconds so the homelab block stays
// current. It is a meta refresh set by the page's own front matter. Nothing
// public (and not the gate 404) may carry it.
const REFRESH = /<meta http-equiv="refresh" content="60">/;

test("only the private overview page asks for a refresh", () => {
  assert.match(read("../src/overview.njk"), /^refreshSeconds: 60$/m);
  const dirs = ["../src/", "../src/_includes/", "../src/_includes/layouts/"];
  for (const d of dirs) {
    for (const f of fs.readdirSync(new URL(d, import.meta.url))) {
      if (f === "overview.njk" || !/\.(njk|md|html)$/.test(f)) continue;
      assert.doesNotMatch(read(d + f), /refreshSeconds:/, d + f);
    }
  }
  assert.match(read("../src/_includes/base.njk"), /\{% if refreshSeconds %\}<meta http-equiv="refresh" content="\{\{ refreshSeconds \}\}">\{% endif %\}/);
});

test("built /overview carries the refresh; /projects/ does not", () => {
  const built = new URL("../_site/overview/index.html", import.meta.url);
  if (!fs.existsSync(built)) return;
  assert.match(read("../_site/overview/index.html"), REFRESH);
  for (const p of ["../_site/projects/index.html", "../_site/index.html"]) assert.doesNotMatch(read(p), /http-equiv="refresh"/i, p);
  if (fs.existsSync(new URL("../_site/404.html", import.meta.url))) assert.doesNotMatch(read("../_site/404.html"), /http-equiv="refresh"/i);
});
