// The one seam between the /projects/ page and wherever the public snapshot
// lives. Today: the OVERVIEW_PUBLIC KV binding when it exists, or a fixture
// when SNAPSHOT_SOURCE is "fixture" (local dev and tests only). Anything
// else, including a KV error, gives null and the page shows its plain
// "unavailable" message.

export const SNAPSHOT_KEY = "public";

export async function loadPublicSnapshot(env = {}, { fixture } = {}) {
  let snap = null;
  if (env.SNAPSHOT_SOURCE === "fixture") snap = fixture ?? null;
  else if (env.OVERVIEW_PUBLIC && typeof env.OVERVIEW_PUBLIC.get === "function") {
    try {
      snap = await env.OVERVIEW_PUBLIC.get(SNAPSHOT_KEY, "json");
    } catch {
      return null;
    }
  }
  if (!snap || snap.kind !== "public" || snap.schemaVersion !== 1) return null;
  return snap;
}
