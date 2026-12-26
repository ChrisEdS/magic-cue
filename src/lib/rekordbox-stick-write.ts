/**
 * Directory and file handles used by stick reads and cue writes.
 * Playlist export onto the stick lives in SETBUILDER; this app only needs
 * the handle types and export.pdb lookup.
 */

import type { MessageKey } from "@/lib/i18n/core";
import { LocalizedError } from "@/lib/i18n/error";

type Writable = {
  write(data: ArrayBuffer | Uint8Array): Promise<void>;
  close(): Promise<void>;
  abort?(): Promise<void>;
};

export type FileBlobLike = {
  arrayBuffer(): Promise<ArrayBuffer>;
  size: number;
  lastModified?: number;
  stream?: () => ReadableStream<Uint8Array>;
  slice?: (start: number, end?: number) => { arrayBuffer(): Promise<ArrayBuffer> };
};

export type FileLike = {
  name: string;
  getFile(): Promise<FileBlobLike>;
  createWritable(): Promise<Writable>;
};

export type DirLike = {
  name: string;
  getDirectoryHandle(name: string, options?: { create?: boolean }): Promise<DirLike>;
  getFileHandle(name: string, options?: { create?: boolean }): Promise<FileLike>;
  keys?(): AsyncIterable<string>;
  removeEntry?(name: string): Promise<void>;
};

export type StickLocation = {
  dir: DirLike;
  file: FileLike;
  hasLibraryDb: boolean;
};

async function child(dir: DirLike, name: string): Promise<DirLike | null> {
  try {
    return await dir.getDirectoryHandle(name);
  } catch {
    return null;
  }
}

async function file(dir: DirLike, name: string): Promise<FileLike | null> {
  try {
    return await dir.getFileHandle(name);
  } catch {
    return null;
  }
}

function stickError(key: MessageKey, german: string) {
  return new LocalizedError(key, undefined, german);
}

/** Finds PIONEER/rekordbox/export.pdb below the folder the user picked (or the folder itself). */
export async function findStickDatabase(root: DirLike): Promise<StickLocation> {
  const candidates: DirLike[] = [];
  for (const pioneer of ["PIONEER", ".PIONEER", "Pioneer", "pioneer"]) {
    const dir = await child(root, pioneer);
    const rekordbox = dir ? await child(dir, "rekordbox") : null;
    if (rekordbox) candidates.push(rekordbox);
  }
  const direct = await child(root, "rekordbox");
  if (direct) candidates.push(direct);
  candidates.push(root);

  for (const dir of candidates) {
    const db = await file(dir, "export.pdb");
    if (!db) continue;
    const hasLibraryDb = Boolean(await file(dir, "exportLibrary.db"));
    return { dir, file: db, hasLibraryDb };
  }
  throw stickError(
    "exports.stickWrite.notFound",
    "Auf diesem Laufwerk wurde keine PIONEER/rekordbox/export.pdb gefunden. Den ganzen Stick wählen.",
  );
}
