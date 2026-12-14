import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const toml = fs.readFileSync(new URL("../wrangler.toml", import.meta.url), "utf8");

test("the public snapshot namespace is bound as OVERVIEW_PUBLIC", () => {
  assert.match(toml, /binding = "OVERVIEW_PUBLIC"\s*\nid = "56fd0cdeb41d4ff0bad8cc2e72d37052"/);
});

test("no overview private namespace binding exists in the public Worker config", () => {
  assert.doesNotMatch(toml, /OVERVIEW_PRIVATE/);
  assert.doesNotMatch(toml, /4a1d674f07c24d3399ad8cefdb2e3061/);
});
