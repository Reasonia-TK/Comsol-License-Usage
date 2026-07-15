import path from "node:path";
import { fileURLToPath } from "node:url";

import { BrowserWindow, Menu, Tray, app, dialog, ipcMain, nativeImage } from "electron";

import { normalizeAppConfig } from "../src/config.js";
import { MonitorPool } from "../src/monitorPool.js";
import { createAppServer } from "../src/server.js";

const ROOT_DIR = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

// 開発・検証用: userData を切り替えてインストール版と共存できるようにする
// (単一インスタンスロックは userData 単位のため)
if (process.env.COMSOL_APP_USERDATA) {
  app.setPath("userData", path.resolve(process.env.COMSOL_APP_USERDATA));
}

let mainWindow = null;
let tray = null;
let pool = null;
let httpServer = null;
let appUrl = "";
let quitting = false;

const hasLock = app.requestSingleInstanceLock();
if (!hasLock) {
  app.quit();
} else {
  app.on("second-instance", () => {
    showMainWindow();
  });

  app.whenReady().then(bootstrap).catch((error) => {
    dialog.showErrorBox("起動エラー", error?.stack ?? String(error));
    app.quit();
  });
}

async function bootstrap() {
  app.setAppUserModelId("com.comsol-license-usage.app");

  // 設定とログは userData 配下に置く(インストール先は書き込み不可のため)
  const userDataDir = app.getPath("userData");
  const settingsPath = path.join(userDataDir, "config.json");
  const loadConfig = () => normalizeAppConfig(process.env, userDataDir, { settingsPath });

  const config = loadConfig();
  pool = new MonitorPool({
    servers: config.servers,
    logDir: config.logDir,
    pollIntervalMs: config.pollIntervalMs,
    includeRaw: config.includeRaw,
  });
  pool.start();

  const server = createAppServer({ config, pool, reloadConfig: loadConfig });
  const port = await listenWithFallback(server, config);
  httpServer = server;
  appUrl = `http://127.0.0.1:${port}/`;

  registerIpcHandlers();
  createTray();
  createMainWindow();

  app.on("before-quit", () => {
    quitting = true;
  });
  app.on("window-all-closed", () => {
    // トレイ常駐でロギングを継続するため、ウィンドウが閉じても終了しない
  });
}

/**
 * 設定ポートで listen し、使用中なら空きポートへフォールバックする。
 */
function listenWithFallback(server, config) {
  return new Promise((resolve, reject) => {
    const listenOn = (port, allowFallback) => {
      const onError = (error) => {
        server.off("listening", onListening);
        if (allowFallback && error?.code === "EADDRINUSE") {
          listenOn(0, false);
        } else {
          reject(error);
        }
      };
      const onListening = () => {
        server.off("error", onError);
        resolve(server.address().port);
      };
      server.once("error", onError);
      server.once("listening", onListening);
      server.listen(port, "127.0.0.1");
    };
    listenOn(config.port, true);
  });
}

function createMainWindow() {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 860,
    minWidth: 900,
    minHeight: 600,
    icon: appIcon(),
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(ROOT_DIR, "electron", "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  mainWindow.loadURL(appUrl);

  // 「閉じる」はトレイへ格納(ロギング継続)。終了はトレイメニューから。
  mainWindow.on("close", (event) => {
    if (!quitting) {
      event.preventDefault();
      mainWindow.hide();
    }
  });
  mainWindow.on("closed", () => {
    mainWindow = null;
  });
}

function showMainWindow() {
  if (!mainWindow) {
    createMainWindow();
    return;
  }
  mainWindow.show();
  if (mainWindow.isMinimized()) {
    mainWindow.restore();
  }
  mainWindow.focus();
}

function createTray() {
  tray = new Tray(appIcon());
  tray.setToolTip("COMSOL ライセンス使用状況");
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: "開く", click: () => showMainWindow() },
      {
        label: "今すぐ取得",
        click: () => {
          void pool?.collect();
        },
      },
      { type: "separator" },
      {
        label: "終了",
        click: () => {
          quitting = true;
          pool?.stop();
          httpServer?.close();
          app.quit();
        },
      },
    ]),
  );
  tray.on("double-click", () => showMainWindow());
}

function appIcon() {
  const icoPath = path.join(ROOT_DIR, "build", "icon.ico");
  const image = nativeImage.createFromPath(icoPath);
  return image.isEmpty() ? undefined : image;
}

function registerIpcHandlers() {
  ipcMain.handle("native:pickFile", async () => {
    const result = await dialog.showOpenDialog(mainWindow, {
      title: "lmutil を選択",
      properties: ["openFile"],
      filters: [
        { name: "実行ファイル", extensions: ["exe"] },
        { name: "すべてのファイル", extensions: ["*"] },
      ],
    });
    return result.canceled ? null : result.filePaths[0];
  });

  ipcMain.handle("native:pickFolder", async () => {
    const result = await dialog.showOpenDialog(mainWindow, {
      title: "ログフォルダを選択",
      properties: ["openDirectory", "createDirectory"],
    });
    return result.canceled ? null : result.filePaths[0];
  });

  ipcMain.handle("native:getAutoStart", () => app.getLoginItemSettings().openAtLogin);

  ipcMain.handle("native:setAutoStart", (_event, enabled) => {
    app.setLoginItemSettings({ openAtLogin: Boolean(enabled) });
    return app.getLoginItemSettings().openAtLogin;
  });
}
