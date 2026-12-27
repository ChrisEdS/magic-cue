import { execFileSync } from "node:child_process";
import { cpSync, existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import signPackedApp from "./sign-app.mjs";

function resourcesApp(context) {
  const name = context.packager.appInfo.productFilename;
  if (context.electronPlatformName === "darwin") {
    return path.join(context.appOutDir, `${name}.app`, "Contents", "Resources", "app");
  }
  return path.join(context.appOutDir, "resources", "app");
}

function ensureStandaloneNext(context) {
  const dest = resourcesApp(context);
  const nextPkg = path.join(dest, "node_modules", "next", "package.json");
  const server = path.join(dest, "server.js");
  if (!existsSync(server)) {
    throw new Error(`Packaged Next standalone is missing server.js at ${server}`);
  }
  if (!existsSync(nextPkg)) {
    const source = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "bundle", "next-server", "node_modules");
    if (!existsSync(path.join(source, "next", "package.json"))) {
      throw new Error(`Next standalone node_modules missing at ${source}`);
    }
    // extraResources createFilter drops a top-level node_modules; copy it explicitly.
    console.warn(`extraResources omitted node_modules; copying ${source}`);
    cpSync(source, path.join(dest, "node_modules"), { recursive: true, dereference: true });
  }
  if (!existsSync(nextPkg)) {
    throw new Error(`Failed to pack node_modules/next into ${dest}`);
  }
  const webpackRuntime = path.join(dest, ".next-standalone", "server", "webpack-runtime.js");
  if (!existsSync(webpackRuntime)) {
    throw new Error(`Packaged Next standalone is missing webpack-runtime.js at ${webpackRuntime}`);
  }

  execFileSync(process.execPath, ["-e", "require('next'); console.log('next', require('next/package.json').version)"], {
    cwd: dest,
    env: { ...process.env, NODE_PATH: path.join(dest, "node_modules") },
    stdio: "inherit",
  });
  console.log(`Next standalone includes node_modules/next at ${dest}`);
}

export default async function afterPack(context) {
  ensureStandaloneNext(context);
  await signPackedApp(context);
}
