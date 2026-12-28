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

/** Keep the live queue readable when many playlist jobs are waiting. */
export const MAGIC_JOB_LIST_LIMIT = 4;

export function visibleMagicJobs<T>(jobs: readonly T[], limit = MAGIC_JOB_LIST_LIMIT): {
  shown: readonly T[];
  hidden: number;
} {
  if (jobs.length <= limit) return { shown: jobs, hidden: 0 };
  return { shown: jobs.slice(0, limit), hidden: jobs.length - limit };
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
