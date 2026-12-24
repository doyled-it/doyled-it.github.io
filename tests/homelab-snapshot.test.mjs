import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { loadHomelabSnapshot, HOMELAB_SNAPSHOT_KEY } from "../lib/homelab-snapshot.mjs";
import { kvDouble } from "./helpers/access-keys.mjs";

const fixture = JSON.parse(fs.readFileSync(new URL("./fixtures/homelab-snapshot.sample.json", import.meta.url), "utf8"));

test("reads key homelab from OVERVIEW_PRIVATE as json", async () => {
  const kv = kvDouble(fixture);
  const snap = await loadHomelabSnapshot({ OVERVIEW_PRIVATE: kv });
  assert.equal(snap.kind, "homelab");
  assert.equal(HOMELAB_SNAPSHOT_KEY, "homelab");
  assert.deepEqual(kv.calls, [["get", "homelab", "json"]]);
});

test("returns null for a missing binding, a throw, a miss or the wrong kind or version", async () => {
  assert.equal(await loadHomelabSnapshot({}), null);
  assert.equal(await loadHomelabSnapshot(), null);
  assert.equal(await loadHomelabSnapshot({ OVERVIEW_PRIVATE: { get: async () => { throw new Error("kv down"); } } }), null);
  assert.equal(await loadHomelabSnapshot({ OVERVIEW_PRIVATE: kvDouble(null) }), null);
  assert.equal(await loadHomelabSnapshot({ OVERVIEW_PRIVATE: kvDouble({ ...fixture, kind: "private" }) }), null);
  assert.equal(await loadHomelabSnapshot({ OVERVIEW_PRIVATE: kvDouble({ ...fixture, schemaVersion: 2 }) }), null);
  assert.equal(await loadHomelabSnapshot({ OVERVIEW_PRIVATE: kvDouble("text") }), null);
});

// Hand-copied from the checker's schema (kind homelab, schemaVersion 1) so the
// test needs no file outside this repo and no validator dependency.
const ITEM = {
  required: ["id", "name", "status", "checkedAt"],
  props: ["id", "name", "status", "checkedAt", "detailUrl", "detail", "uptimePct", "cpuPct", "memPct", "diskPct", "latencyMs"],
};
const CONN = { required: ITEM.required, props: [...ITEM.props, "from", "to"] };

test("the sample fixture has every key the schema requires and nothing extra", () => {
  const top = ["schemaVersion", "kind", "generatedAt", "source", "services", "devices", "connections"];
  assert.deepEqual(Object.keys(fixture).sort(), [...top].sort());
  assert.ok(fixture.source.fetchedAt);
  for (const [group, def] of [["services", ITEM], ["devices", ITEM], ["connections", CONN]]) {
    for (const it of fixture[group]) {
      for (const k of def.required) assert.ok(k in it, `${group} ${it.id} missing ${k}`);
      for (const k of Object.keys(it)) assert.ok(def.props.includes(k), `${group} ${it.id} extra ${k}`);
      assert.ok(["up", "down", "degraded", "unknown"].includes(it.status));
    }
  }
});
