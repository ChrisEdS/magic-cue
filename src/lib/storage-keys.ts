/** localStorage / cookie / event keys. */

export const LANG_STORAGE_KEY = "magic-cue-lang";
export const LANG_STORAGE_KEY_LEGACY = "magic-cue-lang";
export const LANG_COOKIE = "magic-cue-lang";
export const LANG_COOKIE_LEGACY = "magic-cue-lang";
export const LANG_EVENT = "magic-cue-lang";

export const STICK_IDB_NAME = "magic-cue-stick";
export const STICK_IDB_NAME_LEGACY = "magic-cue-stick";

export const QUANTIZE_STORAGE_KEY = "magic-cue-quantize";
export const LEARNED_MAGIC_STORAGE_KEY = "magic-cue-learned";
/** sessionStorage: unsaved cue drafts and pad undo for the current stick. */
export const CUE_DRAFT_SESSION_KEY = "magic-cue-session-drafts";

export function readLocal(key: string, legacy: string): string | null {
  if (typeof localStorage === "undefined") return null;
  const current = localStorage.getItem(key);
  if (current != null) return current;
  const old = localStorage.getItem(legacy);
  if (old != null) {
    try {
      localStorage.setItem(key, old);
    } catch {
      /* quota */
    }
    return old;
  }
  return null;
}

export function writeLocal(key: string, value: string): void {
  if (typeof localStorage === "undefined") return;
  localStorage.setItem(key, value);
}
