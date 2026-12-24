// Serves the private /overview page. This is the only entry point for it.
//
// Order of work for any request whose normalised path is /overview or under
// it (see overview-path.mjs):
//   1. verify the Cloudflare Access JWT (access-jwt.mjs). On any failure,
//      return the generic asset 404 (see notFound) and stop. Nothing else has
//      run: no shell fetch, no KV read.
//   2. only GET and HEAD are served (405 with Allow otherwise, decided after
//      verification so an unauthenticated probe cannot tell methods apart).
//   3. only the page itself (/overview or /overview/) is served; every other
//      path under it is the same plain 404.
//   4. fetch the static shell, read the private snapshot and the homelab
//      snapshot, and swap each into its own markers. The two are independent:
//      a failure in one never touches the other. A missing or unreadable
//      homelab snapshot renders the "not reporting" block, never a gap.
//
// `deps` ({cache, now}) is code-level injection for tests and the local
// harness. It is never derived from the request or env.

import { isOverviewPage, isOverviewPath } from "./overview-path.mjs";
import { verifyAccessRequest } from "./access-jwt.mjs";
import { loadPrivateSnapshot } from "./private-snapshot.mjs";
import { renderOverviewRows } from "./render-overview.mjs";
import { loadHomelabSnapshot } from "./homelab-snapshot.mjs";
import { renderHomelab } from "./render-homelab.mjs";

export const SHELL_START = "<!--overview-rows-->";
export const SHELL_END = "<!--/overview-rows-->";
export const HOMELAB_START = "<!--homelab-rows-->";
export const HOMELAB_END = "<!--/homelab-rows-->";

// A fixed path that is never an asset (a test checks src and _site). Failures
// return the platform's own generic asset 404 for this path, verbatim, so an
// unauthenticated visitor cannot tell /overview from any other missing path.
// Nothing from the original request (path, query, headers) is forwarded.
export const MISS_PATH = "/.well-known/gate-miss-7f3a9c41";

async function notFound(env) {
  try {
    const res = await env.ASSETS.fetch(new Request(new URL(MISS_PATH, "https://assets.invalid"), { method: "GET" }));
    if (res.status === 404) return res;
  } catch {
    // fall through to the plain 404
  }
  return new Response("Not found", { status: 404, headers: { "content-type": "text/plain; charset=utf-8" } });
}

function privateHeaders(extra = {}) {
  return new Headers({
    "content-type": "text/html; charset=utf-8",
    "cache-control": "private, no-store",
    "x-robots-tag": "noindex, nofollow",
    "x-content-type-options": "nosniff",
    "referrer-policy": "no-referrer",
    ...extra,
  });
}

export async function handleOverview(request, env, deps = {}) {
  if (!isOverviewPath(request.url)) return null;

  if (!(await verifyAccessRequest(request, env, deps))) return notFound(env);

  const method = request.method;
  if (method !== "GET" && method !== "HEAD") {
    return new Response("Method not allowed", {
      status: 405,
      headers: privateHeaders({ allow: "GET, HEAD", "content-type": "text/plain; charset=utf-8" }),
    });
  }
  if (!isOverviewPage(request.url)) return notFound(env);

  try {
    const shellReq = new Request(new URL("/overview/", request.url), { method: "GET" });
    const res = await env.ASSETS.fetch(shellReq);
    const type = res.headers.get("content-type") || "";
    if (!res.ok || !type.includes("text/html")) return unavailable();
    const shell = await res.text();

    const now = new Date((deps.now ?? Date.now)());
    let body = shell;

    const a = body.indexOf(SHELL_START);
    const b = body.indexOf(SHELL_END);
    if (a !== -1 && b !== -1 && b >= a) {
      let rows = null;
      try {
        const snapshot = await loadPrivateSnapshot(env);
        rows = snapshot ? renderOverviewRows(snapshot, now) : null;
      } catch {
        rows = null;
      }
      if (rows !== null) body = body.slice(0, a + SHELL_START.length) + rows + body.slice(b);
    }

    const c = body.indexOf(HOMELAB_START);
    const d = body.indexOf(HOMELAB_END);
    if (c !== -1 && d !== -1 && d >= c) {
      let block;
      try {
        block = renderHomelab(await loadHomelabSnapshot(env), now);
      } catch {
        block = renderHomelab(null, now);
      }
      body = body.slice(0, c + HOMELAB_START.length) + block + body.slice(d);
    }
    return new Response(method === "HEAD" ? null : body, { status: 200, headers: privateHeaders() });
  } catch {
    return unavailable();
  }
}

function unavailable() {
  return new Response("The overview is unavailable right now.", {
    status: 503,
    headers: privateHeaders({ "content-type": "text/plain; charset=utf-8" }),
  });
}
