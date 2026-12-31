import assert from "node:assert/strict";
import test from "node:test";
import {
  cancelWorkJob,
  energyJobForPlaylist,
  enqueueWork,
  magicJobForPlaylist,
  getWorkQueueSnapshot,
  isRunningWorkCancelled,
  moveQueuedWorkJob,
  playlistIdFromEnergyJobKey,
  reportWorkProgress,
  subscribeWorkQueue,
  workQueueDepth,
} from "./work-queue.ts";

test("enqueueWork runs heavy jobs one after another", async () => {
  const order: string[] = [];
  const first = enqueueWork(async () => {
    order.push("a-start");
    assert.equal(workQueueDepth() >= 1, true);
    await new Promise((resolve) => setTimeout(resolve, 20));
    order.push("a-end");
  });
  const second = enqueueWork(async () => {
    order.push("b");
  });
  assert.equal(workQueueDepth() >= 2, true);
  await Promise.all([first, second]);
  assert.deepEqual(order, ["a-start", "a-end", "b"]);
  assert.equal(workQueueDepth(), 0);
});

test("named work is deduplicated and exposes live positions", async () => {
  let release!: () => void;
  let runs = 0;
  const changed: number[] = [];
  const unsubscribe = subscribeWorkQueue(() => {
    changed.push(getWorkQueueSnapshot().count);
  });
  const first = enqueueWork(
    async () => {
      runs += 1;
      await new Promise<void>((resolve) => {
        release = resolve;
      });
      return 7;
    },
    { operation: "energy", key: "track-a", label: "Measure energy", target: "A" },
  );
  const duplicate = enqueueWork(
    async () => 9,
    { operation: "energy", key: "track-a", label: "Measure energy", target: "A" },
  );
  const second = enqueueWork(
    async () => 11,
    { operation: "energy", key: "track-b", label: "Measure energy", target: "B" },
  );
  assert.equal(first, duplicate);
  assert.equal(getWorkQueueSnapshot().count, 2);
  assert.equal(
    getWorkQueueSnapshot().jobs.find((job) => job.key === "track-b")?.position,
    1,
  );
  release();
  assert.deepEqual(await Promise.all([first, duplicate, second]), [7, 7, 11]);
  assert.equal(runs, 1);
  assert.equal(getWorkQueueSnapshot().count, 0);
  assert.ok(changed.includes(2));
  unsubscribe();
});

test("a queued named job can be cancelled", async () => {
  let release!: () => void;
  const running = enqueueWork(
    () =>
      new Promise<void>((resolve) => {
        release = resolve;
      }),
    { operation: "stick", key: "first", label: "Read stick" },
  );
  const queued = enqueueWork(
    async () => undefined,
    { operation: "stick", key: "second", label: "Read stick" },
  );
  assert.equal(cancelWorkJob("stick", "second"), true);
  await assert.rejects(queued, /cancelled/);
  release();
  await running;
});

test("a running energy job can be cancelled before it writes", async () => {
  let wrote = false;
  const running = enqueueWork(
    async () => {
      while (!isRunningWorkCancelled()) {
        await new Promise((resolve) => setTimeout(resolve, 5));
      }
      if (!isRunningWorkCancelled()) wrote = true;
    },
    {
      operation: "energy-measure",
      key: "playlist:1",
      label: "Measure missing energy",
      target: "Schneckno",
    },
  );
  while (getWorkQueueSnapshot().jobs[0]?.status !== "running") {
    await new Promise((resolve) => setTimeout(resolve, 1));
  }
  assert.equal(cancelWorkJob("energy-measure", "playlist:1"), true);
  await assert.rejects(running, /cancelled/);
  assert.equal(wrote, false);
  assert.equal(
    getWorkQueueSnapshot().jobs.some(
      (job) => job.status === "running" || job.status === "queued",
    ),
    false,
  );
});

test("waiting jobs can be reordered without moving the running job", async () => {
  let release!: () => void;
  const order: string[] = [];
  const first = enqueueWork(
    async () => {
      order.push("run");
      await new Promise<void>((resolve) => {
        release = resolve;
      });
    },
    { operation: "magic-cues", key: "magic:missing:mix:playlist:1", label: "Mix", target: "A" },
  );
  const second = enqueueWork(
    async () => {
      order.push("b");
    },
    { operation: "magic-cues", key: "magic:missing:mix:playlist:2", label: "Mix", target: "B" },
  );
  const third = enqueueWork(
    async () => {
      order.push("c");
    },
    { operation: "magic-cues", key: "magic:missing:mix:playlist:3", label: "Mix", target: "C" },
  );
  const fourth = enqueueWork(
    async () => {
      order.push("d");
    },
    { operation: "magic-cues", key: "magic:missing:mix:playlist:4", label: "Mix", target: "D" },
  );

  while (getWorkQueueSnapshot().jobs[0]?.status !== "running") {
    await new Promise((resolve) => setTimeout(resolve, 1));
  }
  assert.equal(moveQueuedWorkJob("magic-cues", "magic:missing:mix:playlist:1", -1), false);
  assert.equal(moveQueuedWorkJob("magic-cues", "magic:missing:mix:playlist:3", -1), true);
  assert.equal(
    getWorkQueueSnapshot().jobs.find((job) => job.key === "magic:missing:mix:playlist:3")?.position,
    1,
  );
  assert.equal(
    getWorkQueueSnapshot().jobs.find((job) => job.key === "magic:missing:mix:playlist:2")?.position,
    2,
  );
  assert.equal(moveQueuedWorkJob("magic-cues", "magic:missing:mix:playlist:4", 1), false);
  assert.equal(moveQueuedWorkJob("magic-cues", "magic:missing:mix:playlist:2", 1), true);
  release();
  await Promise.all([first, second, third, fourth]);
  assert.deepEqual(order, ["run", "c", "d", "b"]);
});

test("a running Magic Cue job can be cancelled before the next file", async () => {
  let wrote = false;
  const running = enqueueWork(
    async () => {
      while (!isRunningWorkCancelled()) {
        await new Promise((resolve) => setTimeout(resolve, 5));
      }
      if (!isRunningWorkCancelled()) wrote = true;
    },
    {
      operation: "magic-cues",
      key: "magic:missing:mix:playlist:9",
      label: "Fehlende mit Mix",
      target: "Tech it Deep",
    },
  );
  while (getWorkQueueSnapshot().jobs[0]?.status !== "running") {
    await new Promise((resolve) => setTimeout(resolve, 1));
  }
  assert.equal(cancelWorkJob("magic-cues", "magic:missing:mix:playlist:9"), true);
  assert.equal(getWorkQueueSnapshot().jobs[0]?.cancelling, true);
  await assert.rejects(running, /cancelled/);
  assert.equal(wrote, false);
});

test("the running job exposes reported progress", async () => {
  let release!: () => void;
  const running = enqueueWork(
    async () => {
      reportWorkProgress(2, 8);
      await new Promise<void>((resolve) => {
        release = resolve;
      });
    },
    { operation: "magic-cues", key: "magic:read:playlist:4", label: "Read", target: "A" },
  );
  while (!getWorkQueueSnapshot().jobs[0]?.progress) {
    await new Promise((resolve) => setTimeout(resolve, 1));
  }
  assert.deepEqual(getWorkQueueSnapshot().jobs[0]?.progress, { done: 2, total: 8 });
  release();
  await running;
});

test("cancelling a running non-energy job is refused", async () => {
  let release!: () => void;
  const running = enqueueWork(
    () =>
      new Promise<void>((resolve) => {
        release = resolve;
      }),
    { operation: "stick-read", key: "stick", label: "Read stick" },
  );
  while (getWorkQueueSnapshot().jobs[0]?.status !== "running") {
    await new Promise((resolve) => setTimeout(resolve, 1));
  }
  assert.equal(cancelWorkJob("stick-read", "stick"), false);
  release();
  await running;
});

test("playlist energy job keys decode to the stick playlist id", () => {
  assert.equal(playlistIdFromEnergyJobKey("playlist:missing:playlist:9"), "playlist:9");
  assert.equal(playlistIdFromEnergyJobKey("playlist:all:history:2"), "history:2");
  assert.equal(playlistIdFromEnergyJobKey("track-a"), null);
  const jobs = [
    {
      id: "wait",
      operation: "energy-measure",
      key: "playlist:all:history:2",
      label: "Recalculate all energy",
      status: "queued" as const,
      position: 1,
    },
  ];
  assert.equal(energyJobForPlaylist(jobs, "history:2")?.id, "wait");
});

test("playlist Magic Cue jobs match the stick playlist id", () => {
  const jobs = [
    {
      id: "magic",
      operation: "magic-cues" as const,
      key: "magic:playlist:47",
      label: "Cues",
      status: "running" as const,
      position: 0,
    },
    {
      id: "energy",
      operation: "energy-measure" as const,
      key: "playlist:all:playlist:47",
      label: "Energy",
      status: "queued" as const,
      position: 1,
    },
  ];
  assert.equal(magicJobForPlaylist(jobs, "playlist:47")?.id, "magic");
  assert.equal(magicJobForPlaylist(jobs, "playlist:9"), undefined);
});

test("playlist cue jobs match read, missing, and all keys", () => {
  const jobs = [
    {
      id: "read",
      operation: "magic-cues" as const,
      key: "magic:read:playlist:47",
      label: "Vom Stick lesen",
      status: "running" as const,
      position: 0,
    },
    {
      id: "missing",
      operation: "magic-cues" as const,
      key: "magic:missing:mix:history:2",
      label: "Fehlende mit Mix",
      status: "queued" as const,
      position: 1,
    },
  ];
  assert.equal(magicJobForPlaylist(jobs, "playlist:47")?.id, "read");
  assert.equal(magicJobForPlaylist(jobs, "history:2")?.id, "missing");
  assert.equal(magicJobForPlaylist(jobs, "playlist:9"), undefined);
});

test("playlist cue jobs match Phase and selected keys", () => {
  const jobs = [
    {
      id: "phase",
      operation: "magic-cues" as const,
      key: "magic:all:phase:playlist:3",
      label: "Alle auf Phase",
      status: "running" as const,
      position: 0,
    },
    {
      id: "selected",
      operation: "magic-cues" as const,
      key: "magic:selected:missing:out:history:8",
      label: "Gewählte fehlend mit Out",
      status: "queued" as const,
      position: 1,
    },
  ];
  assert.equal(magicJobForPlaylist(jobs, "playlist:3")?.id, "phase");
  assert.equal(magicJobForPlaylist(jobs, "history:8")?.id, "selected");
  assert.equal(magicJobForPlaylist(jobs, "playlist:8"), undefined);
});

test("playlist cue jobs match learn keys", () => {
  const jobs = [
    {
      id: "learn",
      operation: "magic-cues" as const,
      key: "magic:learn:playlist:5",
      label: "Von Cues lernen",
      status: "running" as const,
      position: 0,
    },
    {
      id: "missing-learn",
      operation: "magic-cues" as const,
      key: "magic:missing:learn:playlist:9",
      label: "Fehlende mit Lern",
      status: "queued" as const,
      position: 1,
    },
    {
      id: "selected-learn",
      operation: "magic-cues" as const,
      key: "magic:selected:all:learn:history:1",
      label: "Gewählte auf Lern",
      status: "queued" as const,
      position: 2,
    },
  ];
  assert.equal(magicJobForPlaylist(jobs, "playlist:5")?.id, "learn");
  assert.equal(magicJobForPlaylist(jobs, "playlist:9")?.id, "missing-learn");
  assert.equal(magicJobForPlaylist(jobs, "history:1")?.id, "selected-learn");
  assert.equal(magicJobForPlaylist(jobs, "playlist:1"), undefined);
});
