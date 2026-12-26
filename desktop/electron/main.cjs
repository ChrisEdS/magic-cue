const { app, BrowserWindow, Menu, dialog, shell, nativeImage, utilityProcess } = require("electron");
const fs = require("fs");
const http = require("http");
const path = require("path");

const PORT = Number(process.env.MAGIC_CUE_PORT || 4328);
const APP_HOST = "127.0.0.1";
const APP_ORIGIN = `http://${APP_HOST}:${PORT}`;

app.setName("Magic Cue");

let mainWindow = null;
/** @type {{ exitCode: number | null, killed: boolean, kill: () => boolean } | null} */
let server = null;
let serverLog = "";

function appIcon() {
  const candidates = [
    path.join(__dirname, "..", "build", "icon.png"),
    path.join(process.resourcesPath || "", "icon.png"),
  ];
  for (const file of candidates) {
    if (!fs.existsSync(file)) continue;
    const image = nativeImage.createFromPath(file);
    if (!image.isEmpty()) return image;
  }
  return undefined;
}

function serverRoot() {
  if (app.isPackaged) return path.join(process.resourcesPath, "app");
  return path.join(__dirname, "..", "bundle", "app");
}

function remember(chunk) {
  serverLog = (serverLog + chunk.toString()).slice(-6000);
}

function probeServer() {
  return new Promise((resolve) => {
    const req = http.get({ hostname: APP_HOST, port: PORT, path: "/", timeout: 800 }, (res) => {
      res.resume();
      resolve(res.statusCode != null && res.statusCode < 500);
    });
    req.on("timeout", () => {
      req.destroy();
      resolve(false);
    });
    req.on("error", () => resolve(false));
  });
}

function waitForServer() {
  const started = Date.now();
  return new Promise((resolve, reject) => {
    const tick = () => {
      if (server && server.exitCode !== null) {
        reject(new Error(serverLog || "The Magic Cue server exited immediately."));
        return;
      }
      const req = http.get({ hostname: APP_HOST, port: PORT, path: "/", timeout: 1000 }, (res) => {
        res.resume();
        resolve();
      });
      req.on("error", () => {
        if (Date.now() - started > 25000) {
          reject(new Error(serverLog || "The Magic Cue server did not respond."));
          return;
        }
        setTimeout(tick, 250);
      });
    };
    tick();
  });
}

function startServer() {
  const root = serverRoot();
  const entry = path.join(root, "server.js");
  if (!fs.existsSync(entry)) {
    throw new Error(`Server missing: ${entry}`);
  }
  const logFile = path.join(app.getPath("userData"), "server.log");
  const log = fs.createWriteStream(logFile, { flags: "a" });
  const child = utilityProcess.fork(entry, [], {
    cwd: root,
    env: {
      ...process.env,
      NODE_ENV: "production",
      HOSTNAME: APP_HOST,
      PORT: String(PORT),
      NODE_PATH: path.join(root, "node_modules"),
      MAGIC_CUE_DESKTOP: "1",
      MAGIC_CUE_VERSION: app.getVersion(),
    },
    stdio: "pipe",
    serviceName: "Magic Cue Server",
  });
  let exitCode = null;
  let killed = false;
  child.stdout?.on("data", (chunk) => {
    remember(chunk);
    log.write(chunk);
  });
  child.stderr?.on("data", (chunk) => {
    remember(chunk);
    log.write(chunk);
  });
  child.on("exit", (code) => {
    exitCode = typeof code === "number" ? code : 1;
    if (killed) return;
    if (exitCode && exitCode !== 0 && mainWindow && !mainWindow.isDestroyed()) {
      dialog.showErrorBox("Magic Cue", `Server exited (code ${exitCode}).\n\n${serverLog.slice(-800)}`);
    }
  });
  server = {
    get exitCode() {
      return exitCode;
    },
    get killed() {
      return killed;
    },
    kill() {
      killed = true;
      return child.kill();
    },
  };
}

function installMenu() {
  const view = [
    { role: "reload", label: "Neu laden" },
    { role: "togglefullscreen", label: "Vollbild" },
    { type: "separator" },
    { role: "resetZoom", label: "Originalgröße" },
    { role: "zoomIn", label: "Größer" },
    { role: "zoomOut", label: "Kleiner" },
  ];
  if (!app.isPackaged) {
    view.push({ type: "separator" }, { role: "toggleDevTools", label: "Entwicklerwerkzeuge" });
  }
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      {
        label: "Magic Cue",
        submenu: [
          { role: "about", label: "Über Magic Cue" },
          { type: "separator" },
          { role: "hide", label: "Magic Cue ausblenden" },
          { role: "hideOthers", label: "Andere ausblenden" },
          { role: "unhide", label: "Alle einblenden" },
          { type: "separator" },
          { role: "quit", label: "Magic Cue beenden" },
        ],
      },
      {
        label: "Bearbeiten",
        submenu: [
          { role: "undo", label: "Widerrufen" },
          { role: "redo", label: "Wiederholen" },
          { type: "separator" },
          { role: "cut", label: "Ausschneiden" },
          { role: "copy", label: "Kopieren" },
          { role: "paste", label: "Einsetzen" },
          { role: "selectAll", label: "Alles auswählen" },
        ],
      },
      { label: "Darstellung", submenu: view },
    ]),
  );
}

function isAppUrl(url) {
  try {
    const parsed = new URL(url);
    return (parsed.hostname === APP_HOST || parsed.hostname === "localhost") && parsed.port === String(PORT);
  } catch {
    return false;
  }
}

function splashPage(message) {
  const safe = String(message).replace(/[&<>"']/g, (char) => {
    if (char === "&") return "&amp;";
    if (char === "<") return "&lt;";
    if (char === ">") return "&gt;";
    if (char === '"') return "&quot;";
    return "&#39;";
  });
  return `data:text/html;charset=utf-8,${encodeURIComponent(`<!doctype html>
<html lang="de">
<head>
  <meta charset="utf-8" />
  <title>Magic Cue</title>
  <style>
    html, body { height: 100%; margin: 0; background: #e6e2d8; color: #141414;
      font-family: "IBM Plex Sans", ui-sans-serif, system-ui, sans-serif; }
    body { display: grid; place-items: center; }
    .wrap { text-align: center; max-width: 28rem; padding: 2rem; }
    h1 { font-size: 1.6rem; letter-spacing: 0.04em; text-transform: uppercase; margin: 0 0 8px; }
    p { color: #5a564e; margin: 0; line-height: 1.45; }
  </style>
</head>
<body>
  <div class="wrap">
    <h1>Magic Cue</h1>
    <p>${safe}</p>
  </div>
</body>
</html>`)}`;
}

function createWindow() {
  const icon = appIcon();
  if (process.platform === "darwin" && icon && app.dock) {
    app.dock.setIcon(icon);
  }
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 860,
    minWidth: 960,
    minHeight: 640,
    title: "Magic Cue",
    backgroundColor: "#e6e2d8",
    ...(icon ? { icon } : {}),
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (!isAppUrl(url)) shell.openExternal(url);
    return { action: "deny" };
  });
  mainWindow.webContents.on("will-navigate", (event, url) => {
    if (isAppUrl(url)) return;
    event.preventDefault();
    shell.openExternal(url);
  });
  mainWindow.loadURL(splashPage("Startet lokalen Server…"));
}

app.commandLine.appendSwitch("autoplay-policy", "no-user-gesture-required");

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  });

  app.whenReady().then(async () => {
    installMenu();
    app.setAboutPanelOptions({
      applicationName: "Magic Cue",
      applicationVersion: app.getVersion(),
      version: process.arch === "arm64" ? "Apple Silicon" : process.arch,
      copyright: "Cue-Punkte auf rekordbox-Playlists vom USB-Stick.",
    });
    createWindow();
    try {
      const alreadyRunning = await probeServer();
      if (!alreadyRunning) {
        startServer();
        await waitForServer();
      }
      await mainWindow.loadURL(APP_ORIGIN);
    } catch (error) {
      const raw = error instanceof Error ? error.message : String(error);
      const busy = raw.includes("EADDRINUSE");
      dialog.showErrorBox(
        "Magic Cue",
        busy
          ? `Port ${PORT} ist schon belegt. Den anderen Magic-Cue- oder Dev-Server beenden und die App erneut starten.`
          : raw,
      );
      app.quit();
    }
  });
}

app.on("window-all-closed", () => {
  app.quit();
});

app.on("before-quit", () => {
  if (server && !server.killed) server.kill();
});
