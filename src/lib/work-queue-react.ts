"use client";

import { useMemo, useSyncExternalStore } from "react";
import {
  getWorkQueueSnapshot,
  magicJobForPlaylist,
  subscribeWorkQueue,
  type WorkJobSnapshot,
  type WorkQueueSnapshot,
} from "@/lib/work-queue";

export { magicJobForPlaylist };

export type LiveWorkQueue = {
  snapshot: WorkQueueSnapshot;
  jobs: readonly WorkJobSnapshot[];
  magicPlaylistJobs: readonly WorkJobSnapshot[];
};

export function deriveLiveWorkQueue(snapshot: WorkQueueSnapshot): Omit<LiveWorkQueue, "snapshot"> {
  const jobs = snapshot.jobs.filter(
    (job) => job.status === "queued" || job.status === "running",
  );
  const magicPlaylistJobs = jobs.filter((job) => job.operation === "magic-cues");
  return { jobs, magicPlaylistJobs };
}

export function useLiveWorkQueue(): LiveWorkQueue {
  const snapshot = useSyncExternalStore(
    subscribeWorkQueue,
    getWorkQueueSnapshot,
    getWorkQueueSnapshot,
  );
  const derived = useMemo(() => deriveLiveWorkQueue(snapshot), [snapshot]);
  return { snapshot, ...derived };
}
