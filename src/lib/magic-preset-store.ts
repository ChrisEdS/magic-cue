import type { MagicRule, MagicTargetKind } from "@/lib/magic-cue";
import { LEARNED_MAGIC_STORAGE_KEY } from "@/lib/storage-keys";

type Listener = () => void;

const listeners = new Set<Listener>();
const KINDS = new Set<MagicTargetKind>(["section", "mixIn", "mixOut", "audioStart"]);

export type LearnedMagicStored = {
  rules: MagicRule[];
  tracks: number;
};

function isMagicRule(value: unknown): value is MagicRule {
  if (!value || typeof value !== "object") return false;
  const rule = value as MagicRule;
  if (!Number.isInteger(rule.pad) || rule.pad < 0) return false;
  if (!KINDS.has(rule.kind)) return false;
  return true;
}

export function parseLearnedMagicStored(raw: string | null | undefined): LearnedMagicStored | null {
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return null;
    const record = parsed as { rules?: unknown; tracks?: unknown };
    if (!Array.isArray(record.rules)) return null;
    const rules = record.rules.filter(isMagicRule);
    if (!rules.length) return null;
    const tracks = typeof record.tracks === "number" && Number.isFinite(record.tracks) ? record.tracks : 0;
    return { rules, tracks };
  } catch {
    return null;
  }
}

function readStored(): LearnedMagicStored | null {
  if (typeof localStorage === "undefined") return null;
  try {
    return parseLearnedMagicStored(localStorage.getItem(LEARNED_MAGIC_STORAGE_KEY));
  } catch {
    return null;
  }
}

function writeStored(next: MagicRule[] | null, tracks: number) {
  if (typeof localStorage === "undefined") return;
  try {
    if (!next?.length) {
      localStorage.removeItem(LEARNED_MAGIC_STORAGE_KEY);
      return;
    }
    const payload: LearnedMagicStored = { rules: next, tracks };
    localStorage.setItem(LEARNED_MAGIC_STORAGE_KEY, JSON.stringify(payload));
  } catch {
    /* quota / private mode */
  }
}

const hydrated = readStored();
let rules: MagicRule[] | null = hydrated?.rules ?? null;
let learnedFrom = hydrated?.tracks ?? 0;

export function setLearnedMagicRules(next: MagicRule[] | null, tracks = 0) {
  rules = next?.length ? next : null;
  learnedFrom = next?.length ? tracks : 0;
  writeStored(rules, learnedFrom);
  for (const listener of listeners) listener();
}

export function getLearnedMagicRules(): MagicRule[] | null {
  return rules;
}

export function getLearnedMagicCount(): number {
  return learnedFrom;
}

export function subscribeLearnedMagic(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
