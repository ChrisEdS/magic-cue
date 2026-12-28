import assert from "node:assert/strict";
import test from "node:test";
import type { AnlzCue } from "./anlz-cues.ts";
import {
  cueDraftCount,
  getCueDraft,
  resetCueDraftsForTests,
  upsertCueDraft,
  type CueDraft,
} from "./cue-draft-store.ts";
import {
  dirtyCueDraftsForWrite,
  resetCueSaveQueueForTests,
  saveAllCueDrafts,
  saveCueDraft,
} from "./cue-save-queue.ts";
import type { DirLike } from "./rekordbox-stick-write.ts";
import type { CueStickStatus } from "./stick-cues.ts";

const root = { name: "STICK" } as DirLike;

function draft(path: string, timeMs: number): CueDraft {
  return {
    filePath: path,
    pdbId: path === "/b.mp3" ? 2 : 1,
    trackId: path,
    title: path,
    cues: [{ slot: 0, timeMs, name: "A" }],
    expectedLiveCues: [],
    durationMs: 180_000,
    requireGrid: false,
  };
}

test("cached edits stay until an explicit write succeeds", async () => {
  resetCueDraftsForTests();
  resetCueSaveQueueForTests();
  upsertCueDraft(draft("/a.mp3", 1200));
  assert.equal(getCueDraft("/a.mp3")?.cues[0]?.timeMs, 1200);
  const writes: string[] = [];
  const result = await saveCueDraft(root, "/a.mp3", {
    write: async (_root, _id, cues, filePath) => {
      writes.push(filePath);
      assert.equal(cues[0]?.timeMs, 1200);
      return "written";
    },
    read: async () => [{ slot: 0, timeMs: 1200, name: "A" }],
  });
  assert.equal(result?.status, "written");
  assert.deepEqual(writes, ["/a.mp3"]);
  assert.equal(getCueDraft("/a.mp3"), null);
  assert.equal(cueDraftCount(), 0);
});

test("a failed write leaves the cached draft unsaved", async () => {
  resetCueDraftsForTests();
  upsertCueDraft(draft("/a.mp3", 1200));
  const result = await saveCueDraft(root, "/a.mp3", {
    write: async () => "locked",
    read: async () => [],
  });
  assert.equal(result?.status, "locked");
  assert.equal(getCueDraft("/a.mp3")?.cues[0]?.timeMs, 1200);
});

test("bulk write selects every dirty track and reports each failure", async () => {
  resetCueDraftsForTests();
  upsertCueDraft(draft("/a.mp3", 1000));
  upsertCueDraft(draft("/b.mp3", 2000));
  assert.deepEqual(
    dirtyCueDraftsForWrite().map((item) => item.filePath),
    ["/a.mp3", "/b.mp3"],
  );
  const progress: number[] = [];
  const writes: string[] = [];
  const outcome = await saveAllCueDrafts(
    root,
    (step) => {
      progress.push(step.done);
    },
    {
      write: async (_root, _id, _cues, filePath): Promise<CueStickStatus> => {
        writes.push(filePath);
        return filePath === "/b.mp3" ? "stale" : "written";
      },
      read: async (_root, _id, filePath): Promise<AnlzCue[]> =>
        filePath === "/a.mp3" ? [{ slot: 0, timeMs: 1000, name: "A" }] : [],
    },
  );
  assert.deepEqual(writes, ["/a.mp3", "/b.mp3"]);
  assert.equal(outcome.written.length, 1);
  assert.equal(outcome.failed.length, 1);
  assert.equal(outcome.failed[0]?.filePath, "/b.mp3");
  assert.equal(outcome.failed[0]?.status, "stale");
  assert.equal(getCueDraft("/a.mp3"), null);
  assert.equal(getCueDraft("/b.mp3")?.cues[0]?.timeMs, 2000);
  assert.equal(progress[0], 0);
  assert.equal(progress.at(-1), 2);
});

test("a grid-only draft is written and then cleared", async () => {
  resetCueDraftsForTests();
  resetCueSaveQueueForTests();
  const live = [
    { timeMs: 0, beat: 1 },
    { timeMs: 500, beat: 2 },
  ];
  const next = [
    { timeMs: 8, beat: 1 },
    { timeMs: 508, beat: 2 },
  ];
  upsertCueDraft({
    filePath: "/grid.mp3",
    pdbId: 1,
    trackId: "/grid.mp3",
    title: "/grid.mp3",
    cues: [],
    expectedLiveCues: [],
    durationMs: 180_000,
    requireGrid: false,
    beats: next,
    expectedLiveBeats: live,
  });
  const writes: string[] = [];
  const result = await saveCueDraft(root, "/grid.mp3", {
    write: async (_root, _id, cues, filePath, options) => {
      writes.push(filePath);
      assert.deepEqual(cues, []);
      assert.deepEqual(options.beats, next);
      assert.deepEqual(options.expectedLiveBeats, live);
      return "written";
    },
    read: async () => [],
    readGrid: async () => next,
  });
  assert.equal(result?.status, "written");
  assert.deepEqual(writes, ["/grid.mp3"]);
  assert.equal(getCueDraft("/grid.mp3"), null);
});

test("unedited tracks never enter the session write", async () => {
  resetCueDraftsForTests();
  upsertCueDraft(draft("/a.mp3", 1000));
  const writes: string[] = [];
  await saveAllCueDrafts(root, undefined, {
    write: async (_root, _id, _cues, filePath) => {
      writes.push(filePath);
      return "written";
    },
    read: async () => [{ slot: 0, timeMs: 1000, name: "A" }],
  });
  assert.deepEqual(writes, ["/a.mp3"]);
  const skipped = await saveCueDraft(root, "/untouched.mp3", {
    write: async () => {
      throw new Error("must not write an unedited track");
    },
  });
  assert.equal(skipped, null);
  assert.deepEqual(dirtyCueDraftsForWrite(), []);
});
