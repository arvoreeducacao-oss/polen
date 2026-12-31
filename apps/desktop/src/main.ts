import "@polen/shared/legacy-environment";
import { randomUUID } from "node:crypto";
import { readdirSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { serve, type ServerType } from "@hono/node-server";
import { BrowserWindow, Menu, Notification, app, dialog, globalShortcut, nativeTheme, session, shell } from "electron";
import type { AddressInfo } from "node:net";
import {
  Preferences,
  approvalNotification,
  checkTerminal,
  companyUrlFrom,
  createEngine,
  createPreviewCheck,
  deliberateAnswer,
  executorQuestionText,
  extensionStepText,
  previewCheckText,
  thisMacMenuLabel,
  type Engine,
  type ExecutorExtensionStep,
  type ExecutorPrompt,
} from "@polen/engine";
import {
  appHostHeaders,
  appIdOfConversation,
  type AppHostSupport,
  type Approval,
  type ExecutorAnswer,
  type ExecutorQuestionText,
} from "@polen/shared";
import { brand } from "@polen/shared/brand";
import { resolveLocale } from "@polen/shared/i18n";
import { appIdFromLink, appLinkFromArgv, appLinkScheme, thisComputerPathsFromLink } from "./app-links.ts";
import { menuBarLabels } from "./app-rules.ts";
import { AppWindows } from "./app-windows.ts";
import { menuBarImage, writeLinuxIcon, writeMacIcon, writeWindowsIcon } from "./app-icons.ts";
import { launcherFor, syncShortcuts } from "./app-shortcuts.ts";
import { ApprovalAlerts, approvalPageUrl, showsApproval } from "./approval-alerts.ts";
import { CompanyApps } from "./company-apps.ts";
import { DesktopApps, type AppShortcuts } from "./desktop-apps.ts";
import { detectHostSupport } from "./host-support.ts";
import { linuxApplicationsFolder, linuxIconFolder, linuxShortcutStore } from "./linux-shortcuts.ts";
import { macShortcutStore, macShortcutsFolder } from "./mac-shortcuts.ts";
import { windowsShortcutStore, windowsShortcutsFolder } from "./windows-shortcuts.ts";
import { mediaDecision, microphoneQuestionText } from "./media-permission.ts";
import { QuestionLayer } from "./question-layer.ts";
import { QuickAsk } from "./quick-ask.ts";
import { loginShellPath, mergePaths } from "./shell-path.ts";
import { asciiUserAgent } from "./user-agent.ts";
import { settleUserDataFolder } from "./user-data.ts";
import {
  afterLinkPath,
  appHostUrlPatterns,
  carriesAppHost,
  companyOutOfReach,
  followsCompanyApps,
  isAppUrl,
  isUnreachableRetry,
  newWindowOpensInBrowser,
  pagePermissionAllowed,
  startPath,
  unreachablePath,
} from "./window-rules.ts";

const here = dirname(fileURLToPath(import.meta.url));
let engine: Engine | null = null;
let server: ServerType | null = null;
let origin = "";
let companyOrigin: string | null = null;
let mainWindow: BrowserWindow | null = null;
let thisMacWindow: BrowserWindow | null = null;
const appOrigins = () => [origin, companyOrigin];
let quickAsk: QuickAsk | null = null;
let appWindows: AppWindows | null = null;
let pendingAppId: string | null = null;
let desktopApps: DesktopApps | null = null;
let companyApps: CompanyApps | null = null;
let hostSupport: AppHostSupport | null = null;
let approvalAlerts: ApprovalAlerts | null = null;
let stopApprovalAlerts: () => void = () => undefined;
const desktopId = randomUUID();
const shellParam = process.platform === "darwin" ? "desktop-mac" : "desktop";
const quickAskWarmupMs = 4000;
const smokeTest = process.argv.includes("--smoke-test");
if (smokeTest) setTimeout(() => app.exit(2), 420_000).unref();

const analysisSandboxCheck = `new Promise((resolve) => {
  const frame = document.createElement("iframe");
  frame.sandbox.add("allow-scripts");
  frame.style.display = "none";
  const onMessage = (event) => {
    if (event.source === frame.contentWindow && event.data && event.data.type === "ready") finish(true);
  };
  const finish = (ok) => {
    clearTimeout(timer);
    removeEventListener("message", onMessage);
    frame.remove();
    resolve(ok);
  };
  const timer = setTimeout(() => finish(false), 15000);
  addEventListener("message", onMessage);
  frame.addEventListener("load", () => {
    frame.contentWindow.postMessage({ type: "boot", worker: "postMessage({ type: 'ready' })" }, "*");
  }, { once: true });
  frame.src = "/api/analysis/sandbox";
  document.body.appendChild(frame);
})`;

const bundledPythonCheck = `fetch("/api/analysis/runtime").then((response) => response.json()).then(({ indexUrl }) => new Promise((resolve) => {
  if (!indexUrl) {
    resolve("no bundled Python");
    return;
  }
  const worker = "importScripts(" + JSON.stringify(indexUrl + "pyodide.js") + ");"
    + "loadPyodide({ indexURL: " + JSON.stringify(indexUrl) + " })"
    + ".then((pyodide) => pyodide.loadPackage(['numpy', 'pandas', 'matplotlib'])"
    + ".then(() => pyodide.runPython('import pandas, matplotlib; int(pandas.Series([1, 2]).sum())')))"
    + ".then((total) => postMessage({ type: 'python', total: Number(total) }), (error) => postMessage({ type: 'python', error: String(error) }));";
  const frame = document.createElement("iframe");
  frame.sandbox.add("allow-scripts");
  frame.style.display = "none";
  const onMessage = (event) => {
    if (event.source === frame.contentWindow && event.data && event.data.type === "python") finish(event.data.error || event.data.total);
  };
  const finish = (result) => {
    clearTimeout(timer);
    removeEventListener("message", onMessage);
    frame.remove();
    resolve(result);
  };
  const timer = setTimeout(() => finish("timed out"), 150000);
  addEventListener("message", onMessage);
  frame.addEventListener("load", () => frame.contentWindow.postMessage({ type: "boot", worker }, "*"), { once: true });
  frame.src = "/api/analysis/sandbox";
  document.body.appendChild(frame);
}))`;

function localDictationCheck(workerFile: string): string {
  return `new Promise((resolve) => {
  const worker = new Worker(${JSON.stringify(`/assets/${workerFile}`)}, { type: "module" });
  let device = "";
  const finish = (result) => {
    clearTimeout(timer);
    worker.terminate();
    resolve(result);
  };
  const timer = setTimeout(() => finish("timed out"), 180000);
  worker.onerror = (event) => finish("worker error: " + (event.message || "unknown"));
  worker.onmessage = (event) => {
    const reply = event.data;
    if (reply.type === "ready" && !device) {
      device = reply.device;
      const tone = new Float32Array(16000 * 2).map((_, index) => 0.1 * Math.sin((2 * Math.PI * 440 * index) / 16000));
      worker.postMessage({ type: "transcribe", id: 1, audio: tone, fallback: "en" }, [tone.buffer]);
    } else if (reply.type === "unavailable") {
      finish("the model did not load");
    } else if (reply.type === "failed") {
      finish("the transcription failed");
    } else if (reply.type === "transcribed") {
      finish(typeof reply.text === "string" ? "ok on " + device : "no text");
    }
  };
  const gpu = navigator.gpu ? navigator.gpu.requestAdapter().catch(() => null) : Promise.resolve(null);
  gpu.then((adapter) => {
    const device = adapter && adapter.features.has("shader-f16") ? "webgpu" : "wasm";
    worker.postMessage({ type: "prepare", device });
  });
})`;
}

const questionLayer = new QuestionLayer(() => origin);

async function askInDialog(text: ExecutorQuestionText, signal?: AbortSignal): Promise<ExecutorAnswer> {
  const choices: ExecutorAnswer[] = text.always ? ["allow", "always", "deny"] : ["allow", "deny"];
  const options = {
    type: "question" as const,
    buttons: text.always ? [text.allow, text.always, text.deny] : [text.allow, text.deny],
    defaultId: choices.length - 1,
    cancelId: choices.length - 1,
    noLink: true,
    message: text.title,
    detail: text.detail,
    ...(signal ? { signal } : {}),
  };
  const parent = mainWindow && mainWindow.isVisible() && !mainWindow.isMinimized() ? mainWindow : null;
  const answer = parent ? await dialog.showMessageBox(parent, options) : await dialog.showMessageBox(options);
  return signal?.aborted ? "deny" : (choices[answer.response] ?? "deny");
}

async function questionLanguages(): Promise<string[]> {
  const preferences = engine ? await engine.services.settings.read("preferences", Preferences) : null;
  const chosen = preferences && preferences.locale !== "auto" ? [preferences.locale] : [];
  return [...chosen, ...app.getPreferredSystemLanguages(), app.getLocale()];
}

const extensionStepOnThisMac: ExecutorExtensionStep = async (actions, signal) => {
  const text = extensionStepText(await questionLanguages());
  if (!mainWindow) createWindow();
  const shown = mainWindow ? await questionLayer.step(mainWindow, text, actions.reopen, signal) : null;
  return shown ?? "closed";
};

const askOnThisMac: ExecutorPrompt = async (question, signal) => {
  const text = executorQuestionText(question, await questionLanguages());
  if (process.platform === "darwin") app.dock?.bounce("critical");
  return deliberateAnswer(async () => {
    if (signal?.aborted) return "deny";
    if (!mainWindow) createWindow();
    const inApp = mainWindow ? await questionLayer.ask(mainWindow, text, signal) : null;
    return inApp ?? (await askInDialog(text, signal));
  });
};

async function startEngine(): Promise<string> {
  const path = mergePaths(await loginShellPath(), process.env.PATH, "/opt/homebrew/bin:/usr/local/bin");
  const cliEnv = { ...process.env, PATH: path };
  engine = await createEngine(
    {
      mode: "local",
      dataDir: process.env.POLEN_DATA_DIR ?? join(homedir(), ".moss"),
      host: "127.0.0.1",
      port: 0,
      webDir: join(here, "web"),
      artifactRuntimeDir: join(here, "artifact-runtime"),
      devOrigins: [],
      ...companyUrlFrom(process.env),
    },
    {
      cliEnv,
      executorPrompt: askOnThisMac,
      executorExtensionStep: extensionStepOnThisMac,
      userBrowser: {
        launcher: { nodePath: process.execPath, nodeEnv: { ELECTRON_RUN_AS_NODE: "1" } },
        openExternal: (url) => shell.openExternal(url),
      },
    },
  );
  const started = engine;
  const port = await new Promise<number>((resolve) => {
    server = serve({ fetch: started.app.fetch, hostname: "127.0.0.1", port: 0 }, (info: AddressInfo) =>
      resolve(info.port),
    );
  });
  started.setPort(port);
  if (server) started.attachUpgrade(server);
  return `http://127.0.0.1:${port}`;
}

async function signIn(url: string): Promise<void> {
  if (!engine) return;
  const token = await engine.auth.createSession();
  await session.defaultSession.cookies.set({
    url,
    name: engine.auth.cookieName(),
    value: token,
    httpOnly: true,
    sameSite: "strict",
    expirationDate: Math.floor(Date.now() / 1000) + 30 * 24 * 60 * 60,
  });
}

const previewTextCheck = `new Promise((resolve) => {
  const started = Date.now();
  const check = () => {
    const ready = document.getElementById("polen-ready");
    if (ready) resolve(ready.textContent);
    else if (Date.now() - started > 15000) resolve(document.body ? document.body.innerText.slice(0, 200) : "");
    else setTimeout(check, 100);
  };
  check();
})`;

async function artifactPreviewRuns(window: BrowserWindow): Promise<string> {
  if (!engine) return "no engine";
  const artifact = await createPreviewCheck(engine.database.db);
  const preview = new BrowserWindow({
    show: false,
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  try {
    const url: unknown = await window.webContents.executeJavaScript(
      `fetch(${JSON.stringify(`/api/artifacts/${artifact.id}/versions/1/preview-url`)}).then((response) => response.json()).then((body) => body.url)`,
    );
    if (typeof url !== "string" || !url.startsWith("/")) return "no preview link";
    await preview.loadURL(`${origin}${url}`);
    const text: unknown = await preview.webContents.executeJavaScript(previewTextCheck);
    return String(text);
  } finally {
    preview.destroy();
    await artifact.remove();
  }
}

async function smokeTestResult(window: BrowserWindow): Promise<number> {
  try {
    const status: unknown = await window.webContents.executeJavaScript(
      "fetch('/api/health').then((response) => response.status)",
    );
    if (status !== 200) {
      console.error("Smoke test: the engine did not answer");
      return 1;
    }
    if (!(await checkTerminal())) {
      console.error("Smoke test: the terminal did not open");
      return 3;
    }
    const shortcut = quickAsk?.registered;
    if (!shortcut || !globalShortcut.isRegistered(shortcut)) {
      console.error("Smoke test: the quick question shortcut is not registered");
      return 4;
    }
    if (!(await quickAsk?.opensForCheck())) {
      console.error("Smoke test: the quick question window did not open");
      return 5;
    }
    if (!(await questionLayer.opensForCheck(window))) {
      console.error("Smoke test: the question over the chat did not open");
      return 10;
    }
    if ((await window.webContents.executeJavaScript(analysisSandboxCheck)) !== true) {
      console.error("Smoke test: the data analysis sandbox did not start under the app's security policy");
      return 6;
    }
    const preview = await artifactPreviewRuns(window);
    if (preview !== previewCheckText) {
      console.error(`Smoke test: the app artifact preview did not run (${preview})`);
      return 8;
    }
    const python: unknown = await window.webContents.executeJavaScript(bundledPythonCheck);
    if (python !== 3) {
      console.error(`Smoke test: the bundled Python did not run (${String(python)})`);
      return 7;
    }
    const workerFile = readdirSync(join(here, "web", "assets")).find((name) =>
      /^whisper-worker-[\w-]+\.js$/.test(name),
    );
    const dictation: unknown = workerFile
      ? await window.webContents.executeJavaScript(localDictationCheck(workerFile))
      : "the dictation worker is not in the build";
    if (typeof dictation !== "string" || !dictation.startsWith("ok on ")) {
      console.error(`Smoke test: dictation on the device did not work (${String(dictation)})`);
      return 9;
    }
    return 0;
  } catch {
    console.error("Smoke test: the window could not reach the engine");
    return 1;
  }
}

async function applyQuickAskShortcut(): Promise<void> {
  if (!engine || !quickAsk) return;
  const preferences = await engine.services.settings.read("preferences", Preferences);
  if (!quickAsk.apply(preferences.quickAskShortcut)) {
    console.error(`The quick question shortcut ${preferences.quickAskShortcut} is taken by another app`);
  }
}

function openInMain(path: string): void {
  if (!mainWindow) createWindow();
  void mainWindow?.loadURL(`${companyOrigin ?? origin}${path}?shell=${shellParam}`);
  mainWindow?.show();
  if (process.platform === "darwin") app.focus({ steal: true });
  mainWindow?.focus();
}

function createWindow(): void {
  const isMac = process.platform === "darwin";
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 880,
    minHeight: 600,
    show: false,
    title: brand.name,
    backgroundColor: nativeTheme.shouldUseDarkColors ? "#121514" : "#F5F6F5",
    ...(isMac ? { titleBarStyle: "hiddenInset" as const, trafficLightPosition: { x: 14, y: 16 } } : {}),
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: true,
    },
  });
  followCompanyWindows();
  mainWindow.once("ready-to-show", () => mainWindow?.show());
  if (smokeTest) {
    const window = mainWindow;
    window.webContents.once("did-finish-load", () => {
      void smokeTestResult(window).then((code) => app.exit(code));
    });
  }
  keepInside(mainWindow, appOrigins);
  mainWindow.webContents.on("did-fail-load", (_event, errorCode, _description, url, mainFrame) => {
    if (companyOutOfReach({ companyOrigin, url, errorCode, mainFrame })) {
      void mainWindow?.loadURL(`${origin}${unreachablePath(shellParam)}`);
    }
  });
  void mainWindow.loadURL(`${origin}${startPath(companyOrigin, shellParam)}`);
  mainWindow.on("closed", () => {
    mainWindow = null;
    followCompanyWindows();
  });
}

function keepInside(window: BrowserWindow, origins: () => (string | null)[]): void {
  window.webContents.setWindowOpenHandler(({ url }) => {
    if (newWindowOpensInBrowser(url, { origins: origins(), companyOrigin })) void shell.openExternal(url);
    else openAppLink(url);
    return { action: "deny" };
  });
  window.webContents.on("will-navigate", (event, url) => {
    if (isAppUrl(url, origins())) return;
    event.preventDefault();
    if (/^https?:\/\//.test(url)) void shell.openExternal(url);
    else openAppLink(url);
  });
}

function openAppLink(link: string): void {
  const settings = thisComputerPathsFromLink(link);
  if (settings) {
    if (companyOrigin && mainWindow)
      showInMainWindow(mainWindow, `${origin}${settings.mainWindow}?shell=${shellParam}`);
    else openThisMac(settings.ownWindow);
    return;
  }
  const appId = appIdFromLink(link);
  if (!appId) return;
  if (appWindows) appWindows.open(appId);
  else pendingAppId = appId;
}

function showInMainWindow(window: BrowserWindow, url: string): void {
  void window.loadURL(url);
  if (window.isMinimized()) window.restore();
  window.show();
  window.focus();
}

async function preferredLanguages(): Promise<string[]> {
  const preferences = engine ? await engine.services.settings.read("preferences", Preferences) : null;
  const chosen = preferences && preferences.locale !== "auto" ? [preferences.locale] : [];
  return [...chosen, ...app.getPreferredSystemLanguages(), app.getLocale()];
}

function shortcutsForThisComputer(): AppShortcuts | null {
  if (smokeTest) return null;
  if (process.platform === "darwin") {
    const store = macShortcutStore({ folder: macShortcutsFolder(homedir()), writeIcon: writeMacIcon });
    return { sync: (apps) => syncShortcuts(store, apps, null) };
  }
  const launcher = launcherFor({
    execPath: process.execPath,
    defaultApp: Boolean(process.defaultApp),
    entry: process.argv[1] ? resolve(process.argv[1]) : undefined,
    appImage: process.env.APPIMAGE,
  });
  if (process.platform === "win32") {
    const store = windowsShortcutStore({
      folder: windowsShortcutsFolder(app.getPath("appData")),
      iconFolder: join(app.getPath("userData"), "app-icons"),
      launcher,
      writeIcon: writeWindowsIcon,
      links: {
        write: (path, details) => shell.writeShortcutLink(path, "create", details),
        read: (path) => shell.readShortcutLink(path),
      },
    });
    return { sync: (apps) => syncShortcuts(store, apps, launcher) };
  }
  if (process.platform === "linux") {
    const store = linuxShortcutStore({
      folder: linuxApplicationsFolder(homedir(), process.env.XDG_DATA_HOME),
      iconFolder: linuxIconFolder(homedir(), process.env.XDG_DATA_HOME),
      launcher,
      writeIcon: writeLinuxIcon,
    });
    return { sync: (apps) => syncShortcuts(store, apps, launcher) };
  }
  return null;
}

function companyAppsAt(companyServer: string | null): CompanyApps | null {
  if (!companyServer || !hostSupport) return null;
  return new CompanyApps({
    origin: companyServer,
    desktop: { desktop: desktopId, support: hostSupport },
    fetch: (url, init) => session.defaultSession.fetch(url, init),
    onEvent: (event) => desktopApps?.handle(event),
    onConnected: () => void desktopApps?.sync(),
  });
}

function tellCompanyWhatThisComputerSupports(): void {
  const webRequest = session.defaultSession.webRequest;
  const target = companyApps;
  if (!target || !hostSupport) {
    webRequest.onBeforeSendHeaders(null);
    return;
  }
  const value = appHostHeaders({ desktop: desktopId, support: hostSupport });
  webRequest.onBeforeSendHeaders({ urls: appHostUrlPatterns(target.origin) }, (details, callback) => {
    const requestHeaders = details.requestHeaders;
    if (carriesAppHost(details.url, target.origin)) Object.assign(requestHeaders, value);
    callback({ requestHeaders });
  });
}

function followCompanyWindows(): void {
  companyApps?.setActive(
    followsCompanyApps({
      companyOrigin,
      mainWindowOpen: mainWindow !== null,
      appWindowsOpen: appWindows?.openIds.length ?? 0,
    }),
  );
}

function followAppsAt(companyServer: string | null): void {
  companyApps?.stop();
  companyApps = companyAppsAt(companyServer);
  tellCompanyWhatThisComputerSupports();
  followCompanyWindows();
}

async function startDesktopApps(): Promise<void> {
  const apps = engine?.apps;
  if (!apps) return;
  const host = await detectHostSupport();
  hostSupport = host;
  apps.setHost(host);
  const shell = new DesktopApps({
    list: () => (companyApps ? companyApps.list() : apps.list()),
    windows: () => appWindows,
    labels: async () => menuBarLabels(await preferredLanguages()),
    menuBarImage: (installed) => menuBarImage(installed.icon),
    host: () => host,
    shortcuts: shortcutsForThisComputer(),
  });
  desktopApps = shell;
  followAppsAt(companyOrigin);
  apps.setShortcutApplier((appId, accelerator) => (companyApps ? true : shell.applyShortcut(appId, accelerator)));
  apps.onEvent((event) => {
    if (!companyApps) shell.handle(event);
  });
  await shell.sync();
}

function openApproval(approval: Approval): void {
  const appId = appIdOfConversation(approval.conversationId);
  if (appId !== null) {
    appWindows?.open(appId);
    return;
  }
  if (!mainWindow) createWindow();
  const window = mainWindow;
  if (!window) return;
  showInMainWindow(window, approvalPageUrl(origin, approval.conversationId, shellParam));
}

function startApprovalAlerts(): void {
  const services = engine?.services;
  if (!services || smokeTest || !Notification.isSupported()) return;
  const alerts = new ApprovalAlerts({
    describe: async (approval) => approvalNotification(approval, resolveLocale(await preferredLanguages())),
    show: (text, onClick) => {
      const notification = new Notification({ title: text.title, body: text.body });
      notification.on("click", onClick);
      notification.show();
      return { close: () => notification.close() };
    },
    incognito: async (conversationId) =>
      (await services.repository.getConversation(conversationId))?.incognito === true,
    watching: (approval) => {
      const focused = BrowserWindow.getFocusedWindow();
      if (!focused || !focused.isVisible() || focused.isMinimized()) return false;
      return showsApproval(focused.webContents.getURL(), origin, approval.conversationId);
    },
    open: openApproval,
  });
  approvalAlerts = alerts;
  stopApprovalAlerts = services.approvals.onChange((approval) => void alerts.handle(approval));
}

function registerAppLinks(): void {
  if (process.platform === "linux") {
    if (process.env.APPIMAGE) return;
    process.env.CHROME_DESKTOP ??= `${brand.slug}.desktop`;
  }
  const launcher = process.defaultApp ? process.argv[1] : undefined;
  const registered = launcher
    ? app.setAsDefaultProtocolClient(appLinkScheme, process.execPath, [resolve(launcher)])
    : app.setAsDefaultProtocolClient(appLinkScheme);
  if (!registered) console.error(`Could not register the ${appLinkScheme}:// links`);
}

function openThisMac(path = "/settings"): void {
  if (!origin) return;
  if (thisMacWindow) {
    void thisMacWindow.loadURL(`${origin}${path}`);
    thisMacWindow.focus();
    return;
  }
  thisMacWindow = new BrowserWindow({
    width: 980,
    height: 720,
    minWidth: 720,
    minHeight: 520,
    title: brand.name,
    backgroundColor: nativeTheme.shouldUseDarkColors ? "#121514" : "#F5F6F5",
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: true },
  });
  keepInside(thisMacWindow, () => [origin]);
  void thisMacWindow.loadURL(`${origin}${path}`);
  thisMacWindow.on("closed", () => {
    thisMacWindow = null;
  });
}

async function applyMenu(): Promise<void> {
  if (process.platform !== "darwin") {
    Menu.setApplicationMenu(null);
    return;
  }
  const preferences = engine ? await engine.services.settings.read("preferences", Preferences) : null;
  const chosen = preferences && preferences.locale !== "auto" ? [preferences.locale] : [];
  const label = thisMacMenuLabel([...chosen, ...app.getPreferredSystemLanguages(), app.getLocale()]);
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      {
        role: "appMenu",
        submenu: [
          { role: "about" },
          { type: "separator" },
          { label, click: () => openThisMac() },
          { type: "separator" },
          { role: "services" },
          { type: "separator" },
          { role: "hide" },
          { role: "hideOthers" },
          { role: "unhide" },
          { type: "separator" },
          { role: "quit" },
        ],
      },
      { role: "editMenu" },
      { role: "viewMenu" },
      { role: "windowMenu" },
    ]),
  );
}

function followTheLink(): void {
  const next = engine?.window.companyOrigin() ?? null;
  if (next === companyOrigin) return;
  const path = afterLinkPath({
    before: companyOrigin,
    after: next,
    executorOn: engine?.executor.client?.status().enabled ?? false,
    shell: shellParam,
  });
  companyOrigin = next;
  void mainWindow?.loadURL(`${origin}${path}`);
  if (!desktopApps) return;
  followAppsAt(next);
  void desktopApps.reset();
}

const microphoneAllowedOrigins = new Set<string>();

async function askForMicrophone(requester: string): Promise<boolean> {
  const preferences = engine ? await engine.services.settings.read("preferences", Preferences) : null;
  const chosen = preferences && preferences.locale !== "auto" ? [preferences.locale] : [];
  const text = microphoneQuestionText(requester, [...chosen, ...app.getPreferredSystemLanguages(), app.getLocale()]);
  const options = {
    type: "question" as const,
    buttons: [text.allow, text.deny],
    defaultId: 1,
    cancelId: 1,
    noLink: true,
    message: text.title,
    detail: text.detail,
  };
  const parent = mainWindow && mainWindow.isVisible() && !mainWindow.isMinimized() ? mainWindow : null;
  const answer = parent ? await dialog.showMessageBox(parent, options) : await dialog.showMessageBox(options);
  return answer.response === 0;
}

function denyPermissions(): void {
  session.defaultSession.setPermissionRequestHandler((webContents, permission, callback, details) => {
    if (permission === "media") {
      const decision = mediaDecision({
        requestingUrl: details.requestingUrl || webContents.getURL(),
        mediaTypes: "mediaTypes" in details ? (details.mediaTypes ?? []) : [],
        localOrigin: origin,
        companyOrigin,
        allowedOrigins: microphoneAllowedOrigins,
      });
      if (decision.action !== "ask") {
        callback(decision.action === "allow");
        return;
      }
      void askForMicrophone(decision.origin)
        .catch(() => false)
        .then((allowed) => {
          if (allowed) microphoneAllowedOrigins.add(decision.origin);
          callback(allowed);
        });
      return;
    }
    callback(
      pagePermissionAllowed({
        permission,
        pageUrl: webContents.getURL(),
        origins: appOrigins(),
      }),
    );
  });
}

const userData = settleUserDataFolder(app.getPath("appData"), brand.slug);
app.setPath("userData", userData.folder);
if (userData.movedFrom) console.warn(`Moved the app data folder from ${userData.movedFrom} to ${userData.folder}`);
app.userAgentFallback = asciiUserAgent(app.userAgentFallback, app.getName(), brand.slug);

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("open-url", (event, url) => {
    event.preventDefault();
    openAppLink(url);
  });

  app.on("second-instance", (_event, argv) => {
    const link = appLinkFromArgv(argv);
    if (link) {
      openAppLink(link);
      return;
    }
    if (!origin) return;
    if (!mainWindow) {
      createWindow();
      return;
    }
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
  });

  app.whenReady().then(async () => {
    origin = await startEngine();
    companyOrigin = engine?.window.companyOrigin() ?? null;
    engine?.window.onChange(followTheLink);
    await applyMenu();
    denyPermissions();
    await signIn(origin);
    quickAsk = new QuickAsk({ origin: () => companyOrigin ?? origin, shellParam, openInMain });
    await applyQuickAskShortcut();
    engine?.services.settings.setShortcutApplier((accelerator) => quickAsk?.apply(accelerator) ?? true);
    engine?.services.settings.onChange((key) => {
      if (key !== "preferences") return;
      void applyQuickAskShortcut();
      void applyMenu();
    });
    if (!smokeTest) registerAppLinks();
    appWindows = new AppWindows({
      origin: () => companyOrigin ?? origin,
      shellParam,
      keepInside: (window) => keepInside(window, appOrigins),
      keepsRunning: (appId) => desktopApps?.keepsRunning(appId) ?? false,
      unreachablePage: (failure) =>
        companyOutOfReach({ companyOrigin, ...failure }) ? `${origin}${unreachablePath(shellParam)}` : null,
      isRetry: (url) => isUnreachableRetry(url, { localOrigin: origin, companyOrigin }),
      onChange: followCompanyWindows,
    });
    void startDesktopApps();
    startApprovalAlerts();
    const startAppId = pendingAppId ?? appIdFromLink(appLinkFromArgv(process.argv) ?? "");
    pendingAppId = null;
    if (startAppId) appWindows.open(startAppId);
    else createWindow();
    if (!smokeTest) setTimeout(() => quickAsk?.prepare(), quickAskWarmupMs).unref();
    app.on("activate", () => {
      if (!mainWindow) createWindow();
    });
  });

  app.on("window-all-closed", () => {
    if (process.platform !== "darwin") app.quit();
  });

  app.on("will-quit", () => globalShortcut.unregisterAll());

  app.on("before-quit", () => {
    stopApprovalAlerts();
    approvalAlerts?.dispose();
    quickAsk?.dispose();
    companyApps?.stop();
    companyApps = null;
    desktopApps?.dispose();
    appWindows?.dispose();
    server?.close();
    engine?.close();
  });
}
