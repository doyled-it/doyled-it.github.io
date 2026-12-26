// Reads the homelab snapshot (written by the homelab checker) from KV. Called
// only by the overview route and only after the Access JWT has been verified.
// Returns null for anything that is not a version 1 homelab snapshot.

export const HOMELAB_SNAPSHOT_KEY = "homelab";

export async function loadHomelabSnapshot(env = {}) {
  const kv = env?.OVERVIEW_PRIVATE;
  if (!kv || typeof kv.get !== "function") return null;
  let snap;
  try {
    snap = await kv.get(HOMELAB_SNAPSHOT_KEY, "json");
  } catch {
    return null;
  }
  if (!snap || typeof snap !== "object" || snap.kind !== "homelab" || snap.schemaVersion !== 1) return null;
  return snap;
}
