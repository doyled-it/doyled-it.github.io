import { test } from "node:test";
import assert from "node:assert/strict";
import { verifyAccessRequest, createJwksCache, accessConfig } from "../lib/access-jwt.mjs";
import { TEAM, AUD, ISS, makeKey, claims, signToken, hs256Token, unsignedToken, certsDouble } from "./helpers/access-keys.mjs";

const env = { ACCESS_TEAM_DOMAIN: TEAM, ACCESS_AUD: AUD };
const NOW = 1_800_000_000_000;
const nowSec = NOW / 1000;
const reqWith = (token) =>
  new Request("https://example.test/overview/", token === undefined ? {} : { headers: { "Cf-Access-Jwt-Assertion": token } });

async function setup(extra = []) {
  const key = await makeKey("kid-1");
  const fetchCerts = certsDouble([key, ...extra]);
  const cache = createJwksCache({ fetchCerts, now: () => NOW });
  const verify = (token, e = env) => verifyAccessRequest(reqWith(token), e, { cache, now: () => NOW });
  return { key, fetchCerts, cache, verify };
}
const c = (over) => claims(over, nowSec);

test("a valid token passes and the certs url is the team domain", async () => {
  const { key, verify, fetchCerts } = await setup();
  assert.equal(await verify(await signToken(key, c())), true);
  assert.deepEqual(fetchCerts.state.urls, [`https://${TEAM}/cdn-cgi/access/certs`]);
});

test("aud may be a string or an array containing ours", async () => {
  const { key, verify } = await setup();
  assert.equal(await verify(await signToken(key, c({ aud: AUD }))), true);
  assert.equal(await verify(await signToken(key, c({ aud: ["b".repeat(64), AUD] }))), true);
});

test("expired token fails, small skew is allowed", async () => {
  const { key, verify } = await setup();
  assert.equal(await verify(await signToken(key, c({ exp: nowSec - 300 }))), false);
  assert.equal(await verify(await signToken(key, c({ exp: nowSec - 10 }))), true);
});

test("not-yet-valid token fails, small skew is allowed", async () => {
  const { key, verify } = await setup();
  assert.equal(await verify(await signToken(key, c({ nbf: nowSec + 600 }))), false);
  assert.equal(await verify(await signToken(key, c({ nbf: nowSec + 10 }))), true);
});

test("missing or non-numeric exp fails", async () => {
  const { key, verify } = await setup();
  const { exp, ...noExp } = c();
  assert.equal(await verify(await signToken(key, noExp)), false);
  assert.equal(await verify(await signToken(key, c({ exp: "9999999999" }))), false);
});

test("wrong audience fails", async () => {
  const { key, verify } = await setup();
  assert.equal(await verify(await signToken(key, c({ aud: ["b".repeat(64)] }))), false);
  assert.equal(await verify(await signToken(key, c({ aud: [] }))), false);
  const { aud, ...noAud } = c();
  assert.equal(await verify(await signToken(key, noAud)), false);
});

test("wrong issuer fails", async () => {
  const { key, verify } = await setup();
  assert.equal(await verify(await signToken(key, c({ iss: "https://other.cloudflareaccess.com" }))), false);
  assert.equal(await verify(await signToken(key, c({ iss: `${ISS}/` }))), false);
  assert.equal(await verify(await signToken(key, c({ iss: undefined }))), false);
});

test("missing header, empty header and malformed tokens fail", async () => {
  const { key, verify } = await setup();
  assert.equal(await verify(undefined), false);
  assert.equal(await verify(""), false);
  for (const bad of ["abc", "a.b", "a.b.c.d", "...", "!!!.???.***", "e30.e30.e30"]) {
    assert.equal(await verify(bad), false, bad);
  }
  const good = await signToken(key, c());
  assert.equal(await verify(good.slice(0, -4)), false);
  assert.equal(await verify(good + "A"), false);
});

test("alg none is rejected", async () => {
  const { verify } = await setup();
  assert.equal(await verify(unsignedToken(c())), false);
  assert.equal(await verify(unsignedToken(c(), { alg: "NONE", kid: "kid-1" })), false);
});

test("HS256 signed with the public key material as secret (confusion) is rejected", async () => {
  const { key, verify } = await setup();
  const spki = new Uint8Array(await crypto.subtle.exportKey("spki", key.publicKey));
  assert.equal(await verify(await hs256Token(spki, c())), false);
  assert.equal(await verify(await hs256Token(new TextEncoder().encode(JSON.stringify(key.jwk)), c())), false);
});

test("other algorithms and odd alg spellings are rejected even with a good signature", async () => {
  const { key, verify } = await setup();
  for (const alg of ["RS384", "RS512", "PS256", "ES256", "rs256", "RS256 ", undefined, null, ["RS256"]]) {
    assert.equal(await verify(await signToken(key, c(), { alg })), false, String(alg));
  }
});

test("headers that carry their own key are rejected", async () => {
  const { key, verify } = await setup();
  assert.equal(await verify(await signToken(key, c(), { jwk: key.jwk })), false);
  assert.equal(await verify(await signToken(key, c(), { jku: "https://evil.test/jwks" })), false);
  assert.equal(await verify(await signToken(key, c(), { x5u: "https://evil.test/x" })), false);
  assert.equal(await verify(await signToken(key, c(), { x5c: ["AAAA"] })), false);
  assert.equal(await verify(await signToken(key, c(), { crit: ["exp"] })), false);
});

test("a missing or odd kid is rejected", async () => {
  const { key, verify } = await setup();
  assert.equal(await verify(await signToken(key, c(), { kid: undefined })), false);
  assert.equal(await verify(await signToken(key, c(), { kid: 7 })), false);
  assert.equal(await verify(await signToken(key, c(), { kid: "x".repeat(300) })), false);
  assert.equal(await verify(await signToken(key, c(), { kid: "../certs" })), false);
});

test("a token signed by a different key with a known kid fails", async () => {
  const { verify } = await setup();
  const other = await makeKey("kid-1");
  assert.equal(await verify(await signToken(other, c())), false);
});

test("a tampered payload fails", async () => {
  const { key, verify } = await setup();
  const [h, , s] = (await signToken(key, c())).split(".");
  const forged = Buffer.from(JSON.stringify(c({ sub: "someone-else" }))).toString("base64url");
  assert.equal(await verify(`${h}.${forged}.${s}`), false);
});

test("an oversized token fails before any work", async () => {
  const { key, verify, fetchCerts } = await setup();
  const big = await signToken(key, c({ pad: "x".repeat(20000) }));
  assert.equal(await verify(big), false);
  assert.equal(fetchCerts.state.calls, 0);
});

test("unknown kid triggers one refetch, rotation then succeeds", async () => {
  const { key, fetchCerts, cache } = await setup();
  let t = NOW;
  const cache2 = createJwksCache({ fetchCerts, now: () => t, cooldownMs: 60_000 });
  const verify = (tok) => verifyAccessRequest(reqWith(tok), env, { cache: cache2, now: () => t });
  assert.equal(await verify(await signToken(key, c())), true);
  assert.equal(fetchCerts.state.calls, 1);
  const rotated = await makeKey("kid-2");
  fetchCerts.state.keys = [key, rotated];
  t += 61_000;
  assert.equal(await verify(await signToken(rotated, c())), true);
  assert.equal(fetchCerts.state.calls, 2);
});

test("a flood of unknown kids refetches at most once per cooldown", async () => {
  const { key, fetchCerts } = await setup();
  let t = NOW;
  const cache = createJwksCache({ fetchCerts, now: () => t, cooldownMs: 60_000 });
  const verify = (tok) => verifyAccessRequest(reqWith(tok), env, { cache, now: () => NOW });
  await verify(await signToken(key, c()));
  assert.equal(fetchCerts.state.calls, 1);
  const ghost = await makeKey("ghost");
  for (let i = 0; i < 25; i++) {
    const g = { ...ghost, kid: `ghost-${i}` };
    assert.equal(await verify(await signToken(g, c())), false);
  }
  assert.equal(fetchCerts.state.calls, 1, "within cooldown there is no refetch");
  t += 61_000;
  for (let i = 0; i < 25; i++) {
    assert.equal(await verify(await signToken({ ...ghost, kid: `late-${i}` }, c())), false);
  }
  assert.equal(fetchCerts.state.calls, 2, "after the cooldown exactly one refetch");
});

test("concurrent requests share one certs fetch", async () => {
  const { key, fetchCerts } = await setup();
  const cache = createJwksCache({ fetchCerts, now: () => NOW });
  const tok = await signToken(key, c());
  const results = await Promise.all(
    Array.from({ length: 10 }, () => verifyAccessRequest(reqWith(tok), env, { cache, now: () => NOW }))
  );
  assert.deepEqual(results, Array(10).fill(true));
  assert.equal(fetchCerts.state.calls, 1);
});

test("keys are cached until the ttl, then refreshed", async () => {
  const { key, fetchCerts } = await setup();
  let t = NOW;
  const cache = createJwksCache({ fetchCerts, now: () => t, ttlMs: 300_000, cooldownMs: 1000 });
  const verify = (tok) => verifyAccessRequest(reqWith(tok), env, { cache, now: () => NOW });
  const tok = await signToken(key, c());
  await verify(tok);
  await verify(tok);
  assert.equal(fetchCerts.state.calls, 1);
  t += 301_000;
  await verify(tok);
  assert.equal(fetchCerts.state.calls, 2);
});

test("a certs fetch failure fails closed, and failures respect the cooldown", async () => {
  const { key, fetchCerts } = await setup();
  fetchCerts.state.fail = true;
  let t = NOW;
  const cache = createJwksCache({ fetchCerts, now: () => t, cooldownMs: 60_000 });
  const verify = (tok) => verifyAccessRequest(reqWith(tok), env, { cache, now: () => NOW });
  const tok = await signToken(key, c());
  for (let i = 0; i < 5; i++) assert.equal(await verify(tok), false);
  assert.equal(fetchCerts.state.calls, 1);
  fetchCerts.state.fail = false;
  t += 61_000;
  assert.equal(await verify(tok), true);
});

test("a certs response with no usable keys fails closed", async () => {
  const key = await makeKey("kid-1");
  for (const body of [null, {}, { keys: [] }, { keys: "x" }, { keys: [{ kty: "oct", kid: "kid-1", k: "AAAA" }] }, { keys: [{ kty: "RSA", kid: "kid-1" }] }]) {
    const cache = createJwksCache({ fetchCerts: async () => body, now: () => NOW });
    const ok = await verifyAccessRequest(reqWith(await signToken(key, c())), env, { cache, now: () => NOW });
    assert.equal(ok, false);
  }
});

test("empty, missing and placeholder vars fail closed and never fetch certs", async () => {
  const { key, fetchCerts, verify } = await setup();
  const tok = await signToken(key, c());
  const bad = [
    {},
    { ACCESS_TEAM_DOMAIN: "", ACCESS_AUD: "" },
    { ACCESS_TEAM_DOMAIN: TEAM, ACCESS_AUD: "" },
    { ACCESS_TEAM_DOMAIN: "", ACCESS_AUD: AUD },
    { ACCESS_TEAM_DOMAIN: "REPLACE_ME", ACCESS_AUD: "REPLACE_ME" },
    { ACCESS_TEAM_DOMAIN: TEAM, ACCESS_AUD: "REPLACE_ME" },
    { ACCESS_TEAM_DOMAIN: "REPLACE_ME", ACCESS_AUD: AUD },
    { ACCESS_TEAM_DOMAIN: `https://${TEAM}`, ACCESS_AUD: AUD },
    { ACCESS_TEAM_DOMAIN: `${TEAM}/`, ACCESS_AUD: AUD },
    { ACCESS_TEAM_DOMAIN: `${TEAM}:8443`, ACCESS_AUD: AUD },
    { ACCESS_TEAM_DOMAIN: `evil.test/${TEAM}`, ACCESS_AUD: AUD },
    { ACCESS_TEAM_DOMAIN: "example-team.example.com", ACCESS_AUD: AUD },
    { ACCESS_TEAM_DOMAIN: ".cloudflareaccess.com", ACCESS_AUD: AUD },
    { ACCESS_TEAM_DOMAIN: TEAM, ACCESS_AUD: "short" },
    { ACCESS_TEAM_DOMAIN: TEAM, ACCESS_AUD: AUD + "0" },
    { ACCESS_TEAM_DOMAIN: 5, ACCESS_AUD: AUD },
  ];
  for (const e of bad) assert.equal(await verify(tok, e), false, JSON.stringify(e));
  assert.equal(fetchCerts.state.calls, 0);
  assert.equal(accessConfig(bad[0]), null);
  assert.deepEqual(accessConfig(env), { teamDomain: TEAM, aud: AUD });
});

test("the cookie is not accepted, header only", async () => {
  const { key, cache } = await setup();
  const tok = await signToken(key, c());
  const r = new Request("https://example.test/overview/", { headers: { cookie: `CF_Authorization=${tok}` } });
  assert.equal(await verifyAccessRequest(r, env, { cache, now: () => NOW }), false);
});

test("a query parameter or other header is not a bypass", async () => {
  const { cache } = await setup();
  const r = new Request("https://example.test/overview/?dev=1&bypass=1", { headers: { "x-dev": "1", "x-access-bypass": "1" } });
  assert.equal(await verifyAccessRequest(r, { ...env, DEV: "1", ACCESS_BYPASS: "1" }, { cache, now: () => NOW }), false);
});

test("verifyAccessRequest never throws", async () => {
  const cache = createJwksCache({ fetchCerts: async () => { throw new Error("x"); }, now: () => NOW });
  assert.equal(await verifyAccessRequest({ headers: null }, env, { cache }), false);
  assert.equal(await verifyAccessRequest(undefined, undefined, { cache }), false);
});
