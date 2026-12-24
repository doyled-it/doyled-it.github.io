// LOCAL DEV HARNESS for the private /overview page. Not part of the Worker.
//
// worker/index.js and lib/ never import this file (a test checks that). It
// exists so the real handler (lib/overview-route.mjs) can be exercised and
// screenshotted without Cloudflare: it generates a throwaway RSA key pair,
// serves the public half through an injected certs fetcher, signs a token, and
// calls the same handleOverview the Worker calls, against an invented fixture
// KV. Production verification is unchanged and has no bypass.
//
// Usage: node scripts/dev-overview.mjs [port]   (after `npx eleventy`)
//   /<scenario>/<auth>/overview/
//     scenario: normal | stale | empty | long      (projects half)
//               hl-fresh | hl-stale | hl-silent | hl-old | hl-mixed   (homelab half,
//               with the normal projects rows). hl-silent has no homelab key in KV,
//               hl-old reports 30 minutes ago, hl-stale 8 minutes ago.
//     auth:     good | none | bad | expired
//   Static files (css, fonts, sprites) come from _site/ at /assets/...

import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { handleOverview } from "../lib/overview-route.mjs";
import { createJwksCache } from "../lib/access-jwt.mjs";
import { TEAM, AUD, makeKey, claims, signToken, certsDouble } from "../tests/helpers/access-keys.mjs";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const site = path.join(root, "_site");
const base = JSON.parse(fs.readFileSync(path.join(root, "tests/fixtures/private-snapshot.sample.json"), "utf8"));
const hlBase = JSON.parse(fs.readFileSync(path.join(root, "tests/fixtures/homelab-snapshot.sample.json"), "utf8"));
const NOW = Date.parse("2026-12-14T12:00:00Z");

function reportedAgo(s, minutes) {
  s.source.fetchedAt = s.generatedAt = new Date(NOW - minutes * 60_000).toISOString();
  return s;
}

// Returns the homelab snapshot for a scenario, or null for "key missing".
function homelabScenario(name) {
  const s = structuredClone(hlBase);
  if (name === "hl-silent") return null;
  if (name === "hl-stale") return reportedAgo(s, 8);
  if (name === "hl-old") return reportedAgo(s, 30);
  if (name === "hl-mixed") {
    s.services[0].name = "Sample Wiki With A Deliberately Very Long Display Name That Must Wrap Cleanly";
    s.services[0].detail = "x".repeat(60) + " " + "unbroken".repeat(10);
    s.services.push(
      { id: "svc-down", name: "Sample Search", status: "down", checkedAt: s.generatedAt, detail: "Connection refused", uptimePct: 88.5 },
      { id: "svc-unk", name: "Sample Backup Job", status: "unknown", checkedAt: s.generatedAt },
    );
    s.devices[1].status = "degraded";
    s.devices[1].detail = "Disk almost full";
    s.devices[2].name = "sample-" + "very-long-device-name-".repeat(4);
    s.connections.push({ id: "con-down", name: "Sample offsite link", status: "down", checkedAt: s.generatedAt, from: "sample-hub-a", to: "sample-offsite-node-with-a-long-name" });
    return s;
  }
  return s;
}

// A keyed KV double: the private snapshot under "private", the homelab one under "homelab".
function keyedKv(values) {
  return {
    async get(key) {
      return Object.hasOwn(values, key) ? values[key] : null;
    },
  };
}

function scenario(name) {
  const s = structuredClone(base); // hl-* scenarios keep the normal projects rows
  if (name === "stale") {
    s.sources.github.error = { message: "sample rate limit reached", lastGoodAt: "2026-12-14T06:00:00Z" };
  } else if (name === "empty") {
    s.projects = [];
  } else if (name === "long") {
    s.projects[0].name = "sample-" + "unbroken".repeat(12);
    s.projects[0].description = "x".repeat(140);
  }
  return s;
}

const key = await makeKey("dev-kid");
const wrongKey = await makeKey("dev-kid");
const fetchCerts = certsDouble([key]);
const cache = createJwksCache({ fetchCerts, now: () => NOW });
const deps = { cache, now: () => NOW };
const nowSec = NOW / 1000;

const tokens = {
  good: await signToken(key, claims({}, nowSec)),
  bad: await signToken(wrongKey, claims({}, nowSec)),
  expired: await signToken(key, claims({ exp: nowSec - 7200 }, nowSec)),
  none: undefined,
};

const ASSETS = {
  async fetch(req) {
    const p = new URL(req.url).pathname;
    const file = p.endsWith("/") ? path.join(site, p, "index.html") : path.join(site, p);
    if (!file.startsWith(site) || !fs.existsSync(file)) return new Response("nf", { status: 404 });
    const type = file.endsWith(".html") ? "text/html; charset=utf-8" : file.endsWith(".css") ? "text/css" : file.endsWith(".woff2") ? "font/woff2" : file.endsWith(".png") ? "image/png" : file.endsWith(".js") ? "text/javascript" : "application/octet-stream";
    return new Response(fs.readFileSync(file), { headers: { "content-type": type } });
  },
};

const port = Number(process.argv[2]) || 8788;
http
  .createServer(async (req, res) => {
    const m = /^\/(normal|stale|empty|long|hl-fresh|hl-stale|hl-silent|hl-old|hl-mixed)\/(good|none|bad|expired)(\/overview.*)$/.exec(req.url);
    let out;
    if (m) {
      const headers = {};
      if (tokens[m[2]]) headers["Cf-Access-Jwt-Assertion"] = tokens[m[2]];
      const hl = homelabScenario(m[1].startsWith("hl-") ? m[1] : "hl-fresh");
      const kv = keyedKv({ private: scenario(m[1]), ...(hl ? { homelab: hl } : {}) });
      const env = {
        ACCESS_TEAM_DOMAIN: TEAM,
        ACCESS_AUD: AUD,
        OVERVIEW_PRIVATE: kv,
        ASSETS,
      };
      out = await handleOverview(new Request(`http://localhost:${port}${m[3]}`, { method: req.method, headers }), env, deps);
    } else if (req.url.startsWith("/assets/")) {
      out = await ASSETS.fetch(new Request(`http://localhost:${port}${req.url.split("?")[0]}`));
    } else {
      out = new Response("harness: use /<scenario>/<auth>/overview/", { status: 404 });
    }
    res.writeHead(out.status, Object.fromEntries(out.headers));
    res.end(Buffer.from(await out.arrayBuffer()));
  })
  .listen(port, "127.0.0.1", () => console.log(`dev overview harness on http://127.0.0.1:${port}/normal/good/overview/`));
