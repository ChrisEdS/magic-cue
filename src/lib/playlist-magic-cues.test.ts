import assert from "node:assert/strict";
import test from "node:test";
import { beatsFromBpm, type AnlzPhrase, type PhraseName } from "./anlz-cues.ts";
import {
  applyCuePresenceToStickSets,
  hasKnownCues,
  libraryMagicTrackGroups,
  playlistMagicCuesForTrack,
  playlistMagicPreset,
  preserveKnownCues,
  readPlaylistCueCoverage,
  scanPlaylistMagic,
  stickCueCoverage,
  stickTracksForMagic,
  tracksForMagicSelection,
  tracksForPlaylistMagicWrite,
  uniqueStickTracksByPath,
  uniqueStickTracksFromSets,
  unreadStickTracksForCues,
  learnPlaylistMagic,
  writePlaylistMagic,
  type PlaylistMagicIo,
  type PlaylistMagicReady,
  type PlaylistMagicScan,
} from "./playlist-magic-cues.ts";
import { getLearnedMagicRules, setLearnedMagicRules } from "./magic-preset-store.ts";
import type { RekordboxStickSet, StickTrack } from "./rekordbox-stick.ts";

function phrase(name: PhraseName, timeMs: number, endMs: number): AnlzPhrase {
  return { beat: 1, endBeat: 2, timeMs, endMs, name };
}

const beats = beatsFromBpm(120, 180_000);
const song = [
  phrase("intro", 0, 64_000),
  phrase("chorus", 64_000, 96_000),
  phrase("down", 96_000, 112_000),
  phrase("chorus2", 112_000, 144_000),
  phrase("outro", 144_000, 180_000),
];

function ready(overrides: Partial<PlaylistMagicReady> = {}): PlaylistMagicReady {
  return {
    pdbId: 1,
    filePath: "/Contents/A.mp3",
    beats,
    phrases: song,
    hasCues: false,
    cues: [],
    ...overrides,
  };
}

test("Mix, Out, and Phase presets stay on the three maps", () => {
  assert.equal(playlistMagicPreset("mix").id, "mix");
  assert.equal(playlistMagicPreset("mix").pass, "play");
  assert.equal(playlistMagicPreset("out").id, "out");
  assert.equal(playlistMagicPreset("out").pass, "skip");
  assert.equal(playlistMagicPreset("phase").id, "phase");
});

test("Learn pass uses the learned custom map", () => {
  setLearnedMagicRules([{ pad: 0, kind: "section", role: "intro", occurrence: 1, offsetBars: 0 }]);
  try {
    const preset = playlistMagicPreset("learn");
    assert.equal(preset.id, "custom");
    assert.equal(preset.rules?.[0]?.pad, 0);
    const cues = playlistMagicCuesForTrack({ phrases: song, beats }, "learn", (key) => key);
    assert.ok(cues.some((cue) => cue.slot === 0));
  } finally {
    setLearnedMagicRules(null);
  }
});

test("learnPlaylistMagic stores rules from cued tracks and skips empty ones", async () => {
  setLearnedMagicRules(null);
  const io: PlaylistMagicIo = {
    readBeats: async () => beats,
    readPhrases: async () => song,
    readCues: async (_pdbId, path) => {
      if (path.endsWith("empty.mp3")) return [];
      return [
        { slot: 0, timeMs: 0, name: "A" },
        { slot: 1, timeMs: 64_000, name: "B" },
      ];
    },
    writeCues: async () => "written",
  };
  const none = await learnPlaylistMagic([{ pdbId: 1, filePath: "/Contents/empty.mp3" }], io);
  assert.equal(none.saved, false);
  assert.equal(none.samples, 0);
  assert.equal(getLearnedMagicRules(), null);
  const learned = await learnPlaylistMagic(
    [
      { pdbId: 1, filePath: "/Contents/a.mp3" },
      { pdbId: 2, filePath: "/Contents/b.mp3" },
    ],
    io,
  );
  assert.equal(learned.saved, true);
  assert.equal(learned.samples, 2);
  assert.ok(learned.pads >= 1);
  assert.equal(getLearnedMagicRules()?.length, learned.pads);
  setLearnedMagicRules(null);
});

test("Mix lands mix-in at intro end; Out mixes in later and keeps section exits", () => {
  const mix = playlistMagicCuesForTrack({ phrases: song, beats }, "mix", (key) => key);
  const out = playlistMagicCuesForTrack({ phrases: song, beats }, "out", (key) => key);
  assert.equal(mix[0]?.timeMs, 0);
  assert.equal(out[0]?.timeMs, 0);
  assert.ok(mix.some((cue) => cue.timeMs === 64_000 && cue.name === "crates.player.structure.entry"));
  assert.ok(out.some((cue) => cue.timeMs === 64_000));
  assert.ok(out.some((cue) => cue.name === "crates.player.structure.dropEnd"));
  assert.notDeepEqual(
    mix.map((cue) => cue.name),
    out.map((cue) => cue.name),
  );
  assert.equal(mix.at(-1)?.name, "crates.player.structure.outro");
  assert.equal(out.at(-1)?.name, "crates.player.structure.outro");
});

test("Phase writes only A–D start, mix-in, drop, outro", () => {
  const phase = playlistMagicCuesForTrack({ phrases: song, beats }, "phase", (key) => key);
  assert.deepEqual(
    phase.map((cue) => cue.slot),
    [0, 1, 2, 3],
  );
  assert.equal(phase[0]?.name, "crates.player.structure.start");
  assert.equal(phase[1]?.name, "crates.player.structure.entry");
  assert.equal(phase[2]?.name, "crates.player.structure.drop");
  assert.equal(phase[3]?.name, "crates.player.structure.outro");
});

test("skip leaves tracks that already have A–H; replace includes them", () => {
  const scan: PlaylistMagicScan = {
    ready: [ready({ pdbId: 1, filePath: "/a", hasCues: true }), ready({ pdbId: 2, filePath: "/b", hasCues: false })],
    existingCount: 1,
    skipped: [{ filePath: "/c", reason: "no-phrases" }],
  };
  assert.deepEqual(
    tracksForPlaylistMagicWrite(scan, "skip").map((track) => track.pdbId),
    [2],
  );
  assert.deepEqual(
    tracksForPlaylistMagicWrite(scan, "replace").map((track) => track.pdbId),
    [1, 2],
  );
});

test("scan skips missing paths, grids, and phrases", async () => {
  const io: PlaylistMagicIo = {
    readBeats: async (_pdbId, path) => {
      if (path.endsWith("nobeats.mp3")) return [];
      return beats;
    },
    readPhrases: async (_pdbId, _beats, path) => {
      if (path.endsWith("nophrase.mp3")) return [];
      return song;
    },
    readCues: async (_pdbId, path) => {
      if (path.endsWith("cued.mp3")) return [{ slot: 0, timeMs: 0, name: "A" }];
      return [];
    },
    writeCues: async () => "written",
  };
  const scan = await scanPlaylistMagic(
    [
      { pdbId: 1, filePath: "" },
      { pdbId: 2, filePath: "/Contents/nobeats.mp3" },
      { pdbId: 3, filePath: "/Contents/nophrase.mp3" },
      { pdbId: 4, filePath: "/Contents/fresh.mp3" },
      { pdbId: 5, filePath: "/Contents/cued.mp3" },
    ],
    io,
  );
  assert.deepEqual(
    scan.skipped.map((item) => item.reason),
    ["no-path", "no-grid", "no-phrases"],
  );
  assert.equal(scan.ready.length, 2);
  assert.equal(scan.existingCount, 1);
  assert.equal(scan.ready.find((track) => track.filePath.endsWith("cued.mp3"))?.hasCues, true);
});

test("write only stores Mix/Out maps for the chosen tracks", async () => {
  const wrote: string[] = [];
  const io: PlaylistMagicIo = {
    readBeats: async () => beats,
    readPhrases: async () => song,
    readCues: async () => (wrote.length ? [{ slot: 0, timeMs: 0, name: "Start" }] : []),
    writeCues: async (_pdbId, cues, path) => {
      wrote.push(path);
      assert.ok(cues.length > 0);
      assert.equal(cues[0]?.timeMs, 0);
      return "written";
    },
  };
  const result = await writePlaylistMagic(
    [ready({ filePath: "/a" }), ready({ pdbId: 2, filePath: "/b" })],
    "mix",
    (key) => key,
    io,
  );
  assert.deepEqual(wrote, ["/a", "/b"]);
  assert.equal(result.written.length, 2);
  assert.equal(result.failed, 0);
});

test("write reports progress and stops before the next file when cancelled", async () => {
  const wrote: string[] = [];
  const progress: Array<[number, number]> = [];
  let cancelled = false;
  const io: PlaylistMagicIo = {
    readBeats: async () => beats,
    readPhrases: async () => song,
    readCues: async () => (wrote.length ? [{ slot: 0, timeMs: 0, name: "Start" }] : []),
    writeCues: async (_pdbId, _cues, path) => {
      wrote.push(path);
      cancelled = true;
      return "written";
    },
    isCancelled: () => cancelled,
  };
  const result = await writePlaylistMagic(
    [ready({ filePath: "/a" }), ready({ pdbId: 2, filePath: "/b" })],
    "mix",
    (key) => key,
    io,
    (done, total) => progress.push([done, total]),
  );
  assert.deepEqual(wrote, ["/a"]);
  assert.equal(result.written.length, 1);
  assert.deepEqual(progress[0], [0, 2]);
  assert.deepEqual(progress.at(-1), [1, 2]);
});

test("scan reports progress for every title", async () => {
  const progress: number[] = [];
  const io: PlaylistMagicIo = {
    readBeats: async () => beats,
    readPhrases: async () => song,
    readCues: async () => [],
    writeCues: async () => "written",
  };
  await scanPlaylistMagic(
    [
      { pdbId: 1, filePath: "/a.mp3" },
      { pdbId: 2, filePath: "/b.mp3" },
    ],
    io,
    (done) => progress.push(done),
  );
  assert.deepEqual(progress, [0, 1, 2]);
});

test("stick playlist rows with empty paths are left out of the batch", () => {
  assert.deepEqual(
    stickTracksForMagic([
      { id: "12", filePath: "/Contents/A.mp3" },
      { id: "13", filePath: "  " },
      { id: "x", filePath: "/Contents/B.mp3" },
    ]),
    [
      { pdbId: 12, filePath: "/Contents/A.mp3" },
      { pdbId: 0, filePath: "/Contents/B.mp3" },
    ],
  );
});

function stickTrack(partial: Partial<StickTrack> & Pick<StickTrack, "id" | "filePath">): StickTrack {
  return {
    title: "Night",
    artist: "Ada",
    album: "",
    bpm: "124",
    keyRaw: "8A",
    keyCamelot: "8A",
    durationMs: 1,
    comment: "",
    ...partial,
  };
}

function stickSet(
  partial: Partial<RekordboxStickSet> & Pick<RekordboxStickSet, "id">,
): RekordboxStickSet {
  return {
    name: "Deep",
    path: "Playlists/Deep",
    kind: "playlist",
    missing: 0,
    tracks: [],
    ...partial,
  };
}

test("cue coverage counts only tracks that already have A–H", () => {
  assert.equal(hasKnownCues({}), false);
  assert.equal(hasKnownCues({ hasCues: false }), false);
  assert.equal(hasKnownCues({ hasCues: true }), true);
  assert.deepEqual(stickCueCoverage([]), { known: 0, total: 0 });
  assert.deepEqual(
    stickCueCoverage([{ hasCues: true }, { hasCues: false }, {}]),
    { known: 1, total: 3 },
  );
});

test("unread cue tracks skip paths already known on any playlist copy", () => {
  const sets = [
    stickSet({
      id: "playlist:1",
      tracks: [
        stickTrack({ id: "1", filePath: "/a.mp3", hasCues: true }),
        stickTrack({ id: "2", filePath: "/b.mp3" }),
        stickTrack({ id: "3", filePath: "  " }),
      ],
    }),
    stickSet({
      id: "playlist:2",
      tracks: [
        stickTrack({ id: "2", filePath: "/b.mp3" }),
        stickTrack({ id: "4", filePath: "/c.mp3" }),
      ],
    }),
  ];
  assert.deepEqual(unreadStickTracksForCues(sets), [
    { pdbId: 2, filePath: "/b.mp3" },
    { pdbId: 4, filePath: "/c.mp3" },
  ]);
});

test("read playlist cue coverage is path-first and treats empty ANLZ as missing", async () => {
  const reads: string[] = [];
  const io: Pick<PlaylistMagicIo, "readCues"> = {
    readCues: async (_pdbId, path) => {
      reads.push(path);
      if (path.endsWith("cued.mp3")) return [{ slot: 0, timeMs: 0, name: "A" }];
      return [];
    },
  };
  const presence = await readPlaylistCueCoverage(
    [
      { pdbId: 1, filePath: "/Contents/cued.mp3" },
      { pdbId: 1, filePath: "/Contents/cued.mp3" },
      { pdbId: 2, filePath: "/Contents/empty.mp3" },
      { pdbId: 3, filePath: "  " },
    ],
    io,
  );
  assert.equal(reads.sort().join("\n"), ["/Contents/cued.mp3", "/Contents/empty.mp3"].join("\n"));
  assert.equal(presence.get("/Contents/cued.mp3"), true);
  assert.equal(presence.get("/Contents/empty.mp3"), false);
});

test("a cue read error leaves the path unknown instead of empty", async () => {
  const io: Pick<PlaylistMagicIo, "readCues"> = {
    readCues: async (_pdbId, path) => {
      if (path.endsWith("bad.mp3")) throw new Error("truncated");
      return [];
    },
  };
  const presence = await readPlaylistCueCoverage(
    [
      { pdbId: 1, filePath: "/Contents/bad.mp3" },
      { pdbId: 2, filePath: "/Contents/ok.mp3" },
    ],
    io,
  );
  assert.equal(presence.has("/Contents/bad.mp3"), false);
  assert.equal(presence.get("/Contents/ok.mp3"), false);
});

test("read playlist cue coverage reports done/total while files open", async () => {
  const ticks: Array<[number, number]> = [];
  const io: Pick<PlaylistMagicIo, "readCues"> = {
    readCues: async () => [{ slot: 0, timeMs: 0, name: "A" }],
  };
  await readPlaylistCueCoverage(
    [
      { pdbId: 1, filePath: "/a.mp3" },
      { pdbId: 2, filePath: "/b.mp3" },
      { pdbId: 3, filePath: "/c.mp3" },
    ],
    io,
    (done, total) => {
      ticks.push([done, total]);
    },
  );
  assert.deepEqual(ticks[0], [0, 3]);
  assert.deepEqual(ticks.at(-1), [3, 3]);
  assert.equal(ticks.length, 4);
});

test("apply cue presence stamps matching paths and preserve keeps them across a pdb reread", () => {
  const sets = [
    stickSet({
      id: "playlist:1",
      tracks: [
        stickTrack({ id: "1", filePath: "/a.mp3" }),
        stickTrack({ id: "2", filePath: "/b.mp3" }),
      ],
    }),
    stickSet({
      id: "playlist:2",
      tracks: [stickTrack({ id: "1", filePath: "/a.mp3" })],
    }),
  ];
  const stamped = applyCuePresenceToStickSets(
    sets,
    new Map([
      ["/a.mp3", true],
      ["/b.mp3", false],
    ]),
    "playlist:1",
  );
  assert.equal(stamped[0].tracks[0].hasCues, true);
  assert.equal(stamped[0].tracks[1].hasCues, false);
  assert.equal(stamped[1].tracks[0].hasCues, undefined);
  const reread = [
    stickSet({
      id: "playlist:1",
      tracks: [
        stickTrack({ id: "1", filePath: "/a.mp3" }),
        stickTrack({ id: "2", filePath: "/b.mp3" }),
      ],
    }),
  ];
  const kept = preserveKnownCues(stamped, reread);
  assert.equal(kept[0].tracks[0].hasCues, true);
  assert.equal(kept[0].tracks[1].hasCues, false);
});

test("unique stick tracks keep one path and treat any cued copy as known", () => {
  assert.deepEqual(
    uniqueStickTracksByPath([
      { id: "1", filePath: "/a.mp3", hasCues: false },
      { id: "1", filePath: "/a.mp3", hasCues: true },
      { id: "2", filePath: "/b.mp3" },
      { id: "3", filePath: "  " },
      { id: "2", filePath: "/b.mp3", hasCues: false },
    ]),
    [
      { id: "1", filePath: "/a.mp3", hasCues: true },
      { id: "2", filePath: "/b.mp3", hasCues: false },
    ],
  );
});

test("library Magic Cue groups assign each file to the first playlist", () => {
  const deep = stickSet({
    id: "playlist:1",
    tracks: [
      stickTrack({ id: "1", filePath: "/a.mp3", hasCues: true }),
      stickTrack({ id: "2", filePath: "/b.mp3", hasCues: false }),
    ],
  });
  const night = stickSet({
    id: "playlist:2",
    tracks: [
      stickTrack({ id: "2", filePath: "/b.mp3" }),
      stickTrack({ id: "4", filePath: "/c.mp3" }),
    ],
  });
  const unique = uniqueStickTracksFromSets([deep, night]);
  assert.deepEqual(
    unique.map((track) => track.filePath),
    ["/a.mp3", "/b.mp3", "/c.mp3"],
  );
  assert.equal(unique.find((track) => track.filePath === "/a.mp3")?.hasCues, true);

  const missing = libraryMagicTrackGroups([deep, night], "missing");
  assert.deepEqual(
    missing.map((group) => [group.set.id, group.tracks.map((track) => track.filePath)]),
    [
      ["playlist:1", ["/b.mp3"]],
      ["playlist:2", ["/c.mp3"]],
    ],
  );

  const all = libraryMagicTrackGroups([deep, night], "all");
  assert.deepEqual(
    all.map((group) => [group.set.id, group.tracks.map((track) => track.filePath)]),
    [
      ["playlist:1", ["/a.mp3", "/b.mp3"]],
      ["playlist:2", ["/c.mp3"]],
    ],
  );
});

test("selected Magic Cue tracks honor missing vs replace", () => {
  const tracks = [
    stickTrack({ id: "1", filePath: "/a.mp3", hasCues: true }),
    stickTrack({ id: "2", filePath: "/b.mp3", hasCues: false }),
    stickTrack({ id: "3", filePath: "/c.mp3" }),
  ];
  assert.deepEqual(
    tracksForMagicSelection(tracks, ["1", "2", "9"], "missing").map((track) => track.id),
    ["2"],
  );
  assert.deepEqual(
    tracksForMagicSelection(tracks, new Set(["1", "2"]), "all").map((track) => track.filePath),
    ["/a.mp3", "/b.mp3"],
  );
});
