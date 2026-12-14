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
//     scenario: normal | stale | empty | long
//     auth:     good | none | bad | expired
//   Static files (css, fonts, sprites) come from _site/ at /assets/...

import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { handleOverview } from "../lib/overview-route.mjs";
import { createJwksCache } from "../lib/access-jwt.mjs";
import { TEAM, AUD, makeKey, claims, signToken, certsDouble, kvDouble } from "../tests/helpers/access-keys.mjs";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const site = path.join(root, "_site");
const base = JSON.parse(fs.readFileSync(path.join(root, "tests/fixtures/private-snapshot.sample.json"), "utf8"));
const NOW = Date.parse("2026-12-14T12:00:00Z");

function scenario(name) {
  const s = structuredClone(base);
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
    const m = /^\/(normal|stale|empty|long)\/(good|none|bad|expired)(\/overview.*)$/.exec(req.url);
    let out;
    if (m) {
      const headers = {};
      if (tokens[m[2]]) headers["Cf-Access-Jwt-Assertion"] = tokens[m[2]];
      const env = {
        ACCESS_TEAM_DOMAIN: TEAM,
        ACCESS_AUD: AUD,
        OVERVIEW_PRIVATE: kvDouble(scenario(m[1])),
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
