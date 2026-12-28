/**
 * Deck skip follows the track list the DJ currently sees, including the filter.
 */

export type PlaylistTrackRef = {
  id: string;
  title: string;
  artist: string;
  filePath: string;
};

export type VisibleTrackSkip<T extends { id: string }> = {
  index: number;
  canPrev: boolean;
  canNext: boolean;
  prev: T | null;
  next: T | null;
};

export function filterPlaylistTracks<T extends PlaylistTrackRef>(
  tracks: readonly T[],
  query: string,
): T[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return [...tracks];
  return tracks.filter((track) => {
    const hay = `${track.title} ${track.artist} ${track.filePath}`.toLowerCase();
    return hay.includes(needle);
  });
}

/**
 * Neighbours in the visible list. If the open track is filtered out, Next
 * enters at the first visible track and Prev at the last.
 */
export function visibleTrackSkip<T extends { id: string }>(
  visible: readonly T[],
  currentId: string | null,
): VisibleTrackSkip<T> {
  if (!visible.length) {
    return { index: -1, canPrev: false, canNext: false, prev: null, next: null };
  }
  const index = currentId ? visible.findIndex((track) => track.id === currentId) : -1;
  if (index < 0) {
    return {
      index: -1,
      canPrev: true,
      canNext: true,
      prev: visible[visible.length - 1] ?? null,
      next: visible[0] ?? null,
    };
  }
  return {
    index,
    canPrev: index > 0,
    canNext: index < visible.length - 1,
    prev: visible[index - 1] ?? null,
    next: visible[index + 1] ?? null,
  };
}
