// Test and dev-harness helper: local RSA keys, a fake JWKS and signed tokens
// shaped like Cloudflare Access ones. Invented values only.

export const TEAM = "example-team.cloudflareaccess.com";
export const AUD = "a".repeat(64);
export const ISS = `https://${TEAM}`;

const b64u = (buf) => Buffer.from(buf).toString("base64url");
const enc = (obj) => b64u(JSON.stringify(obj));

export async function makeKey(kid = "kid-1") {
  const pair = await crypto.subtle.generateKey(
    { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
    true,
    ["sign", "verify"]
  );
  const jwk = await crypto.subtle.exportKey("jwk", pair.publicKey);
  return { kid, privateKey: pair.privateKey, publicKey: pair.publicKey, jwk: { ...jwk, kid, alg: "RS256", use: "sig" } };
}

export function claims(over = {}, nowSec = Math.floor(Date.now() / 1000)) {
  return { iss: ISS, aud: [AUD], sub: "sample-subject", iat: nowSec - 10, nbf: nowSec - 10, exp: nowSec + 600, ...over };
}

export async function signToken(key, payload = claims(), headerOver = {}) {
  const header = { alg: "RS256", typ: "JWT", kid: key.kid, ...headerOver };
  const data = `${enc(header)}.${enc(payload)}`;
  const sig = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key.privateKey, new TextEncoder().encode(data));
  return `${data}.${b64u(sig)}`;
}

export async function hs256Token(secretBytes, payload = claims(), kid = "kid-1") {
  const data = `${enc({ alg: "HS256", typ: "JWT", kid })}.${enc(payload)}`;
  const k = await crypto.subtle.importKey("raw", secretBytes, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", k, new TextEncoder().encode(data));
  return `${data}.${b64u(sig)}`;
}

export function unsignedToken(payload = claims(), header = { alg: "none", typ: "JWT", kid: "kid-1" }) {
  return `${enc(header)}.${enc(payload)}.`;
}

// A certs fetcher double that counts calls and serves a mutable key set.
export function certsDouble(keys) {
  const state = { calls: 0, urls: [], keys, fail: false };
  const fetchCerts = async (url) => {
    state.calls++;
    state.urls.push(url);
    if (state.fail) throw new Error("certs unreachable");
    return { keys: state.keys.map((k) => k.jwk) };
  };
  return Object.assign(fetchCerts, { state });
}

// KV double that records every call.
export function kvDouble(value = null) {
  const calls = [];
  return {
    calls,
    async get(...args) {
      calls.push(["get", ...args]);
      return value;
    },
    async put(...args) {
      calls.push(["put", ...args]);
    },
    async list(...args) {
      calls.push(["list", ...args]);
      return { keys: [] };
    },
    async delete(...args) {
      calls.push(["delete", ...args]);
    },
  };
}
