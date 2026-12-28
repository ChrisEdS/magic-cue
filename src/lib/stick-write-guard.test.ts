import assert from "node:assert/strict";
import test from "node:test";
import type { DirLike, FileLike } from "./rekordbox-stick-write.ts";
import { STICK_LOCK_NAME } from "./stick-peer-lock.ts";
import {
  resetStickWriteGuardForTests,
  setRekordboxRunningProbe,
  stickLibraryBusy,
  stickWriteBlock,
  withStickMutation,
} from "./stick-write-guard.ts";
import { resetStickWriteLockForTests } from "./stick-write-lock.ts";

class MemoryFile implements FileLike {
  name: string;
  data: Uint8Array;
  constructor(name: string, data = new Uint8Array()) {
    this.name = name;
    this.data = data;
  }
  async getFile() {
    const copy = this.data.slice();
    return {
      size: copy.length,
      arrayBuffer: async () => copy.buffer as ArrayBuffer,
    };
  }
  async createWritable() {
    let pending: Uint8Array | null = null;
    return {
      write: async (data: ArrayBuffer | Uint8Array) => {
        pending = new Uint8Array(data).slice();
      },
      close: async () => {
        if (pending) this.data = pending;
      },
    };
  }
}

class MemoryDir implements DirLike {
  dirs = new Map<string, MemoryDir>();
  files = new Map<string, MemoryFile>();
  name: string;
  constructor(name: string) {
    this.name = name;
  }
  async getDirectoryHandle(name: string, options?: { create?: boolean }) {
    let dir = this.dirs.get(name);
    if (!dir && options?.create) {
      dir = new MemoryDir(name);
      this.dirs.set(name, dir);
    }
    if (!dir) throw new Error(`missing ${name}`);
    return dir;
  }
  async getFileHandle(name: string, options?: { create?: boolean }) {
    let file = this.files.get(name);
    if (!file && options?.create) {
      file = new MemoryFile(name);
      this.files.set(name, file);
    }
    if (!file) throw new Error(`missing ${name}`);
    return file;
  }
  async removeEntry(name: string) {
    this.files.delete(name);
    this.dirs.delete(name);
  }
}

function stickWithLibrary(wal = false): MemoryDir {
  const root = new MemoryDir("STICK");
  const pioneer = new MemoryDir("PIONEER");
  const rekordbox = new MemoryDir("rekordbox");
  rekordbox.files.set("export.pdb", new MemoryFile("export.pdb", new Uint8Array([1, 2, 3, 4])));
  if (wal) rekordbox.files.set("exportLibrary.db-wal", new MemoryFile("exportLibrary.db-wal", new Uint8Array([9])));
  pioneer.dirs.set("rekordbox", rekordbox);
  root.dirs.set("PIONEER", pioneer);
  return root;
}

test("an open player-library WAL marks the stick busy", async () => {
  resetStickWriteGuardForTests();
  resetStickWriteLockForTests();
  assert.equal(await stickLibraryBusy(stickWithLibrary(true)), true);
  assert.equal(await stickLibraryBusy(stickWithLibrary(false)), false);
});

test("rekordbox running blocks a stick mutation", async () => {
  resetStickWriteGuardForTests();
  resetStickWriteLockForTests();
  setRekordboxRunningProbe(async () => true);
  const root = stickWithLibrary();
  assert.equal(await stickWriteBlock(root), "rekordbox");
  await assert.rejects(() => withStickMutation(root, async () => "ok"), /rekordbox/);
  assert.equal(root.files.has(STICK_LOCK_NAME), false);
});

test("withStickMutation holds and releases the shared lock", async () => {
  resetStickWriteGuardForTests();
  resetStickWriteLockForTests();
  setRekordboxRunningProbe(async () => false);
  const root = stickWithLibrary();
  const result = await withStickMutation(root, async () => {
    assert.equal(root.files.has(STICK_LOCK_NAME), true);
    return "ok";
  });
  assert.equal(result, "ok");
  assert.equal(root.files.has(STICK_LOCK_NAME), false);
});
