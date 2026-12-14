import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { handleOverview, SHELL_START, SHELL_END } from "../lib/overview-route.mjs";
import { loadPrivateSnapshot } from "../lib/private-snapshot.mjs";
import { createJwksCache } from "../lib/access-jwt.mjs";
import { TEAM, AUD, makeKey, claims, signToken, hs256Token, unsignedToken, certsDouble, kvDouble } from "./helpers/access-keys.mjs";

const fixture = JSON.parse(fs.readFileSync(new URL("./fixtures/private-snapshot.sample.json", import.meta.url), "utf8"));
const NOW = 1_800_000_000_000;
const nowSec = NOW / 1000;
const shell = `<html><body><div id="overview-rows">${SHELL_START}<p class="projects-empty">fallback</p>${SHELL_END}</div><!-- homelab-slot --></body></html>`;

function fixtureEnv(over = {}) {
  const priv = kvDouble(fixture);
  const other = kvDouble(null);
  const assetCalls = [];
  const ASSETS = {
    fetch: async (req) => {
      assetCalls.push(new URL(req.url).pathname);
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
  assert.match(html, /homelab-slot/);
  assert.equal(res.headers.get("cache-control"), "private, no-store");
  assert.equal(res.headers.get("x-robots-tag"), "noindex, nofollow");
  assert.equal(res.headers.get("access-control-allow-origin"), null);
  assert.equal(res.headers.get("etag"), null);
  assert.equal(res.headers.get("last-modified"), null);
  assert.match(res.headers.get("content-type"), /text\/html/);
  assert.equal(priv.calls.length, 1);
  assert.deepEqual(priv.calls[0], ["get", "private", "json"]);
  assert.deepEqual(assetCalls, ["/overview/"]);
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
      assert.equal(res.headers.get("cache-control"), "no-store");
      reference ??= snap;
      assert.deepEqual(snap, reference, `${name} ${path}`);
      assert.equal(priv.calls.length, 0, `private KV read on ${name} ${path}`);
      assert.equal(other.calls.length, 0, `other KV touched on ${name} ${path}`);
      assert.equal(assetCalls.length, 0, `assets fetched on ${name} ${path}`);
    }
  }
  assert.equal(reference.body, "Not found");
});

test("certs fetch failure and bad vars give the same 404 and zero KV and asset reads", async () => {
  const { deps, good, fetchCerts } = await rig();
  const ref = await snapshotOf(await handleOverview(get("/overview/", undefined), fixtureEnv().env, deps));
  fetchCerts.state.fail = true;
  const f = fixtureEnv();
  const res = await handleOverview(get("/overview/", good), f.env, { ...deps, cache: createJwksCache({ fetchCerts, now: () => NOW }) });
  assert.deepEqual(await snapshotOf(res), ref);
  assert.equal(f.priv.calls.length + f.other.calls.length + f.assetCalls.length, 0);
  for (const vars of [{ ACCESS_TEAM_DOMAIN: "", ACCESS_AUD: "" }, { ACCESS_TEAM_DOMAIN: "REPLACE_ME", ACCESS_AUD: "REPLACE_ME" }, { ACCESS_TEAM_DOMAIN: undefined, ACCESS_AUD: undefined }]) {
    const g = fixtureEnv(vars);
    const r = await handleOverview(get("/overview/", good), g.env, deps);
    assert.deepEqual(await snapshotOf(r), ref);
    assert.equal(g.priv.calls.length + g.other.calls.length + g.assetCalls.length, 0);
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
