import { execFileSync } from "node:child_process";
import { cpSync, existsSync, lstatSync, mkdirSync, readdirSync, rmSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const appDir = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const repoRoot = path.join(appDir, "..");
const distDirName = ".next-standalone";
const standalone = path.join(repoRoot, distDirName, "standalone");
const target = path.join(appDir, "bundle", "next-server");
const npx = process.platform === "win32" ? "npx.cmd" : "npx";

const attempts = 3;
for (let attempt = 1; attempt <= attempts; attempt += 1) {
  try {
    execFileSync(npx, ["next", "build", "--webpack"], {
      cwd: repoRoot,
      env: { ...process.env, MAGIC_CUE_STANDALONE: "1" },
      stdio: "inherit",
      shell: process.platform === "win32",
    });
    break;
  } catch (error) {
    if (attempt === attempts) throw error;
    console.warn(`next build failed (attempt ${attempt}/${attempts}), trying again...`);
  }
}

if (!existsSync(path.join(standalone, "server.js"))) {
  throw new Error(`Standalone server missing: ${standalone}`);
}

function isFinderDuplicate(name) {
  return / \d+(\.[^.]+)?$/.test(name);
}

function rmFinderDuplicates(dir) {
  if (!existsSync(dir)) return;
  for (const name of readdirSync(dir)) {
    if (!isFinderDuplicate(name)) continue;
    rmSync(path.join(dir, name), { recursive: true, force: true });
  }
}

rmFinderDuplicates(standalone);
rmSync(target, { recursive: true, force: true });
mkdirSync(path.dirname(target), { recursive: true });
cpSync(standalone, target, { recursive: true, dereference: true });
rmFinderDuplicates(target);

const nextPackage = path.join(target, "node_modules", "next", "package.json");
if (!existsSync(nextPackage)) {
  throw new Error(`Standalone bundle is missing next: ${nextPackage}`);
}
if (lstatSync(path.join(target, "node_modules")).isSymbolicLink()) {
  throw new Error("node_modules is a symlink. The packaged app would point at the build machine.");
}

for (const extra of ["desktop", "src", "AGENTS.md", "README.md", "eslint.config.mjs", "scripts"]) {
  rmSync(path.join(target, extra), { recursive: true, force: true });
}

const staticSrc = path.join(repoRoot, distDirName, "static");
const staticDest = path.join(target, distDirName, "static");
if (existsSync(staticSrc)) {
  mkdirSync(path.dirname(staticDest), { recursive: true });
  cpSync(staticSrc, staticDest, { recursive: true });
}

// Next copies server/app and server/pages into standalone, but webpack-runtime.js
// lives in server/ and is easy to drop from NFT traces. Copy the server root files.
const srcServer = path.join(repoRoot, distDirName, "server");
const destServer = path.join(target, distDirName, "server");
if (existsSync(srcServer)) {
  mkdirSync(destServer, { recursive: true });
  for (const name of readdirSync(srcServer)) {
    const src = path.join(srcServer, name);
    if (!lstatSync(src).isFile()) continue;
    cpSync(src, path.join(destServer, name));
  }
}

const webpackRuntime = path.join(destServer, "webpack-runtime.js");
if (!existsSync(webpackRuntime)) {
  throw new Error(`Standalone bundle is missing webpack-runtime.js: ${webpackRuntime}`);
}

const publicSrc = path.join(repoRoot, "public");
if (existsSync(publicSrc)) {
  cpSync(publicSrc, path.join(target, "public"), { recursive: true });
}

console.log(`Magic Cue server ready: ${target}`);
