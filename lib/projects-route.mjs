// Serves /projects/: the static Eleventy shell with its row region replaced by
// rows rendered from the public snapshot. If the snapshot is missing the shell
// keeps its own plain message, so the page is never blank and works without JS.

import { loadPublicSnapshot } from "./public-snapshot.mjs";
import { renderProjectRows } from "./render-projects.mjs";

export const MARK_START = "<!--projects-rows-->";
export const MARK_END = "<!--/projects-rows-->";

export async function serveProjects(request, env, { fixture, now = new Date() } = {}) {
  const res = await env.ASSETS.fetch(request);
  const type = res.headers.get("content-type") || "";
  if (!res.ok || !type.includes("text/html")) return res;

  const shell = await res.text();
  const a = shell.indexOf(MARK_START);
  const b = shell.indexOf(MARK_END);
  const headers = new Headers(res.headers);
  headers.delete("content-length");
  headers.delete("etag");
  if (a === -1 || b === -1 || b < a) return new Response(shell, { status: res.status, headers });

  const snapshot = await loadPublicSnapshot(env, { fixture });
  // A render failure must never turn into a 500: keep the shell's own message.
  let rows = null;
  try {
    rows = renderProjectRows(snapshot, now);
  } catch {
    rows = null;
  }
  if (rows === null) {
    headers.set("cache-control", "public, max-age=60");
    return new Response(shell, { status: res.status, headers });
  }
  const body = shell.slice(0, a + MARK_START.length) + rows + shell.slice(b);
  headers.set("cache-control", snapshot ? "public, max-age=300" : "public, max-age=60");
  return new Response(body, { status: res.status, headers });
}
