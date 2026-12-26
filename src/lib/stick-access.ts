import {
  loadPersistedStickHandle,
  stickPermission,
  type PersistableDir,
} from "@/lib/stick-session";

/** Prompt once for batch readwrite on the stick root. */
export async function ensureStickWriteAccess(
  handle?: PersistableDir | null,
): Promise<PersistableDir | null> {
  const root = handle ?? (await loadPersistedStickHandle().catch(() => null));
  if (!root) return null;
  if (!(await stickPermission(root, "readwrite", true))) return null;
  return root;
}
