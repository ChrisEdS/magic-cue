import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const desktop = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const localDist = path.join(desktop, "dist");
const extraArgs = process.argv.slice(2);
const npx = process.platform === "win32" ? "npx.cmd" : "npx";
const env = { ...process.env, COPYFILE_DISABLE: "1" };

function builder(args, cwd) {
  execFileSync(npx, ["electron-builder", "--publish", "never", ...args], {
    cwd,
    env,
    stdio: "inherit",
    shell: process.platform === "win32",
  });
}

if (process.platform !== "darwin") {
  builder(extraArgs, desktop);
  process.exit(0);
}

const out = path.join(os.tmpdir(), "magic-cue-desktop-dist");
rmSync(out, { recursive: true, force: true });
builder([...extraArgs, `-c.directories.output=${out}`], desktop);

rmSync(localDist, { recursive: true, force: true });
mkdirSync(localDist, { recursive: true });
if (existsSync(out)) {
  for (const name of readdirSync(out)) {
    const from = path.join(out, name);
    const to = path.join(localDist, name);
    // Node cpSync turns framework Current -> A into an absolute tmp path.
    // After that tmp dir is deleted, the renderer crashes with ERR_FAILED.
    execFileSync("ditto", [from, to]);
  }
}

console.log(`Desktop artifacts copied to ${localDist}`);
