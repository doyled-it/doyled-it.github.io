import { test } from "node:test";
import assert from "node:assert/strict";
import { loadPublicSnapshot, SNAPSHOT_KEY } from "../lib/public-snapshot.mjs";

const snap = { schemaVersion: 1, kind: "public", generatedAt: "2026-12-14T12:00:00Z", sources: {}, projects: [{ name: "a" }] };
const kv = (value) => ({ get: async (key, type) => (key === SNAPSHOT_KEY && type === "json" ? value : null) });

test("returns null when nothing is bound", async () => {
  assert.equal(await loadPublicSnapshot({}), null);
});

test("reads the snapshot from the OVERVIEW_PUBLIC binding", async () => {
  assert.deepEqual(await loadPublicSnapshot({ OVERVIEW_PUBLIC: kv(snap) }), snap);
});

test("an empty KV gives null", async () => {
  assert.equal(await loadPublicSnapshot({ OVERVIEW_PUBLIC: kv(null) }), null);
});

test("a throwing KV gives null instead of an error", async () => {
  const bad = { get: async () => { throw new Error("kv down"); } };
  assert.equal(await loadPublicSnapshot({ OVERVIEW_PUBLIC: bad }), null);
});

test("a wrong kind or schema version is rejected", async () => {
  assert.equal(await loadPublicSnapshot({ OVERVIEW_PUBLIC: kv({ ...snap, kind: "private" }) }), null);
  assert.equal(await loadPublicSnapshot({ OVERVIEW_PUBLIC: kv({ ...snap, schemaVersion: 2 }) }), null);
});

test("the fixture is used only when SNAPSHOT_SOURCE is fixture", async () => {
  assert.equal(await loadPublicSnapshot({}, { fixture: snap }), null);
  assert.deepEqual(await loadPublicSnapshot({ SNAPSHOT_SOURCE: "fixture" }, { fixture: snap }), snap);
});
