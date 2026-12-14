// Cloudflare Access JWT verification with WebCrypto only.
//
// verifyAccessRequest(request, env, deps) resolves to a boolean and never
// throws. Nothing skips the check: the only inputs are the Cf-Access-Jwt-Assertion
// header, the two non-secret vars ACCESS_TEAM_DOMAIN and ACCESS_AUD, and the
// signing keys fetched from the team's certs endpoint. `deps` is code-level
// injection for tests and the local harness (a certs fetcher, a clock, a
// cache), never read from the request or from env.
//
// Vars format:
//   ACCESS_TEAM_DOMAIN  "<team>.cloudflareaccess.com", lowercase, no scheme,
//                       no port, no path.
//   ACCESS_AUD          the Access application AUD tag, 64 lowercase hex chars.
// Anything else (empty, placeholder, wrong shape) fails closed.

export const MAX_TOKEN_CHARS = 8192;
export const SKEW_SECONDS = 60;
const TEAM_RE = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.cloudflareaccess\.com$/;
const AUD_RE = /^[a-f0-9]{64}$/;
const KID_RE = /^[A-Za-z0-9_.-]{1,128}$/;
const B64U_RE = /^[A-Za-z0-9_-]+$/;
const FORBIDDEN_HEADER_FIELDS = ["jwk", "jku", "x5u", "x5c", "x5t", "x5t#S256", "crit"];
const MAX_CERTS_BYTES = 64 * 1024;

export function accessConfig(env) {
  const team = env?.ACCESS_TEAM_DOMAIN;
  const aud = env?.ACCESS_AUD;
  if (typeof team !== "string" || typeof aud !== "string") return null;
  if (!TEAM_RE.test(team) || !AUD_RE.test(aud)) return null;
  return { teamDomain: team, aud };
}

async function defaultFetchCerts(url) {
  const res = await fetch(url, { redirect: "error", signal: AbortSignal.timeout(3000), headers: { accept: "application/json" } });
  if (!res.ok) throw new Error("certs status");
  const text = await res.text();
  if (text.length > MAX_CERTS_BYTES) throw new Error("certs too large");
  return JSON.parse(text);
}

async function importJwk(jwk) {
  if (!jwk || typeof jwk !== "object" || jwk.kty !== "RSA") return null;
  if (typeof jwk.kid !== "string" || !KID_RE.test(jwk.kid)) return null;
  if (typeof jwk.n !== "string" || typeof jwk.e !== "string") return null;
  if (jwk.alg !== undefined && jwk.alg !== "RS256") return null;
  if (jwk.use !== undefined && jwk.use !== "sig") return null;
  try {
    const key = await crypto.subtle.importKey(
      "jwk",
      { kty: "RSA", n: jwk.n, e: jwk.e, alg: "RS256", ext: true },
      { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
      false,
      ["verify"]
    );
    return key;
  } catch {
    return null;
  }
}

// In-memory JWKS cache. Keys are only ever taken from the team certs url.
//  - ttlMs: keys older than this are refreshed on next use.
//  - cooldownMs: minimum gap between any two fetch attempts (success or
//    failure), so unknown kids and outages cannot hammer the endpoint.
//  - concurrent callers share one in-flight fetch.
export function createJwksCache({ fetchCerts = defaultFetchCerts, now = () => Date.now(), ttlMs = 300_000, cooldownMs = 60_000, maxStaleMs = 3_600_000 } = {}) {
  let domain = null;
  let keys = new Map();
  let fetchedAt = 0; // last successful fetch
  let attemptedAt = -Infinity; // last attempt of any kind
  let inflight = null;

  async function refresh(teamDomain) {
    attemptedAt = now();
    try {
      const body = await fetchCerts(`https://${teamDomain}/cdn-cgi/access/certs`);
      const list = Array.isArray(body?.keys) ? body.keys.slice(0, 20) : [];
      const next = new Map();
      for (const jwk of list) {
        const k = await importJwk(jwk);
        if (k) next.set(jwk.kid, k);
      }
      if (next.size === 0) return;
      keys = next;
      fetchedAt = now();
    } catch {
      // keep whatever we have; the cooldown stops a retry storm
    }
  }

  function startRefresh(teamDomain) {
    if (!inflight) {
      inflight = refresh(teamDomain).finally(() => {
        inflight = null;
      });
    }
    return inflight;
  }

  return {
    async getKey(teamDomain, kid) {
      if (domain !== teamDomain) {
        domain = teamDomain;
        keys = new Map();
        fetchedAt = 0;
        attemptedAt = -Infinity;
      }
      const t = now();
      if (keys.size > 0 && t - fetchedAt > maxStaleMs) keys = new Map();
      const expired = keys.size === 0 || t - fetchedAt >= ttlMs;
      const unknown = !keys.has(kid);
      const mayFetch = t - attemptedAt >= cooldownMs;
      if (inflight) await inflight;
      else if ((expired || unknown) && mayFetch) await startRefresh(teamDomain);
      return keys.get(kid) ?? null;
    },
  };
}

let defaultCache = null;

function b64uToBytes(s) {
  if (!B64U_RE.test(s)) throw new Error("b64");
  return Uint8Array.from(Buffer.from(s, "base64url"));
}

function parseJson(bytes) {
  const v = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  if (v === null || typeof v !== "object" || Array.isArray(v)) throw new Error("json");
  return v;
}

async function verify(request, env, deps) {
  const cfg = accessConfig(env);
  if (!cfg) return false;
  const token = request?.headers?.get?.("cf-access-jwt-assertion");
  if (typeof token !== "string" || token.length === 0 || token.length > MAX_TOKEN_CHARS) return false;
  const parts = token.split(".");
  if (parts.length !== 3 || parts.some((p) => p.length === 0)) return false;

  const header = parseJson(b64uToBytes(parts[0]));
  if (header.alg !== "RS256") return false;
  if (header.typ !== undefined && header.typ !== "JWT") return false;
  if (typeof header.kid !== "string" || !KID_RE.test(header.kid)) return false;
  for (const f of FORBIDDEN_HEADER_FIELDS) if (Object.hasOwn(header, f)) return false;

  const cache = deps?.cache ?? (defaultCache ??= createJwksCache());
  const key = await cache.getKey(cfg.teamDomain, header.kid);
  if (!key) return false;

  const sig = b64uToBytes(parts[2]);
  const signed = new TextEncoder().encode(`${parts[0]}.${parts[1]}`);
  const good = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, sig, signed);
  if (!good) return false;

  // Claims are only read after the signature has been verified.
  const p = parseJson(b64uToBytes(parts[1]));
  const nowSec = (deps?.now ?? Date.now)() / 1000;
  if (p.iss !== `https://${cfg.teamDomain}`) return false;
  const auds = typeof p.aud === "string" ? [p.aud] : Array.isArray(p.aud) ? p.aud : [];
  if (!auds.includes(cfg.aud)) return false;
  if (typeof p.exp !== "number" || !Number.isFinite(p.exp) || p.exp + SKEW_SECONDS <= nowSec) return false;
  if (p.nbf !== undefined && (typeof p.nbf !== "number" || !Number.isFinite(p.nbf) || p.nbf - SKEW_SECONDS > nowSec)) return false;
  return true;
}

export async function verifyAccessRequest(request, env, deps = {}) {
  try {
    return (await verify(request, env, deps)) === true;
  } catch {
    return false;
  }
}
