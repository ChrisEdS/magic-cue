/**
 * Gate every Magic Cue stick write: one mutation in this app, rekordbox closed,
 * player-library WAL quiet, and the shared `.stick-write.lock` held.
 */

import { findStickDatabase, type DirLike } from "@/lib/rekordbox-stick-write";
import {
  acquireStickPeerLock,
  newStickLockToken,
  refreshStickPeerLock,
  releaseStickPeerLock,
} from "@/lib/stick-peer-lock";
import { withStickWriteLock } from "@/lib/stick-write-lock";

export type StickWriteBlock = "rekordbox" | "busy" | "locked";

export class StickWriteBlockedError extends Error {
  readonly block: StickWriteBlock;

  constructor(block: StickWriteBlock) {
    super(block);
    this.name = "StickWriteBlockedError";
    this.block = block;
  }
}

const WAL_NAMES = ["exportLibrary.db-wal", "exportSyncCore.db-wal"] as const;

let rekordboxProbe: (() => Promise<boolean>) | null = null;
let holdToken: string | null = null;
let holdDepth = 0;

async function defaultRekordboxProbe(): Promise<boolean> {
  if (typeof window === "undefined") return false;
  try {
    const response = await fetch("/api/desktop/rekordbox");
    if (!response.ok) return false;
    const body = (await response.json()) as { running?: boolean };
    return Boolean(body.running);
  } catch {
    return false;
  }
}

export function setRekordboxRunningProbe(probe: (() => Promise<boolean>) | null): void {
  rekordboxProbe = probe;
}

async function rekordboxIsRunning(): Promise<boolean> {
  return (rekordboxProbe ?? defaultRekordboxProbe)();
}

async function walOpen(dir: DirLike, name: string): Promise<boolean> {
  try {
    const file = await dir.getFileHandle(name);
    return (await file.getFile()).size > 0;
  } catch {
    return false;
  }
}

/** True when rekordbox still has the player library or its 7.3 baseline open. */
export async function stickLibraryBusy(root: DirLike): Promise<boolean> {
  try {
    const location = await findStickDatabase(root);
    for (const name of WAL_NAMES) {
      if (await walOpen(location.dir, name)) return true;
    }
    return false;
  } catch {
    return false;
  }
}

export async function stickWriteBlock(root: DirLike): Promise<StickWriteBlock | null> {
  if (await rekordboxIsRunning()) return "rekordbox";
  if (await stickLibraryBusy(root)) return "busy";
  return null;
}

export function cueStatusFromWriteBlock(error: unknown): StickWriteBlock | null {
  return error instanceof StickWriteBlockedError ? error.block : null;
}

async function beginHold(root: DirLike): Promise<void> {
  const blocked = await stickWriteBlock(root);
  if (blocked) throw new StickWriteBlockedError(blocked);
  if (holdDepth > 0 && holdToken) {
    const refreshed = await refreshStickPeerLock(root, holdToken);
    if (!refreshed) throw new StickWriteBlockedError("locked");
    holdDepth += 1;
    return;
  }
  const token = newStickLockToken();
  const acquired = await acquireStickPeerLock(root, token);
  if (acquired === "locked") throw new StickWriteBlockedError("locked");
  holdToken = token;
  holdDepth = 1;
}

async function endHold(root: DirLike): Promise<void> {
  if (holdDepth <= 0) return;
  holdDepth -= 1;
  if (holdDepth > 0 || !holdToken) return;
  const token = holdToken;
  holdToken = null;
  await releaseStickPeerLock(root, token);
}

export async function withStickMutation<T>(root: DirLike, fn: () => Promise<T>): Promise<T> {
  return withStickWriteLock(async () => {
    await beginHold(root);
    try {
      return await fn();
    } finally {
      await endHold(root);
    }
  });
}

/** Tests only. */
export function resetStickWriteGuardForTests(): void {
  rekordboxProbe = null;
  holdToken = null;
  holdDepth = 0;
}
