import assert from "node:assert/strict";
import test from "node:test";
import { CUE_DRAFT_SESSION_KEY } from "./storage-keys.ts";
import {
  bindCueDraftSession,
  clearCueDraft,
  cueDraftCount,
  getCueDraft,
  getCuePadHistory,
  listCueDrafts,
  resetCueDraftsForTests,
  saveCuePadHistory,
  settleCueDraftAfterWrite,
  subscribeCueDrafts,
  unbindCueDraftSession,
  upsertCueDraft,
  type CueDraft,
} from "./cue-draft-store.ts";

function draft(path: string, timeMs: number, liveMs = 0): CueDraft {
  return {
    filePath: path,
    pdbId: 1,
    trackId: path,
    title: path,
    cues: [{ slot: 0, timeMs, name: "A" }],
    expectedLiveCues: liveMs ? [{ slot: 0, timeMs: liveMs, name: "A" }] : [],
    durationMs: 180_000,
    requireGrid: false,
  };
}

function installSessionStorage(): Map<string, string> {
  const memory = new Map<string, string>();
  Object.defineProperty(globalThis, "sessionStorage", {
    configurable: true,
    value: {
      getItem: (key: string) => memory.get(key) ?? null,
      setItem: (key: string, value: string) => {
        memory.set(key, value);
      },
      removeItem: (key: string) => {
        memory.delete(key);
      },
    },
  });
  return memory;
}

test("drafts only keep tracks whose cues differ from the stick", () => {
  resetCueDraftsForTests();
  upsertCueDraft(draft("/a.mp3", 1000));
  upsertCueDraft({
    ...draft("/b.mp3", 0),
    cues: [],
    expectedLiveCues: [],
  });
  assert.equal(cueDraftCount(), 1);
  assert.equal(getCueDraft("/a.mp3")?.cues[0]?.timeMs, 1000);
  assert.equal(getCueDraft("/b.mp3"), null);
  assert.deepEqual(
    listCueDrafts().map((item) => item.filePath),
    ["/a.mp3"],
  );
});

test("clearing a draft drops it from the unsaved list", () => {
  resetCueDraftsForTests();
  upsertCueDraft(draft("/a.mp3", 1000));
  upsertCueDraft(draft("/c.mp3", 2000));
  clearCueDraft("/a.mp3");
  assert.equal(cueDraftCount(), 1);
  assert.equal(getCueDraft("/c.mp3")?.title, "/c.mp3");
});

test("a write that matches live cues clears the draft; later edits stay dirty", () => {
  resetCueDraftsForTests();
  upsertCueDraft(draft("/a.mp3", 1000));
  settleCueDraftAfterWrite("/a.mp3", [{ slot: 0, timeMs: 1000, name: "A" }]);
  assert.equal(getCueDraft("/a.mp3"), null);

  upsertCueDraft(draft("/a.mp3", 1500, 1000));
  settleCueDraftAfterWrite("/a.mp3", [{ slot: 0, timeMs: 1000, name: "A" }]);
  const kept = getCueDraft("/a.mp3");
  assert.ok(kept);
  assert.equal(kept.cues[0]?.timeMs, 1500);
  assert.equal(kept.expectedLiveCues[0]?.timeMs, 1000);
});

test("cached edits survive until the session write, including a later revisit", () => {
  resetCueDraftsForTests();
  upsertCueDraft(draft("/a.mp3", 1000));
  upsertCueDraft(draft("/b.mp3", 2500));
  assert.equal(getCueDraft("/a.mp3")?.cues[0]?.timeMs, 1000);
  upsertCueDraft(draft("/a.mp3", 1800));
  assert.equal(getCueDraft("/a.mp3")?.cues[0]?.timeMs, 1800);
  assert.equal(getCueDraft("/b.mp3")?.cues[0]?.timeMs, 2500);
  assert.equal(cueDraftCount(), 2);
});

test("subscribers see draft changes", () => {
  resetCueDraftsForTests();
  let ticks = 0;
  const stop = subscribeCueDrafts(() => {
    ticks += 1;
  });
  upsertCueDraft(draft("/a.mp3", 1000));
  assert.equal(ticks, 1);
  stop();
  upsertCueDraft(draft("/b.mp3", 2000));
  assert.equal(ticks, 1);
});

test("pad undo history stays with the track after a remount", () => {
  resetCueDraftsForTests();
  saveCuePadHistory("/a.mp3", {
    past: [[{ slot: 0, timeMs: 0, name: "A" }]],
    future: [],
  });
  saveCuePadHistory("/b.mp3", {
    past: [[{ slot: 1, timeMs: 500, name: "B" }]],
    future: [[{ slot: 1, timeMs: 900, name: "B" }]],
  });
  const restored = getCuePadHistory("/a.mp3");
  assert.equal(restored?.past[0]?.[0]?.timeMs, 0);
  assert.equal(getCuePadHistory("/b.mp3")?.future[0]?.[0]?.timeMs, 900);
  restored!.past[0]![0]!.timeMs = 42;
  assert.equal(getCuePadHistory("/a.mp3")?.past[0]?.[0]?.timeMs, 0);
});

test("undoing back to the live cues keeps redo history for that track", () => {
  resetCueDraftsForTests();
  upsertCueDraft(draft("/a.mp3", 1000));
  saveCuePadHistory("/a.mp3", {
    past: [],
    future: [[{ slot: 0, timeMs: 1000, name: "A" }]],
  });
  upsertCueDraft({
    ...draft("/a.mp3", 0),
    cues: [],
    expectedLiveCues: [],
  });
  assert.equal(getCueDraft("/a.mp3"), null);
  assert.equal(getCuePadHistory("/a.mp3")?.future[0]?.[0]?.timeMs, 1000);
});

test("a successful write drops that track's undo history", () => {
  resetCueDraftsForTests();
  upsertCueDraft(draft("/a.mp3", 1000));
  saveCuePadHistory("/a.mp3", {
    past: [[]],
    future: [],
  });
  settleCueDraftAfterWrite("/a.mp3", [{ slot: 0, timeMs: 1000, name: "A" }]);
  assert.equal(getCueDraft("/a.mp3"), null);
  assert.equal(getCuePadHistory("/a.mp3"), null);
});

test("sessionStorage restores unsaved cues and undo after a reload", () => {
  const memory = installSessionStorage();
  resetCueDraftsForTests();
  bindCueDraftSession("LE_BACKUP");
  upsertCueDraft(draft("/a.mp3", 1400));
  saveCuePadHistory("/a.mp3", {
    past: [[{ slot: 0, timeMs: 200, name: "A" }]],
    future: [],
  });
  assert.ok(memory.get(CUE_DRAFT_SESSION_KEY)?.includes("/a.mp3"));

  resetCueDraftsForTests();
  assert.equal(getCueDraft("/a.mp3"), null);
  bindCueDraftSession("LE_BACKUP");
  assert.equal(getCueDraft("/a.mp3")?.cues[0]?.timeMs, 1400);
  assert.equal(getCuePadHistory("/a.mp3")?.past[0]?.[0]?.timeMs, 200);
  assert.equal(cueDraftCount(), 1);
});

test("a different stick does not inherit another stick's cached drafts", () => {
  installSessionStorage();
  resetCueDraftsForTests();
  bindCueDraftSession("LE_BACKUP");
  upsertCueDraft(draft("/a.mp3", 1400));
  resetCueDraftsForTests();
  bindCueDraftSession("ChrisleBeat");
  assert.equal(getCueDraft("/a.mp3"), null);
  assert.equal(cueDraftCount(), 0);
});

test("a grid-only edit stays dirty even when the cues still match the stick", () => {
  resetCueDraftsForTests();
  const live = [
    { timeMs: 0, beat: 1 },
    { timeMs: 500, beat: 2 },
  ];
  upsertCueDraft({
    ...draft("/grid.mp3", 0),
    cues: [],
    expectedLiveCues: [],
    beats: [
      { timeMs: 10, beat: 1 },
      { timeMs: 510, beat: 2 },
    ],
    expectedLiveBeats: live,
  });
  assert.equal(cueDraftCount(), 1);
  assert.equal(getCueDraft("/grid.mp3")?.beats?.[0]?.timeMs, 10);
  settleCueDraftAfterWrite("/grid.mp3", [], live);
  assert.equal(getCueDraft("/grid.mp3")?.beats?.[0]?.timeMs, 10);
  settleCueDraftAfterWrite("/grid.mp3", [], [
    { timeMs: 10, beat: 1 },
    { timeMs: 510, beat: 2 },
  ]);
  assert.equal(getCueDraft("/grid.mp3"), null);
});

test("sessionStorage restores an unsaved beatgrid after a reload", () => {
  const memory = installSessionStorage();
  resetCueDraftsForTests();
  bindCueDraftSession("LE_BACKUP");
  upsertCueDraft({
    ...draft("/grid.mp3", 0),
    cues: [],
    expectedLiveCues: [],
    beats: [{ timeMs: 12, beat: 1 }],
    expectedLiveBeats: [{ timeMs: 0, beat: 1 }],
  });
  assert.ok(memory.get(CUE_DRAFT_SESSION_KEY)?.includes("/grid.mp3"));
  resetCueDraftsForTests();
  bindCueDraftSession("LE_BACKUP");
  assert.equal(getCueDraft("/grid.mp3")?.beats?.[0]?.timeMs, 12);
  assert.equal(getCueDraft("/grid.mp3")?.expectedLiveBeats?.[0]?.timeMs, 0);
  unbindCueDraftSession();
});

test("writing the session clears persisted drafts for those tracks", () => {
  const memory = installSessionStorage();
  resetCueDraftsForTests();
  bindCueDraftSession("LE_BACKUP");
  upsertCueDraft(draft("/a.mp3", 1400));
  upsertCueDraft(draft("/b.mp3", 1800));
  settleCueDraftAfterWrite("/a.mp3", [{ slot: 0, timeMs: 1400, name: "A" }]);
  const stored = memory.get(CUE_DRAFT_SESSION_KEY) ?? "";
  assert.equal(stored.includes("/a.mp3"), false);
  assert.equal(stored.includes("/b.mp3"), true);
  settleCueDraftAfterWrite("/b.mp3", [{ slot: 0, timeMs: 1800, name: "A" }]);
  assert.equal(memory.get(CUE_DRAFT_SESSION_KEY), undefined);
  unbindCueDraftSession();
});
