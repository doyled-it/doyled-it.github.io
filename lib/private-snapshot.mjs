// Reads the private overview snapshot from KV. Called only by the overview
// route and only after the Access JWT has been verified. There is no static
// sample path here: local dev uses a separate harness script under
// scripts/ that injects its own KV double.

export const PRIVATE_SNAPSHOT_KEY = "private";

export async function loadPrivateSnapshot(env = {}) {
  const kv = env.OVERVIEW_PRIVATE;
  if (!kv || typeof kv.get !== "function") return null;
  let snap;
  try {
    snap = await kv.get(PRIVATE_SNAPSHOT_KEY, "json");
  } catch {
    return null;
  }
  if (!snap || typeof snap !== "object" || snap.kind !== "private" || snap.schemaVersion !== 1) return null;
  return snap;
}
