import type { MessageKey } from "@/lib/i18n/core";
import type { CueRestoreStatus, CueStickStatus } from "@/lib/stick-cues";

export function cueWriteMessageKey(status: CueStickStatus): MessageKey {
  if (status === "written") return "deck.saved";
  if (status === "missing") return "deck.saveMissing";
  if (status === "missing-hot-tag") return "deck.saveNoHotTag";
  if (status === "truncated") return "deck.saveTruncated";
  if (status === "corrupt") return "deck.saveCorrupt";
  if (status === "unsupported") return "deck.saveUnsupported";
  if (status === "backup-failed") return "deck.saveBackupFailed";
  if (status === "invalid-cues") return "deck.saveInvalidCues";
  if (status === "no-grid") return "deck.noGrid";
  if (status === "rollback-failed") return "deck.saveRollbackFailed";
  if (status === "stale") return "deck.saveStale";
  if (status === "rekordbox") return "deck.saveRekordbox";
  if (status === "busy") return "deck.saveBusy";
  if (status === "locked") return "deck.saveLocked";
  return "deck.saveFailed";
}

export function cueRestoreMessageKey(status: CueRestoreStatus): MessageKey {
  if (status === "restored") return "deck.restored";
  if (status === "missing") return "deck.restoreMissing";
  if (status === "stale") return "deck.restoreStale";
  if (status === "rekordbox") return "deck.saveRekordbox";
  if (status === "busy") return "deck.saveBusy";
  if (status === "locked") return "deck.saveLocked";
  return "deck.restoreFailed";
}
