/**
 * Explicit hot-cue rules for Magic Cue.
 * Mix / Out / Phase placement stays in magic-cue.ts; this module owns
 * slot validity, skip vs replace, and write gates.
 */

import { CUE_SLOT_COUNT } from "@/lib/cue-types";
import type { AnlzBeat, AnlzCue } from "@/lib/anlz-cues";
import { barSpanMs } from "@/lib/phrase-map";

export type CueConflictMode = "skip" | "replace";

export type HotCueIssue =
  | "slot"
  | "duplicate"
  | "time"
  | "end"
  | "count"
  | "offset";

export type CueWriteGate =
  | { ok: true }
  | { ok: false; issue: HotCueIssue | "no-grid" | "no-phrases" };

/** Mix uses section starts and an early mix-in. Out uses section exits and a later mix-in. */
export const MAGIC_PASS_RULES = {
  mix: {
    pass: "play" as const,
    mixIn: "early" as const,
    body: "section-starts" as const,
  },
  out: {
    pass: "skip" as const,
    mixIn: "late" as const,
    body: "section-exits" as const,
  },
  phase: {
    pads: "A-D" as const,
    clearsEH: true,
  },
} as const;

export function trackHasHotCues(cues: readonly AnlzCue[] | null | undefined): boolean {
  return Boolean(cues?.length);
}

/** Fehlend: any existing A–H leaves the track untouched. Ersetzen: whole set is rewritten. */
export function shouldWriteMagic(
  existing: readonly AnlzCue[] | null | undefined,
  mode: CueConflictMode,
): boolean {
  if (mode === "replace") return true;
  return !trackHasHotCues(existing);
}

export function validateHotCues(cues: readonly AnlzCue[]): HotCueIssue | null {
  if (cues.length > CUE_SLOT_COUNT) return "count";
  const used = new Set<number>();
  for (const cue of cues) {
    const slot = cue.slot;
    if (!Number.isInteger(slot) || slot < 0 || slot >= CUE_SLOT_COUNT) return "slot";
    if (used.has(slot)) return "duplicate";
    used.add(slot);
    if (!Number.isFinite(cue.timeMs) || cue.timeMs < 0 || cue.timeMs > 0xffffffff) return "time";
    if (cue.endMs != null && (!Number.isFinite(cue.endMs) || cue.endMs <= cue.timeMs)) return "end";
  }
  return null;
}

function lastBeatMs(beats: readonly AnlzBeat[]): number {
  return beats.reduce((max, beat) => Math.max(max, beat.timeMs), 0);
}

/**
 * Offsets must be >= 0. With a duration, they must sit on the track
 * (one bar of slack). Without duration but with a grid, last beat + one bar.
 * Hand-save without a grid only checks the finite non-negative range.
 */
export function cueOffsetsPlausible(
  cues: readonly AnlzCue[],
  options: { durationMs?: number; beats?: readonly AnlzBeat[] | null } = {},
): boolean {
  const duration = options.durationMs;
  const beats = options.beats ?? [];
  let limit = 0xffffffff;
  if (duration != null && Number.isFinite(duration) && duration > 0) {
    const slack = beats.length ? Math.max(1, Math.round(barSpanMs(beats[0]?.timeMs ?? 0, beats))) : 1000;
    limit = duration + slack;
  } else if (beats.length) {
    const last = lastBeatMs(beats);
    const slack = Math.max(1, Math.round(barSpanMs(beats[0]?.timeMs ?? 0, beats)));
    limit = last + slack;
  }
  return cues.every((cue) => cue.timeMs <= limit && (cue.endMs == null || cue.endMs <= limit + 0));
}

export function gateMagicWrite(input: {
  beats: readonly AnlzBeat[] | null | undefined;
  phrases: readonly unknown[] | null | undefined;
  cues: readonly AnlzCue[];
  durationMs?: number;
}): CueWriteGate {
  if (!input.beats?.length) return { ok: false, issue: "no-grid" };
  if (!input.phrases?.length) return { ok: false, issue: "no-phrases" };
  const issue = validateHotCues(input.cues);
  if (issue) return { ok: false, issue };
  if (!cueOffsetsPlausible(input.cues, { durationMs: input.durationMs, beats: input.beats })) {
    return { ok: false, issue: "offset" };
  }
  return { ok: true };
}

export function gateHandWrite(input: {
  beats?: readonly AnlzBeat[] | null;
  cues: readonly AnlzCue[];
  durationMs?: number;
}): CueWriteGate {
  const issue = validateHotCues(input.cues);
  if (issue) return { ok: false, issue };
  if (
    !cueOffsetsPlausible(input.cues, {
      durationMs: input.durationMs,
      beats: input.durationMs ? input.beats : null,
    })
  ) {
    return { ok: false, issue: "offset" };
  }
  return { ok: true };
}
