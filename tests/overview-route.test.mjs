import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { handleOverview, SHELL_START, SHELL_END, HOMELAB_START, HOMELAB_END, MISS_PATH } from "../lib/overview-route.mjs";
import { loadPrivateSnapshot } from "../lib/private-snapshot.mjs";
import { createJwksCache } from "../lib/access-jwt.mjs";
import { TEAM, AUD, makeKey, claims, signToken, hs256Token, unsignedToken, certsDouble, kvDouble } from "./helpers/access-keys.mjs";

const fixture = JSON.parse(fs.readFileSync(new URL("./fixtures/private-snapshot.sample.json", import.meta.url), "utf8"));
const homelab = JSON.parse(fs.readFileSync(new URL("./fixtures/homelab-snapshot.sample.json", import.meta.url), "utf8"));
// The route tests run at a fixed NOW far from the fixture's dates, so move the report to 2 minutes before it.
homelab.source.fetchedAt = homelab.generatedAt = new Date(1_800_000_000_000 - 120_000).toISOString();

// A KV double that answers per key, like the real namespace, and records reads.
function keyedKv(values, { throwOn = [] } = {}) {
  const calls = [];
  return {
    calls,
    async get(key, ...rest) {
      calls.push(["get", key, ...rest]);
      if (throwOn.includes(key)) throw new Error("kv down");
      return Object.hasOwn(values, key) ? values[key] : null;
    },
  };
}
const NOW = 1_800_000_000_000;
const nowSec = NOW / 1000;
const shell = `<html><body><div id="overview-rows">${SHELL_START}<p class="projects-empty">fallback</p>${SHELL_END}</div><div id="homelab-rows">${HOMELAB_START}${HOMELAB_END}</div></body></html>`;

// What the platform's generic asset 404 looks like (invented but realistic).
function realistic404() {
  return new Response("<!doctype html><title>404 Not Found</title><h1>Not Found</h1>", {
    status: 404,
    headers: { "content-type": "text/html; charset=utf-8", "cache-control": "public, max-age=0, must-revalidate", "x-asset-miss": "1" },
  });
}

function fixtureEnv(over = {}) {
  const priv = keyedKv({ private: fixture, homelab });
  const other = kvDouble(null);
  const assetCalls = [];
  const ASSETS = {
    fetch: async (req) => {
      assetCalls.push(new URL(req.url).pathname);
      if (assetCalls.at(-1) !== "/overview/") return realistic404();
      return new Response(shell, { status: 200, headers: { "content-type": "text/html; charset=utf-8", etag: '"abc"', "last-modified": "x", "access-control-allow-origin": "*", "cache-control": "public, max-age=600" } });
    },
  };
  const env = { ACCESS_TEAM_DOMAIN: TEAM, ACCESS_AUD: AUD, OVERVIEW_PRIVATE: priv, OVERVIEW_PUBLIC: other, RATE_LIMIT: other, ASSETS, ...over };
  return { env, priv, other, assetCalls };
}
async function rig() {
  const key = await makeKey("kid-1");
  const fetchCerts = certsDouble([key]);
  const cache = createJwksCache({ fetchCerts, now: () => NOW });
  const deps = { cache, now: () => NOW };
  const good = await signToken(key, claims({}, nowSec));
  return { key, fetchCerts, deps, good };
}
const get = (path, token, method = "GET", extra = {}) =>
  new Request(`https://example.test${path}`, { method, headers: token === undefined ? extra : { "Cf-Access-Jwt-Assertion": token, ...extra } });

async function snapshotOf(res) {
  return { status: res.status, body: await res.text(), headers: [...res.headers].sort() };
}

test("non-overview paths are not handled", async () => {
  const { env } = fixtureEnv();
  assert.equal(await handleOverview(get("/projects/"), env, {}), null);
  assert.equal(await handleOverview(get("/"), env, {}), null);
});

test("a valid token gets the page with the private headers", async () => {
  const { env, priv, assetCalls } = fixtureEnv();
  const { deps, good } = await rig();
  const res = await handleOverview(get("/overview/", good), env, deps);
  assert.equal(res.status, 200);
  const html = await res.text();
  assert.match(html, /sample-planner/);
  assert.doesNotMatch(html, /fallback/);
  assert.doesNotMatch(html, /homelab-slot/);
  assert.match(html, /Sample Wiki/);
  assert.equal(res.headers.get("cache-control"), "private, no-store");
  assert.equal(res.headers.get("x-robots-tag"), "noindex, nofollow");
  assert.equal(res.headers.get("access-control-allow-origin"), null);
  assert.equal(res.headers.get("etag"), null);
  assert.equal(res.headers.get("last-modified"), null);
  assert.match(res.headers.get("content-type"), /text\/html/);
  assert.deepEqual(priv.calls, [["get", "private", "json"], ["get", "homelab", "json"]]);
  assert.deepEqual(assetCalls, ["/overview/"]);
});

async function page(env) {
  const { deps, good } = await rig();
  const res = await handleOverview(get("/overview/", good), env, deps);
  return { res, html: await res.text() };
}

test("homelab missing: projects rows stay and the block says not reporting, not a gap", async () => {
  const { env } = fixtureEnv({ OVERVIEW_PRIVATE: keyedKv({ private: fixture }) });
  const { res, html } = await page(env);
  assert.equal(res.status, 200);
  assert.match(html, /sample-planner/);
  assert.match(html, /Homelab checker not reporting/);
  assert.doesNotMatch(html, /Sample Wiki/);
  assert.match(html, new RegExp(`${HOMELAB_START}<section`));
});

test("homelab KV throws: projects rows unaffected, block says not reporting", async () => {
  const { env } = fixtureEnv({ OVERVIEW_PRIVATE: keyedKv({ private: fixture, homelab }, { throwOn: ["homelab"] }) });
  const { res, html } = await page(env);
  assert.equal(res.status, 200);
  assert.match(html, /sample-planner/);
  assert.match(html, /Homelab checker not reporting/);
});

test("projects missing but homelab present: homelab renders, projects keep the fallback", async () => {
  const { env } = fixtureEnv({ OVERVIEW_PRIVATE: keyedKv({ homelab }) });
  const { res, html } = await page(env);
  assert.equal(res.status, 200);
  assert.match(html, /Sample Wiki/);
  assert.match(html, /fallback/);
});

test("projects KV throws: homelab still renders", async () => {
  const { env } = fixtureEnv({ OVERVIEW_PRIVATE: keyedKv({ private: fixture, homelab }, { throwOn: ["private"] }) });
  const { html } = await page(env);
  assert.match(html, /Sample Wiki/);
  assert.match(html, /fallback/);
});

test("a shell without homelab markers still serves the projects rows", async () => {
  const { env } = fixtureEnv();
  env.ASSETS = {
    fetch: async () => new Response(`<div>${SHELL_START}x${SHELL_END}</div>`, { status: 200, headers: { "content-type": "text/html" } }),
  };
  const { res, html } = await page(env);
  assert.equal(res.status, 200);
  assert.match(html, /sample-planner/);
});

test("no CORS headers and no preflight handling", async () => {
  const { env } = fixtureEnv();
  const { deps, good } = await rig();
  const res = await handleOverview(get("/overview", good, "GET", { origin: "https://evil.test" }), env, deps);
  assert.equal([...res.headers.keys()].filter((h) => h.startsWith("access-control-")).length, 0);
  const pre = await handleOverview(get("/overview", good, "OPTIONS", { origin: "https://evil.test", "access-control-request-method": "GET" }), env, deps);
  assert.equal([...pre.headers.keys()].filter((h) => h.startsWith("access-control-")).length, 0);
});

test("HEAD returns the headers and no body, other methods get 405 after verification", async () => {
  const { env } = fixtureEnv();
  const { deps, good } = await rig();
  const head = await handleOverview(get("/overview/", good, "HEAD"), env, deps);
  assert.equal(head.status, 200);
  assert.equal(await head.text(), "");
  assert.equal(head.headers.get("cache-control"), "private, no-store");
  for (const m of ["POST", "PUT", "DELETE", "PATCH", "OPTIONS"]) {
    const res = await handleOverview(get("/overview/", good, m), env, deps);
    assert.equal(res.status, 405, m);
    assert.equal(res.headers.get("allow"), "GET, HEAD");
    assert.equal(res.headers.get("cache-control"), "private, no-store");
  }
});

test("unauthenticated non-GET methods are the same plain 404, not 405", async () => {
  const { env } = fixtureEnv();
  const { deps } = await rig();
  const base = await snapshotOf(await handleOverview(get("/overview/", undefined), env, deps));
  for (const m of ["POST", "PUT", "DELETE", "OPTIONS", "HEAD"]) {
    const res = await handleOverview(get("/overview/", undefined, m), env, deps);
    const s = await snapshotOf(res);
    assert.equal(s.status, 404, m);
    if (m !== "HEAD") assert.deepEqual(s, base, m);
  }
});

test("paths under /overview other than the page are 404 even when verified", async () => {
  const { env } = fixtureEnv();
  const { deps, good } = await rig();
  for (const p of ["/overview/index.html", "/overview/data", "/overview/x/y", "/overview.html"]) {
    const res = await handleOverview(get(p, good), env, deps);
    assert.equal(res.status, 404, p);
  }
});

test("every page spelling serves the same page when verified", async () => {
  const { env } = fixtureEnv();
  const { deps, good } = await rig();
  for (const p of ["/overview", "/overview/", "/Overview/", "//overview//", "/overview%2F"]) {
    const res = await handleOverview(get(p, good), env, deps);
    assert.equal(res.status, 200, p);
  }
});

async function failureCases() {
  const { key, deps, good, fetchCerts } = await rig();
  const other = await makeKey("kid-1");
  const spki = new Uint8Array(await crypto.subtle.exportKey("spki", key.publicKey));
  const cases = {
    missing: undefined,
    empty: "",
    malformed: "not.a.jwt",
    garbage: "%%%",
    expired: await signToken(key, claims({ exp: nowSec - 3600 }, nowSec)),
    notYetValid: await signToken(key, claims({ nbf: nowSec + 3600 }, nowSec)),
    wrongAud: await signToken(key, claims({ aud: ["b".repeat(64)] }, nowSec)),
    wrongIss: await signToken(key, claims({ iss: "https://evil.cloudflareaccess.com" }, nowSec)),
    algNone: unsignedToken(claims({}, nowSec)),
    hs256: await hs256Token(spki, claims({}, nowSec)),
    otherKey: await signToken(other, claims({}, nowSec)),
    unknownKid: await signToken({ ...key, kid: "nope" }, claims({}, nowSec)),
    oversized: await signToken(key, claims({ pad: "x".repeat(20000) }, nowSec)),
  };
  return { cases, deps, good, fetchCerts };
}

test("every failure is the same 404 with identical body and headers, and no KV is touched", async () => {
  const { cases, deps } = await failureCases();
  const paths = ["/overview", "/overview/", "/overview/index.html", "/OVERVIEW/", "/overview/%2e%2e/overview"];
  let reference = null;
  for (const [name, token] of Object.entries(cases)) {
    for (const path of paths) {
      const { env, priv, other, assetCalls } = fixtureEnv();
      const res = await handleOverview(get(path, token), env, deps);
      const snap = await snapshotOf(res);
      assert.equal(snap.status, 404, `${name} ${path}`);
      assert.equal(res.headers.get("cache-control"), "public, max-age=0, must-revalidate");
      reference ??= snap;
      assert.deepEqual(snap, reference, `${name} ${path}`);
      assert.equal(priv.calls.length, 0, `private KV read on ${name} ${path}`);
      assert.equal(other.calls.length, 0, `other KV touched on ${name} ${path}`);
      assert.deepEqual(assetCalls, [MISS_PATH], `only the fixed miss path may be fetched on ${name} ${path}`);
    }
  }
  assert.match(reference.body, /404 Not Found/);
});

test("certs fetch failure and bad vars give the same 404 and zero KV and asset reads", async () => {
  const { deps, good, fetchCerts } = await rig();
  const ref = await snapshotOf(await handleOverview(get("/overview/", undefined), fixtureEnv().env, deps));
  fetchCerts.state.fail = true;
  const f = fixtureEnv();
  const res = await handleOverview(get("/overview/", good), f.env, { ...deps, cache: createJwksCache({ fetchCerts, now: () => NOW }) });
  assert.deepEqual(await snapshotOf(res), ref);
  assert.equal(f.priv.calls.length + f.other.calls.length, 0);
  assert.deepEqual(f.assetCalls, [MISS_PATH]);
  for (const vars of [{ ACCESS_TEAM_DOMAIN: "", ACCESS_AUD: "" }, { ACCESS_TEAM_DOMAIN: "REPLACE_ME", ACCESS_AUD: "REPLACE_ME" }, { ACCESS_TEAM_DOMAIN: undefined, ACCESS_AUD: undefined }]) {
    const g = fixtureEnv(vars);
    const r = await handleOverview(get("/overview/", good), g.env, deps);
    assert.deepEqual(await snapshotOf(r), ref);
    assert.equal(g.priv.calls.length + g.other.calls.length, 0);
    assert.deepEqual(g.assetCalls, [MISS_PATH]);
  }
});

test("a verification that throws is a plain 404", async () => {
  const { env, priv } = fixtureEnv();
  const cache = { getKey: async () => { throw new Error("boom"); } };
  const { good } = await rig();
  const res = await handleOverview(get("/overview/", good), env, { cache, now: () => NOW });
  assert.equal(res.status, 404);
  assert.equal(priv.calls.length, 0);
});

test("after verification a KV failure shows the plain unavailable message, not a 500", async () => {
  const { deps, good } = await rig();
  const { env } = fixtureEnv({ OVERVIEW_PRIVATE: { get: async () => { throw new Error("kv down"); } } });
  const res = await handleOverview(get("/overview/", good), env, deps);
  assert.equal(res.status, 200);
  assert.match(await res.text(), /fallback/);
  assert.equal(res.headers.get("cache-control"), "private, no-store");
});

test("missing binding, bad schema version and wrong kind all fall back to the shell message", async () => {
  const { deps, good } = await rig();
  for (const over of [{ OVERVIEW_PRIVATE: undefined }, { OVERVIEW_PRIVATE: kvDouble({ ...fixture, schemaVersion: 2 }) }, { OVERVIEW_PRIVATE: kvDouble({ ...fixture, kind: "public" }) }, { OVERVIEW_PRIVATE: kvDouble(null) }]) {
    const { env } = fixtureEnv(over);
    const res = await handleOverview(get("/overview/", good), env, deps);
    assert.equal(res.status, 200);
    assert.match(await res.text(), /fallback/);
  }
});

test("a render exception keeps the shell message", async () => {
  const { deps, good } = await rig();
  const bad = { schemaVersion: 1, kind: "private", projects: [{ name: "x", get roadmap() { throw new Error("boom"); } }] };
  const { env } = fixtureEnv({ OVERVIEW_PRIVATE: kvDouble(bad) });
  const res = await handleOverview(get("/overview/", good), env, deps);
  assert.equal(res.status, 200);
  assert.match(await res.text(), /fallback/);
});

test("a failed shell fetch after verification is a plain 503 with the private headers", async () => {
  const { deps, good } = await rig();
  const { env } = fixtureEnv({ ASSETS: { fetch: async () => new Response("no", { status: 404 }) } });
  const res = await handleOverview(get("/overview/", good), env, deps);
  assert.equal(res.status, 503);
  assert.equal(res.headers.get("cache-control"), "private, no-store");
});

test("the response never goes through the edge cache", () => {
  for (const f of ["../lib/overview-route.mjs", "../lib/private-snapshot.mjs", "../lib/access-jwt.mjs"]) {
    const src = fs.readFileSync(new URL(f, import.meta.url), "utf8");
    assert.doesNotMatch(src, /caches\.default|caches\.open|cf:\s*\{[^}]*cache/);
  }
});

test("there is no fixture or dev switch in the production code path", () => {
  for (const f of ["../lib/overview-route.mjs", "../lib/private-snapshot.mjs", "../lib/access-jwt.mjs", "../lib/overview-path.mjs", "../lib/render-overview.mjs"]) {
    const src = fs.readFileSync(new URL(f, import.meta.url), "utf8");
    assert.doesNotMatch(src, /SNAPSHOT_SOURCE|fixture|bypass|DEV_|NODE_ENV|searchParams|\.cookie/i, f);
  }
});

test("loadPrivateSnapshot validates kind and version and swallows KV errors", async () => {
  assert.equal(await loadPrivateSnapshot({}), null);
  assert.equal(await loadPrivateSnapshot({ OVERVIEW_PRIVATE: { get: async () => { throw new Error("x"); } } }), null);
  assert.equal(await loadPrivateSnapshot({ OVERVIEW_PRIVATE: kvDouble({ ...fixture, kind: "public" }) }), null);
  assert.deepEqual(await loadPrivateSnapshot({ OVERVIEW_PRIVATE: kvDouble(fixture) }), fixture);
});

test("the gate 404 is byte-identical to the generic 404 of an ungated missing path", async () => {
  const { cases, deps } = await failureCases();
  const generic = fixtureEnv();
  const ref = await snapshotOf(await generic.env.ASSETS.fetch(new Request("https://example.test/overviewer")));
  assert.equal(await handleOverview(get("/overviewer", undefined), generic.env, deps), null);
  for (const [name, token] of Object.entries(cases)) {
    for (const path of ["/overview", "/overview/", "/overview/x", "/overview.html"]) {
      const { env } = fixtureEnv();
      assert.deepEqual(await snapshotOf(await handleOverview(get(path, token), env, deps)), ref, `${name} ${path}`);
    }
  }
});

test("only the fixed miss path reaches ASSETS on failure: no original path, query or headers", async () => {
  const { deps } = await rig();
  const seen = [];
  const { env } = fixtureEnv({ ASSETS: { fetch: async (req) => { seen.push([req.url, req.method, [...req.headers.keys()]]); return realistic404(); } } });
  await handleOverview(get("/overview/secret?a=b", "junk", "GET", { cookie: "x=1", "x-secret": "1" }), env, deps);
  assert.equal(seen.length, 1);
  assert.equal(new URL(seen[0][0]).pathname, MISS_PATH);
  assert.equal(new URL(seen[0][0]).search, "");
  assert.equal(seen[0][1], "GET");
  assert.ok(!seen[0][2].includes("cookie") && !seen[0][2].includes("x-secret") && !seen[0][2].includes("cf-access-jwt-assertion"));
});

test("if ASSETS throws or does not return a 404, every failure is the same plain 404", async () => {
  const { deps } = await rig();
  const variants = [
    { fetch: async () => { throw new Error("boom"); } },
    { fetch: async () => new Response("shell", { status: 200 }) },
    { fetch: async () => new Response(null, { status: 307, headers: { location: "/overview/" } }) },
  ];
  let ref = null;
  for (const ASSETS of variants) {
    for (const token of [undefined, "junk"]) {
      const { env, priv } = fixtureEnv({ ASSETS });
      const res = await handleOverview(get("/overview/", token), env, deps);
      const snap = await snapshotOf(res);
      assert.equal(snap.status, 404);
      assert.doesNotMatch(snap.body, /shell/);
      ref ??= snap;
      assert.deepEqual(snap, ref);
      assert.equal(priv.calls.length, 0);
    }
  }
});

test("the fixed miss path is outside /overview and no such file exists in src or _site", () => {
  assert.ok(MISS_PATH.startsWith("/.well-known/"));
  assert.doesNotMatch(MISS_PATH, /overview/i);
  const rel = MISS_PATH.slice(1);
  for (const root of ["../src/", "../_site/"]) {
    assert.equal(fs.existsSync(new URL(root + rel, import.meta.url)), false, root);
  }
});

test("the gate 404 carries no refresh and equals the site 404 byte for byte", async () => {
  const { env } = fixtureEnv();
  const { deps } = await rig();
  const res = await handleOverview(get("/overview/"), env, deps);
  assert.equal(res.status, 404);
  const site = await realistic404().text();
  assert.equal(await res.text(), site);
  assert.doesNotMatch(site, /http-equiv="refresh"/i);
});
