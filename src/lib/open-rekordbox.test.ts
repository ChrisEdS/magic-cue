import assert from "node:assert/strict";
import test from "node:test";
import { isRekordboxRunning } from "./open-rekordbox.ts";

test("isRekordboxRunning trusts pgrep on macOS and tasklist on Windows", () => {
  assert.equal(
    isRekordboxRunning("darwin", (command, args) => {
      assert.equal(command, "pgrep");
      assert.deepEqual(args, ["-x", "rekordbox"]);
      return { status: 0, stdout: "1234" };
    }),
    true,
  );
  assert.equal(
    isRekordboxRunning("darwin", () => ({ status: 1, stdout: "" })),
    false,
  );
  assert.equal(
    isRekordboxRunning("win32", (command, args) => {
      assert.equal(command, "tasklist");
      assert.ok(args.includes("IMAGENAME eq rekordbox.exe"));
      return { status: 0, stdout: "rekordbox.exe                 4321 Console" };
    }),
    true,
  );
  assert.equal(
    isRekordboxRunning("win32", () => ({ status: 0, stdout: "INFO: No tasks are running" })),
    false,
  );
});
