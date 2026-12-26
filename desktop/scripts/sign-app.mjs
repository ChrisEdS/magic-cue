import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, rmSync, statSync } from "node:fs";
import os from "node:os";
import path from "node:path";

process.env.COPYFILE_DISABLE = "1";

function run(bin, args) {
  execFileSync(bin, args, { stdio: "inherit" });
}

function clearXattrs(target) {
  try {
    run("xattr", ["-cr", target]);
  } catch (error) {
    console.warn(`xattr -cr failed on ${target} (${error.message}); continuing`);
  }
}

function adHocSign(target, extra = []) {
  clearXattrs(target);
  run("codesign", ["--force", "--sign", "-", "--timestamp=none", ...extra, target]);
}

function signNested(frameworksDir) {
  const names = readdirSync(frameworksDir);
  const helpers = names.filter((name) => name.endsWith(".app")).map((name) => path.join(frameworksDir, name));
  const frameworks = names
    .filter((name) => name.endsWith(".framework"))
    .map((name) => path.join(frameworksDir, name));

  const electronFramework = frameworks.find((entry) => entry.endsWith("Electron Framework.framework"));
  if (electronFramework) {
    const versionDir = existsSync(path.join(electronFramework, "Versions", "A"))
      ? path.join(electronFramework, "Versions", "A")
      : electronFramework;
    const libraries = path.join(versionDir, "Libraries");
    if (existsSync(libraries)) {
      for (const name of readdirSync(libraries)) {
        const lib = path.join(libraries, name);
        if (statSync(lib).isFile()) adHocSign(lib);
      }
    }
    const crashpad = path.join(versionDir, "Helpers", "chrome_crashpad_handler");
    if (existsSync(crashpad)) adHocSign(crashpad);
  }

  for (const helper of helpers) adHocSign(helper, ["--deep"]);
  for (const framework of frameworks) adHocSign(framework, ["--deep"]);
}

function signInPlace(appPath) {
  clearXattrs(appPath);
  const frameworks = path.join(appPath, "Contents", "Frameworks");
  if (existsSync(frameworks)) signNested(frameworks);
  // Sign the bundle last, without --deep: --deep treats extraResources as code.
  adHocSign(appPath);
}

function codesignDump(appPath) {
  const result = spawnSync("codesign", ["-dv", "--verbose=4", appPath], { encoding: "utf8" });
  return `${result.stdout || ""}${result.stderr || ""}`;
}

function isProperAdHoc(appPath) {
  const dump = codesignDump(appPath);
  return (
    /\bSignature=adhoc\b/.test(dump) &&
    /Sealed Resources version=/.test(dump) &&
    /Info\.plist entries=/.test(dump) &&
    !/linker-signed/.test(dump)
  );
}

export function signMacApp(appPath) {
  const tmpDir = mkdtempSync(path.join(os.tmpdir(), "magic-cue-sign-"));
  const tmpApp = path.join(tmpDir, path.basename(appPath));
  try {
    // ditto keeps framework symlinks; Node cpSync does not.
    run("ditto", [appPath, tmpApp]);
    signInPlace(tmpApp);
    run("codesign", ["--verify", "--deep", "--strict", tmpApp]);
    rmSync(appPath, { recursive: true, force: true });
    run("ditto", [tmpApp, appPath]);
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
}

export default async function afterPackOrSign(context) {
  if (context.electronPlatformName !== "darwin") return;

  const appPath = path.join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`);
  if (!existsSync(appPath)) {
    throw new Error(`macOS sign hook: missing app at ${appPath}`);
  }

  if (isProperAdHoc(appPath)) {
    console.log(`Already ad-hoc signed ${appPath}`);
    run("codesign", ["--verify", "--deep", "--strict", appPath]);
    return;
  }

  console.log(`Ad-hoc signing ${appPath}`);
  signMacApp(appPath);
  if (!isProperAdHoc(appPath)) {
    throw new Error(`macOS sign hook: ${appPath} is not a sealed ad-hoc signature after signing`);
  }
}
