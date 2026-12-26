import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { serveProjects, MARK_START, MARK_END } from "../lib/projects-route.mjs";

const fixture = JSON.parse(fs.readFileSync(new URL("./fixtures/public-snapshot.sample.json", import.meta.url), "utf8"));
const shell = `<html><body><div id="projects-rows">${MARK_START}<p class="projects-empty">fallback</p>${MARK_END}</div></body></html>`;
const assets = { fetch: async () => new Response(shell, { status: 200, headers: { "content-type": "text/html; charset=utf-8" } }) };
const req = new Request("https://example.test/projects/");

test("swaps rows into the shell and sets a short edge cache", async () => {
  const res = await serveProjects(req, { ASSETS: assets, SNAPSHOT_SOURCE: "fixture" }, { fixture });
  const html = await res.text();
  assert.equal(res.status, 200);
  assert.match(html, /sample-tool/);
  assert.doesNotMatch(html, /fallback/);
  assert.match(res.headers.get("cache-control"), /max-age=300/);
});

test("with no snapshot the shell keeps its message and is not cached long", async () => {
  const res = await serveProjects(req, { ASSETS: assets }, {});
  const html = await res.text();
  assert.match(html, /unavailable/);
  assert.doesNotMatch(html, /fallback/);
  assert.match(res.headers.get("cache-control"), /max-age=0|no-store|max-age=60/);
});

test("non-OK or non-html asset responses pass through untouched", async () => {
  const redirect = { fetch: async () => new Response(null, { status: 301, headers: { location: "/projects/" } }) };
  const res = await serveProjects(req, { ASSETS: redirect }, {});
  assert.equal(res.status, 301);
});

test("a shell without markers is returned as is", async () => {
  const plain = { fetch: async () => new Response("<p>x</p>", { headers: { "content-type": "text/html" } }) };
  const res = await serveProjects(req, { ASSETS: plain, SNAPSHOT_SOURCE: "fixture" }, { fixture });
  assert.equal(await res.text(), "<p>x</p>");
});

test("a render exception keeps the shell and its message, cached briefly", async () => {
  const bad = { schemaVersion: 1, kind: "public", projects: [{ name: "x", get ci() { throw new Error("boom"); } }] };
  const res = await serveProjects(req, { ASSETS: assets, SNAPSHOT_SOURCE: "fixture" }, { fixture: bad });
  assert.equal(res.status, 200);
  assert.match(await res.text(), /fallback/);
  assert.equal(res.headers.get("cache-control"), "public, max-age=60");
});
