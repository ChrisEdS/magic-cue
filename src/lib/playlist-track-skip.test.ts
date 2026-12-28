import assert from "node:assert/strict";
import test from "node:test";
import { filterPlaylistTracks, visibleTrackSkip } from "./playlist-track-skip.ts";

const tracks = [
  { id: "1", title: "Alpha", artist: "Ann", filePath: "/a.mp3" },
  { id: "2", title: "Bravo", artist: "Ann", filePath: "/b.mp3" },
  { id: "3", title: "Charlie", artist: "Cat", filePath: "/c.mp3" },
  { id: "4", title: "Delta", artist: "Ann", filePath: "/d.mp3" },
];

test("an empty filter keeps playlist order", () => {
  assert.deepEqual(
    filterPlaylistTracks(tracks, "  ").map((track) => track.id),
    ["1", "2", "3", "4"],
  );
});

test("filter matches title, artist, or path and keeps remaining order", () => {
  assert.deepEqual(
    filterPlaylistTracks(tracks, "ann").map((track) => track.id),
    ["1", "2", "4"],
  );
  assert.deepEqual(
    filterPlaylistTracks(tracks, "char").map((track) => track.id),
    ["3"],
  );
});

test("skip stays inside the filtered list and disables at its ends", () => {
  const visible = filterPlaylistTracks(tracks, "ann");
  const first = visibleTrackSkip(visible, "1");
  assert.equal(first.canPrev, false);
  assert.equal(first.canNext, true);
  assert.equal(first.next?.id, "2");

  const middle = visibleTrackSkip(visible, "2");
  assert.equal(middle.prev?.id, "1");
  assert.equal(middle.next?.id, "4");
  assert.equal(middle.canPrev, true);
  assert.equal(middle.canNext, true);

  const last = visibleTrackSkip(visible, "4");
  assert.equal(last.canPrev, true);
  assert.equal(last.canNext, false);
  assert.equal(last.prev?.id, "2");
});

test("skip does not walk hidden tracks between filtered matches", () => {
  const visible = filterPlaylistTracks(tracks, "ann");
  const fromBravo = visibleTrackSkip(visible, "2");
  assert.equal(fromBravo.next?.id, "4");
  assert.notEqual(fromBravo.next?.id, "3");
});

test("a filtered-out open track can still step into the visible list", () => {
  const visible = filterPlaylistTracks(tracks, "ann");
  const skip = visibleTrackSkip(visible, "3");
  assert.equal(skip.index, -1);
  assert.equal(skip.canPrev, true);
  assert.equal(skip.canNext, true);
  assert.equal(skip.prev?.id, "4");
  assert.equal(skip.next?.id, "1");
});

test("an empty visible list disables skip", () => {
  const skip = visibleTrackSkip(filterPlaylistTracks(tracks, "zzz"), "1");
  assert.equal(skip.canPrev, false);
  assert.equal(skip.canNext, false);
  assert.equal(skip.prev, null);
  assert.equal(skip.next, null);
});
