import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const toml = fs.readFileSync(new URL("../wrangler.toml", import.meta.url), "utf8");

test("the public snapshot namespace is bound as OVERVIEW_PUBLIC", () => {
  assert.match(toml, /binding = "OVERVIEW_PUBLIC"\s*\nid = "56fd0cdeb41d4ff0bad8cc2e72d37052"/);
});
