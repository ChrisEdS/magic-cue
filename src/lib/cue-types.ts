/** Hot cues on a track. Eight slots, same limit as a CDJ. */
export type TrackCue = {
  slot: number;
  timeMs: number;
  name: string;
  /** Loop end. Absent for a point cue. */
  endMs?: number;
};

/** Memory cues. Markers without pad letters, ten at most, same ceiling as a CDJ. */
export type MemoryCue = {
  timeMs: number;
  name: string;
};

export const MEMORY_CUE_LIMIT = 10;

export const CUE_SLOT_COUNT = 8;

export const CUE_COLORS = [
  "#3dd68c",
  "#f472b6",
  "#60a5fa",
  "#fbbf24",
  "#a78bfa",
  "#fb7185",
  "#2dd4bf",
  "#f97316",
] as const;
