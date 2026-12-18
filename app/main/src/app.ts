import { app, BrowserWindow, clipboard, dialog, globalShortcut, ipcMain, Menu, Notification, nativeImage, net, powerMonitor, screen, shell, systemPreferences, Tray, webContents } from "electron";
import { cpus, freemem, release as osRelease, totalmem, version as osVersion } from "node:os";
import { existsSync } from "node:fs";
import { open as openFile } from "node:fs/promises";
import { CallSource } from "../../core/callSource.ts";
import { readSpot } from "../../core/pill.ts";
import { ProposalWording } from "../../core/typeProposal.ts";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { backgroundLine, islandSize, offerBriefLines, showsConversation, showsMeeting, sizesItself } from "../../island/src/geometry.ts";
import type { Geometry, IslandAction, IslandState } from "../../island/src/types.ts";
import { createBridge } from "./bridge.ts";
import { CallSoundWatch } from "./call-sound.ts";
import { CallAudioSession, parseSessionsLine } from "./call-audio-session.ts";
import { signInHostsFor, type ReportedPlatform } from "./config.ts";
import { IslandController, type Caller } from "./controller.ts";
import { DashboardHost } from "./dashboard.ts";
import { Drafts } from "./drafts.ts";
import { createLogger } from "./logger.ts";
import { createAudioTrace, createTranscriptTrace } from "./transcript-trace.ts";
import { JsonSettings } from "./settings.ts";
import { ShortcutManager } from "./shortcut.ts";
import type { UpdateState, UpdateStatus } from "./updater.ts";
import { microphoneLabel, microphoneSettingsUrl } from "./permissions.ts";
import { micChoices, trayItems } from "./tray-menu.ts";
import { computerLine, cpuTimes, createLoadMeter } from "./computer-load.ts";
import { countTraffic, drainTraffic, heaviestPrograms, launchCounts, parsePs, parseTasklist, processName, resourceLine, trackedChildren, type HeavyProgram, type ResourceSample } from "./resources.ts";
import { startsPageAtLaunch } from "./calendar-watch.ts";
import { createBrowserCallWatch } from "./windows/browser-call.ts";
import { callSourceForExe } from "./windows/call-sources.ts";
import { createCrmScreenWatcher } from "./crm-screen-watcher.ts";
import { createSlowSteps } from "./slow-step.ts";
import { createStallWatch } from "./stall-watch.ts";
import { createPageHeartbeat } from "./page-heartbeat.ts";
import { CrmPages } from "../../core/crmPages.ts";
import { runQuiet } from "./platform/exec.ts";
import { createPlatform } from "./platform/index.ts";
import { spawnMacHelper } from "./platform/mac/helper.ts";
import type { DetectedCaller } from "./platform/types.ts";
import { createPageReader, crmUrlsOf, encodePowerShell, hostnamesOf, type BrowserPage } from "./windows/browser-pages.ts";

const here = dirname(fileURLToPath(import.meta.url));
/** The app's icon (the Vocify mark): the dock on a Mac, the taskbar and title bar and the tray on Windows. */
const appIconPath = join(here, "../../island/dist/icon.png");

export type AppOptions = {
  /** The page the dashboard window loads. */
  dashboardUrl: string;
  /** A local page standing in for the dashboard (the demo): its file URL counts as the app. */
  trustFiles?: boolean;
  userDataDir: string;
  /** Drops the island below the top edge, to run beside another island instead of on top of it. */
  islandOffsetY?: number;
  /** The demo's window of buttons that stand in for the platform's call detection. */
  controls?: boolean;
  /** The platform name the dashboard is told (default: the real one). */
  reportedPlatform?: ReportedPlatform;
  /** For trying the permission flow: microphone and call audio start "not asked" until the dashboard asks for them. */
  testPermissions?: boolean;
  /** How long the dashboard page is kept after its last activity before it may be given back (default 30 s). */
  releaseGraceMs?: number;
};

export type AppHandle = {
  controller: IslandController;
  dashboard: DashboardHost;
  island: BrowserWindow;
  /** Test hook: what the island window is sized to right now. */
  islandBounds(): { x: number; y: number; width: number; height: number };
  /** The platform helper's job, by hand: the app now holding the microphone. */
  detectCall(caller: Caller | null): void;
  /** Test hook: a `shell:state` update, as the dashboard page sends it, without a page. */
  shellState(state: Record<string, unknown>): void;
  choosePlacement(next: "notch" | "side"): void;
  /** Test hook: the icon of an app, as the island shows it (a small PNG data URL), or null. */
  iconFor(path: string): Promise<string | null>;
  /** Test hook: what the dashboard would be told about permissions. */
  permissions(): Promise<unknown>;
  /** What the app costs the computer now, per process and per program launched (resources.ts), for the idle measurement. */
  measureResources(): Promise<ResourceSample>;
  /** True when a restart would interrupt nothing: no recording and no call update on screen. */
  canInstallUpdate(): boolean;
  /** Restart now: the same, except an open window does not hold it back (the rep asked). */
  canRestartForUpdate(): boolean;
  /** True when this start is the restart into an update and Vocify's window was out of sight when the rep chose it: the
   * island alone comes back. With the window in view (Restart pressed in it), it opens again as it was. */
  startsOutOfSight: boolean;
  /** Called just before an update restarts the app. */
  markUpdateRestart(): void;
  /** The updater, which starts after the app: "Check for updates" in the tray and the dashboard's Settings use it. */
  attachUpdater(updater: { check(): void; install(): boolean; state(): UpdateState }): void;
  /** The updater's state changed: the dashboard's Settings is told. */
  updateStateChanged(state: UpdateState): void;
  /** A downloaded build is ready and the app is idle: one native notice; its click calls `restart`. */
  notifyUpdate(version: string, restart: () => void): void;
  /** Writes a line to the app's log file. */
  log(message: string): void;
  quit(): void;
};

type Placement = { geometry: Geometry; midX: number; originX: number; originY: number };

/** The built-in screen's notch on a Mac, from vocify-mac-helper's `screen`. Everywhere else the screen is measured from Electron. */
function measureMac(helperPath: string): Promise<Placement | null> {
  return new Promise((resolve) => {
    const helper = spawnMacHelper(helperPath, "screen");
    let output = "";
    const timer = setTimeout(() => helper.kill(), 5000);
    helper.stdout.on("data", (chunk) => void (output += chunk.toString()));
    helper.on("exit", () => {
      clearTimeout(timer);
      try {
        const raw = JSON.parse(output) as { width?: number; height?: number; originX?: number; originY?: number; menuBar?: number; notchWidth?: number; barHeight?: number; midX?: number };
        if (!raw.width || !raw.height) return resolve(null);
        resolve({
          geometry: { notchWidth: raw.notchWidth ?? 0, barHeight: raw.barHeight ?? Math.max(raw.menuBar ?? 0, 30), screenHeight: raw.height },
          midX: raw.midX ?? raw.width / 2,
          originX: raw.originX ?? 0,
          originY: raw.originY ?? 0,
        });
      } catch {
        resolve(null);
      }
    });
  });
}


function measureElectron(display: Electron.Display = screen.getPrimaryDisplay()): Placement {
  const menuBar = display.workArea.y - display.bounds.y;
  return {
    geometry: { notchWidth: 0, barHeight: Math.max(menuBar, 30), screenHeight: display.bounds.height },
    midX: display.bounds.width / 2,
    originX: display.bounds.x,
    originY: display.bounds.y,
  };
}

/** Pages that may use the microphone and open inside the app: Vocify's own, this computer, and the dashboard that was configured. */
const trustedHostsFor = (dashboardUrl: string) => {
  let configured = "";
  try {
    configured = new URL(dashboardUrl).hostname.toLowerCase();
  } catch {
    // Not a URL: only the built-in hosts are trusted.
  }
  return (host: string): boolean => {
    const h = host.toLowerCase();
    return h === "localhost" || h === "127.0.0.1" || h === "getvocify.com" || h.endsWith(".getvocify.com") || (configured !== "" && h === configured);
  };
};

/** Page crashes within this window are counted together; more than a few in it means a reload will not hold. */
const CRASH_WINDOW_MS = 5 * 60_000;

export async function startApp(options: AppOptions): Promise<AppHandle> {
  const log = createLogger(join(options.userDataDir, "logs", "vocify.log"));
  // The app's own steps on the main thread, timed: one that takes long is in the log by name (slow-step.ts).
  const timed = createSlowSteps({ now: () => performance.now(), log });
  // A page that dies is loaded again where it is handled (the island, the dashboard). When that keeps happening, a reload
  // is not enough: the rep is offered a restart, once per window of time, and the app stays up meanwhile.
  const pageCrashes: number[] = [];
  let restartOfferedAt = Number.NEGATIVE_INFINITY;
  const pageCrashed = () => {
    const now = Date.now();
    pageCrashes.push(now);
    while (pageCrashes.length > 0 && now - pageCrashes[0] > CRASH_WINDOW_MS) pageCrashes.shift();
    if (pageCrashes.length <= 3 || now - restartOfferedAt < CRASH_WINDOW_MS) return;
    restartOfferedAt = now;
    const spanish = ProposalWording.language(app.getLocale()) === "es";
    void dialog
      .showMessageBox({
        type: "warning",
        message: spanish ? "Shark ha tenido que recargar varias veces seguidas." : "Shark has had to reload several times in a row.",
        detail: spanish ? "Reiniciarlo suele arreglarlo. Una grabación en curso se corta." : "Restarting usually fixes it. A recording in progress is cut.",
        buttons: [spanish ? "Reiniciar Shark" : "Restart Shark", spanish ? "Seguir así" : "Keep going"],
        defaultId: 1,
        cancelId: 1,
      })
      .then(({ response }) => {
        if (response === 0) {
          app.relaunch();
          app.quit();
        }
      });
  };
  // An uncaught error in the main process would otherwise stop at Electron's error box, which holds the app (and so the
  // island) until it is answered, and leaves nothing in the log.
  process.on("uncaughtException", (error) => log(`uncaught exception: ${error.stack ?? String(error)}`));
  process.on("unhandledRejection", (reason) => log(`unhandled rejection: ${reason instanceof Error ? reason.stack ?? reason.message : String(reason)}`));
  const settings = new JsonSettings(join(options.userDataDir, "settings.json"));
  // The restart into an update brings back what was there: the island alone when Vocify's window was out of sight (it
  // must not throw the window up as if the rep had just launched it), the window too when the rep pressed Restart in it
  // (a rep who saw it close and not come back took Vocify for not reopening, 2026-11-23).
  const startsOutOfSight = settings.get("restartedForUpdate") === true && settings.get("windowInViewAtUpdate") !== true;
  settings.set("restartedForUpdate", false);
  settings.set("windowInViewAtUpdate", false);
  const drafts = new Drafts(join(options.userDataDir, "meetings"));
  const platform = process.platform;
  // The Mac's native helper: shipped in the app's Resources, or built next to the sources in development.
  const macHelper = platform === "darwin" ? (app.isPackaged ? join(process.resourcesPath, "mac-helper", "vocify-mac-helper") : join(here, "../../native/mac-helper/dist/vocify-mac-helper")) : null;
  const macPanel = platform === "darwin" ? (app.isPackaged ? join(process.resourcesPath, "mac-panel", "mac_panel.node") : join(here, "../../native/mac-panel/dist/mac_panel.node")) : null;
  // Windows' native helper (native/win-helper): shipped in the app's Resources, or built next to the sources. Absent
  // (a build without it, development on another system), the PowerShell readers are used.
  const winHelperFile = platform === "win32" ? (app.isPackaged ? join(process.resourcesPath, "win-helper", "vocify-win-helper.exe") : join(here, "../../native/win-helper/dist/vocify-win-helper.exe")) : null;
  const winHelper = winHelperFile && existsSync(winHelperFile) ? winHelperFile : null;
  const placement = (macHelper ? await measureMac(macHelper) : null) ?? measureElectron();
  // The Mac's own screen, with its notch, as the helper measured it: where the island sits unless the rep moved it.
  const macOwn: Placement | null = platform === "darwin" ? { ...placement, geometry: { ...placement.geometry } } : null;
  /** The screen the rep moved the island to, while it is still connected. Nothing chosen (or gone) means the main screen. */
  const chosenDisplay = (): Electron.Display | null => {
    const id = settings.get("islandDisplayId");
    return typeof id === "number" ? screen.getAllDisplays().find((display) => display.id === id) ?? null : null;
  };
  const measureNow = (): Placement => {
    const chosen = chosenDisplay();
    return chosen ? measureElectron(chosen) : macOwn ?? measureElectron();
  };
  const takePlacement = (next: Placement) => {
    placement.geometry = next.geometry;
    placement.midX = next.midX;
    placement.originX = next.originX;
    placement.originY = next.originY;
  };
  takePlacement(measureNow());
  const offsetY = options.islandOffsetY ?? 0;
  const dashboardHolder: { host: DashboardHost | null } = { host: null };
  // The CRM record last on screen in a browser and when it was last seen there. A call app in front (Zoom, Teams) hides
  // the browser, but the record the rep came from is still the call's contact.
  const CRM_SEEN_FOR_MS = 10 * 60_000;
  // A video meeting (Meet, Zoom, Teams…) is with whoever was invited, not with the last contact the rep looked at: only a
  // record opened right before joining counts. 2026-11-23: a Meet got the contact a rep had open 3.5 minutes before.
  const MEETING_CRM_SEEN_FOR_MS = 90_000;
  let lastCrm: { urls: string[]; at: number } | null = null;
  /** CRM pages for the log: site and path (record ids, no query string), the first three. */
  const pagePaths = (urls: string[]) =>
    urls
      .slice(0, 3)
      .map((url) => {
        try {
          const parsed = new URL(url);
          return `${parsed.hostname.split(".")[0]}${parsed.pathname}`;
        } catch {
          return "?";
        }
      })
      .join(", ");
  const freshCrm = (meeting = false) => (lastCrm && Date.now() - lastCrm.at < (meeting ? MEETING_CRM_SEEN_FOR_MS : CRM_SEEN_FOR_MS) ? lastCrm.urls : []);
  /** Windows: the call's record is the CRM page last in front (a dialer such as Ringover may be in front now, and another
   * window may show a list); only when none was seen lately, every browser window's CRM pages. A meeting takes only a
   * record in front right before it: a CRM window left open somewhere is not who the meeting is with. */
  const callPagesOf = (pages: BrowserPage[], meeting = false) => {
    const fresh = freshCrm(meeting);
    const urls = fresh.length > 0 || meeting ? fresh : crmUrlsOf(pages);
    log(`call record${meeting ? " (meeting)" : ""}: ${fresh.length > 0 ? "last in front" : meeting ? "none" : "browser windows"}: ${pagePaths(urls) || "no CRM page"}`);
    return urls;
  };

  // The OS's own services (call audio, call detection, the CRM tab, permissions), built for this OS in one place.
  const os = createPlatform(platform, {
    systemPreferences,
    openExternal: (url) => void shell.openExternal(url),
    protocolApp: (scheme) => app.getApplicationNameForProtocol(scheme),
    systemAudioStarted: { get: () => settings.get("systemAudioStarted") === true, set: () => settings.set("systemAudioStarted", true) },
    appPids: () => app.getAppMetrics().map((metric) => metric.pid),
    crmTabsAnswer: {
      get: () => {
        const stored = settings.get("crmTabs");
        return stored === "authorized" || stored === "denied" ? stored : undefined;
      },
      set: (value) => settings.set("crmTabs", value),
    },
    log,
    nativeHelperPath: macHelper ?? winHelper,
    nativePanelPath: macPanel,
  });

  /* ---------- who is on the call ---------- */

  // Every browser window's address (a call in the browser, the CRM pages of a call): asked of the reader the CRM watcher
  // keeps running, not of a new PowerShell each time (one every 4 s while a browser holds the mic); a new one only when
  // that reader gives no answer.
  const pageReader = createPageReader(
    async (script) =>
      (await os.crmScreenReader.pagesOutput?.()) ??
      runQuiet("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-EncodedCommand", encodePowerShell(script)], 10_000),
    () => Date.now(),
  );

  // The app's own icon, as the Swift island shows it: asked of the system once per app, kept as a small image.
  const icons = new Map<string, string | null>();
  const iconFor = async (path: string | null): Promise<string | null> => {
    if (!path) return null;
    if (icons.has(path)) return icons.get(path) ?? null;
    let dataUrl: string | null = null;
    // The system answers a missing file with a generic document icon, which would be the wrong picture.
    if (!existsSync(path)) return null;
    try {
      // "normal" is 32 px on both systems; "large" is unsupported on macOS and crashes Electron there.
      const image = await app.getFileIcon(path, { size: "normal" });
      if (!image.isEmpty()) dataUrl = image.resize({ width: 36, height: 36 }).toDataURL();
    } catch {
      // No icon for this app: the island draws its generic mark.
    }
    icons.set(path, dataUrl);
    // Once per app: whether the island shows its icon (a Store app's comes from its running executable, see pickCaller).
    log(`call app icon: ${dataUrl ? "from" : "none for"} ${path.split(/[\\/]/).pop()}`);
    return dataUrl;
  };

  const sourceOf = (caller: Caller | null, pages: BrowserPage[]): CallSource | null => callSourceForExe(caller?.appId) ?? CallSource.page(pages.map((p) => p.url));
  /**
   * An app on the mic that no list or page names (a dialer, a phone app Vocify does not know): it is a call all the same,
   * of no known kind. The dashboard needs it: a meeting going on in the calendar is not this call (2026-11-30: a Ringover
   * call made during a calendar meeting was saved on the meeting's guest).
   */
  const someApp = (caller: Caller | null): CallSource | null => (caller ? new CallSource(caller.name?.trim() || "Call app", null) : null);
  // Mac: the page a browser on the microphone shows is what the call is (a Meet tab, a dialer), in any of its windows.
  // A slow or refused read names nothing rather than holding the island back.
  // The page that named the call while this browser holds the mic: a later read that names nothing (too slow on a busy
  // Mac) keeps it. 2026-12-16: a Meet named at the offer was read again at Record, timed out, and became a HubSpot phone
  // call from the contact page left open 5 min before: wrong contact, and the meeting's voices never told apart.
  let namedPage: { appId: string; source: CallSource } | null = null;
  const macCallPage = async (appId: string | null | undefined): Promise<CallSource | null> => {
    const reader = os.crmScreenReader;
    if (platform !== "darwin" || !appId || !reader.callPages || !reader.isBrowser(appId)) return null;
    const pages = await Promise.race([reader.callPages(appId), new Promise<null>((done) => setTimeout(() => done(null), 2000).unref())]);
    const read = pages && pages.length > 0 ? CallSource.page(pages) : null;
    const source = read && read.name !== "HubSpot" ? read : null;
    if (source) namedPage = { appId, source };
    else if (namedPage?.appId === appId) {
      log(`call page: this read named nothing, still ${namedPage.source.name}`);
      return namedPage.source;
    }
    return source;
  };

  /* ---------- the island's brain ---------- */

  let reportedSize: { width: number; height: number } | null = null;
  let reportedKind: string | null = null;
  // Windows hears a call on the rep's phone through what the PC plays (Phone Link plays it there); the Mac sees its
  // call service on the mic instead.
  const callSound = platform === "win32" ? new CallSoundWatch({ loopback: os.systemAudio, now: () => Date.now(), log }) : null;
  const controller = new IslandController(
    {
      now: () => Date.now(),
      after: (ms, fn) => {
        const timer = setTimeout(fn, ms);
        return () => clearTimeout(timer);
      },
      emit: (channel, payload) => dashboardHolder.host?.emit(channel, payload),
      showMainWindow: () => dashboardHolder.host?.show(),
      onState: (state) => timed("sending the island its state", () => pushState(state)),
      onLevels: (levels) => {
        countTraffic("to island: levels");
        if (!island.isDestroyed()) island.webContents.send("island:levels", levels);
      },
      saveRecorderReady: (ready) => settings.set("recorderReady", ready),
      log: (line) => log(line),
      openExternal: (url) => void shell.openExternal(url),
      ...(callSound
        ? {
            // Its sound starts the recording; its audio session stopping is the hang-up (the 15 s silence otherwise).
            watchCallSound: (onSound: () => void) => {
              const session = new CallAudioSession({ ownApp: basename(process.execPath, ".exe"), log });
              session.onEnded(() => controller.callAudioEnded());
              session.onBack(() => controller.callAudioBack());
              os.audioSessions?.start((line) => {
                const active = parseSessionsLine(line);
                if (active) session.update(active);
                else log(`audio sessions: ${line.slice(0, 300)}`);
              });
              void callSound.start(() => {
                // The call is under way, whoever pressed Call: nothing may be pressed for the rep any more.
                os.phone.callStarted();
                session.heard();
                onSound();
              });
            },
            stopCallSound: () => {
              void callSound.stop();
              os.audioSessions?.stop();
            },
          }
        : {}),
      // A call was detected: name where it happens and send the CRM pages on screen, so the dashboard can name the contact.
      lookUpCallContact: (caller) => {
        if (platform === "win32") {
          void pageReader.read().then((pages) => {
            // A read that outlasts the click on Record still counts: the dashboard attaches it to the recording.
            if (!["call", "starting", "recording", "stopped"].includes(controller.state.mode.kind)) return;
            const source = sourceOf(caller, pages) ?? someApp(caller);
            dashboard.emit("call:source", source?.json ?? null);
            const urls = callPagesOf(pages, source?.kind === "meeting");
            if (urls.length > 0) dashboard.emit("call:pages", { urls });
          });
        } else if (platform === "darwin") {
          // The browser in front is read now; with a call app in front, the record last seen in a browser is the contact
          // (for a meeting, only one seen right before it).
          void os.crmScreenReader.front().then(async (app) => {
            const read = app && os.crmScreenReader.isBrowser(app) ? await os.crmScreenReader.read(app) : null;
            const callSource = CallSource.app(caller?.appId ?? undefined) ?? (await macCallPage(caller?.appId));
            const meeting = callSource?.kind === "meeting";
            const urls = read && read.length > 0 ? read : freshCrm(meeting);
            log(`call record${meeting ? " (meeting)" : ""}: ${read && read.length > 0 ? "in front" : urls.length > 0 ? "last in front" : "none"}: ${pagePaths(urls) || "no CRM page"}`);
            // A read that outlasts the click on Record still counts: the dashboard attaches it to the recording.
            if (!["call", "starting", "recording", "stopped"].includes(controller.state.mode.kind)) return;
            const pageSource = urls.length > 0 ? CallSource.page(urls) : null;
            const source = callSource ?? pageSource ?? someApp(caller);
            dashboard.emit("call:source", source?.json ?? null);
            if (urls.length > 0) dashboard.emit("call:pages", { urls });
          });
        }
      },
      // Recording without a detected call: name the app holding the mic, and still send the CRM pages on screen: a call made
      // in an app the island did not catch (a softphone, a web dialer) is still on that record, and its contact and deal
      // must not be lost (2026-11-16: Movertis' Ringover calls reached Vocify with neither).
      lookUpCallSource: (caller) => {
        if (platform === "win32") {
          const native = callSourceForExe(caller?.appId);
          if (native) dashboard.emit("call:source", native.json);
          void pageReader.read().then((pages) => {
            if (!["starting", "recording", "stopped"].includes(controller.state.mode.kind)) return;
            const page = native ? null : CallSource.page(pages.map((p) => p.url));
            if (!native && caller) dashboard.emit("call:source", (page ?? someApp(caller))?.json ?? null);
            const urls = callPagesOf(pages, (native ?? page)?.kind === "meeting");
            if (urls.length > 0) dashboard.emit("call:pages", { urls });
          });
        } else if (platform === "darwin") {
          // The CRM record in front, else the last one seen in a browser (for a meeting, only right before it): the
          // recording's contact and deal.
          void os.crmScreenReader.front().then(async (app) => {
            const read = app && os.crmScreenReader.isBrowser(app) ? await os.crmScreenReader.read(app) : null;
            const meeting = (CallSource.app(caller?.appId ?? undefined) ?? (caller ? await macCallPage(caller.appId) : null))?.kind === "meeting";
            const urls = read && read.length > 0 ? read : freshCrm(meeting);
            if (urls.length > 0 && ["starting", "recording", "stopped"].includes(controller.state.mode.kind)) {
              dashboard.emit("call:pages", { urls });
            }
          });
          // On Mac, use CallSource.app for the app name
          const appId = caller?.appId ?? undefined;
          const source = CallSource.app(appId);
          if (source) return dashboard.emit("call:source", source.json);
          if (!caller) return;
          // A browser on the microphone: its own tabs say what the call is (a Meet tab behind a CRM window counts).
          void macCallPage(caller.appId).then((page) => {
            if (page) return dashboard.emit("call:source", page.json);
            // If no known app, try to read the CRM pages in the browser
            return os.crmScreenReader.front().then((app) => {
              if (!app) return dashboard.emit("call:source", someApp(caller)?.json ?? null);
              return os.crmScreenReader.read(app as string).then((urls) => {
                const pageSource = urls && urls.length > 0 ? CallSource.page(urls as string[]) : null;
                dashboard.emit("call:source", (pageSource ?? someApp(caller))?.json ?? null);
              });
            });
          });
        }
      },
    },
    placement.geometry,
    {
      recorderReady: settings.get("recorderReady") === true, material: "opaque", reduceMotion: systemPreferences.getAnimationSettings().prefersReducedMotion,
      // VOCIFY_DRAW=smooth keeps every animation at full rate where the window is drawn in software, to compare.
      softwareDrawn: !app.isHardwareAccelerationEnabled() && process.env.VOCIFY_DRAW !== "smooth",
      language: ProposalWording.language(app.getLocale()),
      placement: settings.get("islandPlacement") === "side" ? "side" : "notch",
      pill: readSpot(settings.get("islandPill")),
      finishOnStop: settings.get("islandFinishOnStop") === true,
      // Windows reads who holds the mic every 2 s (windows/mic-use.ts): the hang-up waits one reading more than that.
      hangUpGrace: process.platform === "win32" ? 3 : 2,
    },
  );
  /** Where the island sits (the rep's choice, kept across launches): the island follows it at once. */
  const placementSetting = (): "notch" | "side" => (settings.get("islandPlacement") === "side" ? "side" : "notch");
  const setPlacement = (next: "notch" | "side") => {
    if (next === placementSetting() && controller.state.placement === next) return;
    settings.set("islandPlacement", next);
    log(`island: ${next === "side" ? "a pill the rep can move anywhere" : "under the notch"}`);
    controller.setPlacement(next);
  };

  /* ---------- the dashboard window ---------- */

  // The page records, then uploads the memo, then publishes the call's update, with gaps in between. It is given back only
  // when nothing is recording, no update is waiting, no unsent meeting is on disk, and it has been quiet for a while.
  const releaseGrace = options.releaseGraceMs ?? 30_000;
  let busyUntil = 0;
  let releaseTimer: ReturnType<typeof setTimeout> | null = null;
  const touch = () => {
    busyUntil = Date.now() + releaseGrace;
    if (releaseTimer) clearTimeout(releaseTimer);
    releaseTimer = setTimeout(() => dashboard.releaseIfIdle(), releaseGrace + 50);
  };
  // Once the app is quitting (a tray quit, an update restart) the dashboard window must close, not hide.
  let quitting = false;
  /** The app is restarting for an update: the updater ends it, not the quit watch. */
  let updateRestart = false;
  // The dashboard page does the recording and, after Stop, the upload: it must stay until the call is handed over.
  const recordingOrFinishing = () => ["recording", "stopped", "finishing"].includes(controller.state.mode.kind);
  // What an update restart must never cut: a recording, or a call note being written or saved. A call's card left open
  // waits for the rep, not for the app: its note and updates are on the call's page after the restart.
  const canRestartForUpdate = () =>
    !controller.isListening && !recordingOrFinishing() && !["writing", "applying"].includes(controller.state.postCall?.stage ?? "");
  // A call offer on show (or a call) needs the page that resolved it and that dials.
  const calling = () => controller.state.onScreen !== null || controller.state.dial !== null || ["dialConfirm", "dialing"].includes(controller.state.mode.kind);
  // On its own an update waits for a real pause: a rep who calls back to back must never lose the island, or a call's
  // card, to a restart (2026-11-16: every Stop restarted the app after two releases in one morning).
  const QUIET_BEFORE_UPDATE_MS = 10 * 60_000;
  let lastCallAt = 0;
  const inACall = () =>
    controller.isListening ||
    recordingOrFinishing() ||
    controller.state.dial !== null ||
    ["dialConfirm", "dialing"].includes(controller.state.mode.kind) ||
    controller.state.postCall !== null ||
    drafts.count() > 0;
  const quietForUpdate = () => {
    if (inACall()) lastCallAt = Date.now();
    return !inACall() && Date.now() - lastCallAt >= QUIET_BEFORE_UPDATE_MS;
  };
  // The meeting heads-up reads the rep's calendar in the dashboard page, so the page stays (hidden) while the dashboard
  // says it watches the calendar. It is remembered: after a restart the page starts again without the rep opening Vocify.
  let calendarWatch = settings.get("calendarWatch") === true;
  const canDestroy = () =>
    quitting ||
    Date.now() >= busyUntil && !calendarWatch && !controller.isListening && !recordingOrFinishing() && !calling() && controller.state.postCall === null && drafts.count() === 0;
  // Dev only: what the island is given and the page's raw audio are kept in traces/, to replay real calls offline.
  const traceOn = !app.isPackaged || process.env.VOCIFY_TRACE === "1";
  if (traceOn) {
    const audioTrace = createAudioTrace(options.userDataDir);
    ipcMain.on("vocify:trace-audio", (_event, side: unknown, pcm: unknown, at: unknown, recording: unknown) => audioTrace(side, pcm, at, recording));
  }
  const dashboard = new DashboardHost({
    url: options.dashboardUrl,
    preload: join(here, "dashboard-preload.cjs"),
    icon: appIconPath,
    isTrustedHost: trustedHostsFor(options.dashboardUrl),
    isSignInHost: signInHostsFor(options.dashboardUrl),
    reportedPlatform: options.reportedPlatform ?? (platform === "win32" ? "win32" : "darwin"),
    trustFiles: options.trustFiles === true,
    devTrace: traceOn,
    canDestroy,
    isQuitting: () => quitting,
    // Closing Vocify's window closes Vocify (the island too); a meeting still recording is asked about first.
    onUserClose: () => app.quit(),
    onRendererGone: () => pageCrashed(),
    log,
  });
  dashboardHolder.host = dashboard;

  /* ---------- the CRM contact on screen (the island's call offer) ---------- */

  const crmScreen = createCrmScreenWatcher({
    front: () => os.crmScreenReader.front(),
    isBrowser: (app) => os.crmScreenReader.isBrowser(app),
    read: async (app) => {
      const urls = await os.crmScreenReader.read(app);
      // The same record still there: seen again now.
      if (urls && lastCrm && urls.length === lastCrm.urls.length && urls.every((url, i) => url === lastCrm?.urls[i])) lastCrm.at = Date.now();
      return urls;
    },
    emit: (urls) => {
      if (urls.length > 0) log(`crm page in front: ${pagePaths(urls)}`);
      // A browser window in front that is no CRM page (a dialer such as Ringover opened over Pipedrive) does not forget the
      // record: a call within CRM_SEEN_FOR_MS is still with it. A CRM page in front (a list too) replaces it.
      if (urls.length > 0) lastCrm = { urls: [...urls], at: Date.now() };
      dashboard.emit("crm:screen", { urls });
      // A call is on offer and the rep moves to another contact before pressing Record: the offer names the new one.
      // Once recording, the contact is the one it started with (the dashboard keeps it), so nothing is sent.
      if (urls.length > 0 && controller.state.mode.kind === "call") dashboard.emit("call:pages", { urls });
    },
    refused: (app) => os.crmScreenReader.refused?.(app) ?? false,
    onBlocked: (app) => {
      controller.setCrmBlocked(app ? CrmPages.browser(app)?.name ?? "your browser" : null);
      // The dashboard's permission card follows (it shows the CRM tab step while it is refused).
      dashboard.emit("permissions:changed", {});
    },
    every: (ms, fn) => {
      const timer = setInterval(fn, ms);
      return () => clearInterval(timer);
    },
  });
  if (platform === "win32" || platform === "darwin") crmScreen.start();

  /* ---------- the island window ---------- */

  const frameFor = (width: number, height: number) => ({
    x: Math.round(placement.originX + placement.midX - width / 2),
    y: Math.round(placement.originY + offsetY),
    width,
    height,
  });

  /* As a pill (the setting), the window covers the work area of the pill's screen: the pill and its panel are drawn inside it
     and moved by the page, so the window never moves or resizes while the rep drags or opens it, except to follow a pill
     dragged onto another screen. It lets clicks through except over the pill and the open panel. */
  const sideNow = (state: IslandState = controller.state) => state.placement === "side";
  /** The pill's screen: the one it was left on while it is connected, else the island's screen. */
  let pillDisplayId: number | null = (() => {
    const saved = settings.get("islandPill") as { display?: unknown } | undefined;
    return typeof saved?.display === "number" ? saved.display : null;
  })();
  const pillDisplay = (): Electron.Display =>
    screen.getAllDisplays().find((display) => display.id === pillDisplayId) ?? chosenDisplay() ?? screen.getPrimaryDisplay();
  const sideFrame = () => ({ ...pillDisplay().workArea });
  let sideActive = false;
  /**
   * Windows only: where the pill, its open panel and any menu they open are, as the page reports them (window px), and
   * whether a press is under way. The window takes clicks only there (see reachFromCursor).
   */
  let sideHits: { boxes: { x: number; y: number; width: number; height: number }[]; hold: boolean } = { boxes: [], hold: false };
  let sideReaching = false;
  let sideReach: ReturnType<typeof setInterval> | null = null;
  /**
   * Windows: forwarded pointer moves do not reliably reach a click-through window, so the pill would never take a click
   * after the first one. The cursor is read instead, a few times a second, and the window takes clicks while it is over
   * the pill (or a press is under way, so a drag may leave the pill). The Mac keeps the forwarded moves.
   */
  const reachFromCursor = () => {
    if (island.isDestroyed()) return;
    const cursor = screen.getCursorScreenPoint();
    const at = island.getBounds();
    const x = cursor.x - at.x;
    const y = cursor.y - at.y;
    const reach = sideHits.hold || sideHits.boxes.some((box) => x >= box.x && x <= box.x + box.width && y >= box.y && y <= box.y + box.height);
    if (reach === sideReaching) return;
    sideReaching = reach;
    // No `forward` here: on Windows forwarding is a low-level mouse hook on this process's main thread, through which every
    // mouse move on the computer then passes; with the main thread slow (an 8 GB PC paging), the whole computer's pointer
    // stalls with it. The cursor read above is what decides here, so nothing needs the forwarded moves.
    countTraffic("pill: cursor in or out");
    island.setIgnoreMouseEvents(!reach);
    // Once the window is click-through the page gets no pointer leave: the cursor leaving is told to it from here.
    if (!reach) island.webContents.send("island:cursor-left");
    // A rep's island that takes no clicks (2026-12-02: a rep's Record took none for hours): where the cursor, the window
    // and each area the page drew (the pill, then the open card) were each time the window started or stopped taking them.
    // The first few of each detected call, so the call a rep says took no click is in the log.
    if (reachLogs < 40) {
      reachLogs += 1;
      log(`pill input: ${reach ? "takes clicks" : "click-through"} at cursor ${x},${y} in window ${at.width}x${at.height} at ${at.x},${at.y}; areas ${areasText()}${sideHits.hold ? ", held" : ""}`);
    }
  };
  let reachLogs = 0;
  let shownKind: IslandState["mode"]["kind"] | null = null;
  const areasText = () =>
    sideHits.boxes.map((box) => `${Math.round(box.x)},${Math.round(box.y)} ${Math.round(box.width)}x${Math.round(box.height)}`).join(" + ") || "none";
  const stopReaching = () => {
    if (sideReach) clearInterval(sideReach);
    sideReach = null;
    sideHits = { boxes: [], hold: false };
    sideReaching = false;
  };
  /** Into the side column, or back to the notch; true while at the side. */
  const followPlacement = (state: IslandState): boolean => {
    const side = sideNow(state);
    if (side && !sideActive) {
      sideActive = true;
      lastKey = "side";
      if (fitTimer) clearTimeout(fitTimer);
      if (platform === "win32" && clipped) {
        island.setShape([]);
        clipped = false;
      }
      place(sideFrame());
      // The Mac follows the forwarded moves; Windows reads the cursor (reachFromCursor) and so never installs the hook.
      if (platform === "win32") island.setIgnoreMouseEvents(true);
      else island.setIgnoreMouseEvents(true, { forward: true });
      if (platform === "win32") {
        sideReach = setInterval(() => timed("reading the cursor for the pill", reachFromCursor), 75);
        sideReach.unref();
      }
      log(`island: a pill on the ${controller.state.pill.edge} edge of screen ${pillDisplay().id}`);
    } else if (!side && sideActive) {
      sideActive = false;
      lastKey = "";
      stopReaching();
      island.setIgnoreMouseEvents(false);
      // Back under the notch the window is the notch's, not the work area it had at the side: a window that size would
      // take the clicks meant for the apps under it until the island is fitted (a fit uses what was last asked).
      const notch = targetSize(state);
      requested = { width: notch.width, height: notch.height };
      log("island: back under the notch");
    }
    return side;
  };

  const targetSize = (state: IslandState) => {
    const open = state.expanded && state.mode.kind !== "starting";
    // Sized by the page: the after-call card, and an offer or call carrying the brief. Only a size reported for this
    // same kind of island counts, so the card's height never leaks onto the next offer.
    // Also Qué decir under the notch: as tall as its card, never taller than the open recording used to be.
    const natural = state.mode.kind === "postCall" || offerBriefLines(state) > 0 || sizesItself(state);
    if (open && natural && reportedSize && reportedKind === state.mode.kind) return reportedSize;
    const size = islandSize(state.geometry, state.mode.kind, open, undefined, offerBriefLines(state), showsMeeting(state), showsConversation(state));
    return open ? { ...size, height: size.height + backgroundLine(state) } : size;
  };

  const initial = islandSize(placement.geometry, "idle", false);
  const island = new BrowserWindow({
    ...frameFor(initial.width, initial.height),
    frame: false,
    transparent: true,
    hasShadow: false,
    // macOS keeps ordinary windows under the menu bar; the island belongs up in it, around the camera, like the Mac app's.
    enableLargerThanScreen: true,
    resizable: false,
    movable: false,
    // Never takes focus from the call: a click acts on the first press without activating the app.
    focusable: false,
    skipTaskbar: true,
    show: false,
    alwaysOnTop: true,
    ...(platform === "darwin" ? { type: "panel" as const } : {}),
    webPreferences: { preload: join(here, "preload.cjs"), contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false },
  });
  // Above the menu bar and the taskbar, on every desktop, over full-screen windows.
  island.setAlwaysOnTop(true, "screen-saver");
  island.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  // The rep's choice: the island stays out of what a screen share or a screenshot shows (macOS and Windows).
  island.setContentProtection(settings.get("islandHiddenFromCapture") === true);

  type Frame = { x: number; y: number; width: number; height: number };
  /**
   * Windows never makes a window smaller than its minimum window size (39px tall at 100%), and since Electron 42 a
   * transparent window is no longer enlarged and trimmed behind the scenes to hide that. So a closed island (one bar,
   * 30px) gets a bigger window, whose transparent rest would still take the clicks meant for the app under it. On
   * Windows the window is therefore kept centred where the island belongs and clipped to the island the page draws
   * (at the top, centred). Elsewhere the window is simply the island.
   */
  let requested = { width: initial.width, height: initial.height };
  let windowsMinimum = { width: 0, height: 0 }; // learned the first time Windows enlarges the window
  let clipped = false;
  const centred = (frame: Frame, size: { width: number; height: number }): Frame => ({
    x: Math.round(frame.x - (size.width - frame.width) / 2),
    y: frame.y,
    width: size.width,
    height: size.height,
  });
  // Where the island was last put. Anything else that moves the window (the system, as a capture starts) is put back.
  let placed: Frame | null = null;
  let straighten: ReturnType<typeof setTimeout> | null = null;
  island.on("move", () => {
    if (platform === "win32" || !placed) return;
    if (straighten) clearTimeout(straighten);
    straighten = setTimeout(() => {
      if (island.isDestroyed() || !placed) return;
      const got = island.getBounds();
      if (Math.abs(got.x - placed.x) <= 1 && Math.abs(got.y - placed.y) <= 1) return;
      log(`island: the window was moved to ${got.x},${got.y} from ${placed.x},${placed.y}, putting it back`);
      island.setBounds(placed);
    }, 60);
  });
  const place = (frame: Frame) => {
    requested = { width: frame.width, height: frame.height };
    if (platform !== "win32") {
      placed = frame;
      return island.setBounds(frame);
    }
    let size = { width: Math.max(frame.width, windowsMinimum.width), height: Math.max(frame.height, windowsMinimum.height) };
    // Growing out of the clip: lift it first, or the new area would show (and take clicks) only after a frame.
    if (clipped && size.width === frame.width && size.height === frame.height) {
      island.setShape([]);
      clipped = false;
    }
    island.setBounds(centred(frame, size));
    let got = island.getBounds();
    if (got.width > size.width || got.height > size.height) {
      // Windows enlarged it: remember its minimum, so the next small island goes straight to a centred window.
      windowsMinimum = {
        width: got.width > frame.width ? Math.max(windowsMinimum.width, got.width) : windowsMinimum.width,
        height: got.height > frame.height ? Math.max(windowsMinimum.height, got.height) : windowsMinimum.height,
      };
      log(`island: Windows made the window ${got.width}x${got.height} for a ${frame.width}x${frame.height} island, clipping it to the island`);
      size = { width: Math.max(frame.width, windowsMinimum.width), height: Math.max(frame.height, windowsMinimum.height) };
      island.setBounds(centred(frame, size));
      got = island.getBounds();
    }
    if (got.width < frame.width || got.height < frame.height || (got.width === frame.width && got.height === frame.height)) {
      if (clipped) island.setShape([]);
      clipped = false;
      return;
    }
    const left = (got.width - frame.width) / 2;
    island.setShape([{ x: Math.floor(left), y: 0, width: Math.ceil(left + frame.width) - Math.floor(left), height: frame.height }]);
    clipped = true;
  };
  if (platform === "win32") place(frameFor(initial.width, initial.height));

  /**
   * The window first covers both the old and the new shape, the shape animates inside it, then the window fits the new
   * shape: the frame and the page never animate against each other (the Swift island's approach).
   */
  /**
   * Once the island has settled it must sit where it belongs: the window centred on the notch or screen middle, and the island
   * drawn in the middle of its window. When it does not, the log says which of the two is off (and the window is placed again),
   * because a island that drifts sideways cannot be told apart from the outside.
   */
  const checkCentred = async (target: { width: number; height: number }) => {
    if (island.isDestroyed() || sideActive) return;
    const want = frameFor(target.width, target.height);
    const got = island.getBounds();
    const page = await island.webContents
      .executeJavaScript(`(() => { const r = document.querySelector('.island')?.getBoundingClientRect(); return r ? { left: Math.round(r.left), right: Math.round(innerWidth - r.right), width: Math.round(r.width), window: innerWidth } : null; })()`)
      .catch(() => null);
    const windowOff = platform !== "win32" && Math.abs(got.x + got.width / 2 - (want.x + want.width / 2)) > 2;
    const pageOff = page !== null && Math.abs(page.left - page.right) > 2;
    if (!windowOff && !pageOff) return;
    log(`island: off-centre after settling: window ${got.x},${got.y} ${got.width}x${got.height} (wanted ${want.x},${want.y} ${want.width}x${want.height}), page island ${page ? `${page.width}px with ${page.left}px left and ${page.right}px right in a ${page.window}px window` : "not read"}; placing it again`);
    place(want);
  };
  let fitTimer: ReturnType<typeof setTimeout> | null = null;
  let lastKey = "";
  const fit = (target: { width: number; height: number }, force: boolean) => {
    // At the side the window is the column: it is placed again only when the screen changes.
    if (sideActive) {
      if (force && !island.isDestroyed()) {
        countTraffic("window: placed again");
        place(sideFrame());
      }
      return;
    }
    const key = `${target.width}x${target.height}`;
    if (!force && key === lastKey) return;
    lastKey = key;
    if (island.isDestroyed()) return;
    // From the island last asked for, not the window: on Windows a window enlarged past a small island would make
    // the cover step between two small islands drop the clip.
    const current = platform === "win32" ? requested : island.getBounds();
    const cover = { width: Math.max(current.width, target.width), height: Math.max(current.height, target.height) };
    place(frameFor(cover.width, cover.height));
    if (fitTimer) clearTimeout(fitTimer);
    fitTimer = setTimeout(() => {
      if (!island.isDestroyed()) place(frameFor(target.width, target.height));
      setTimeout(() => void checkCentred(target), 600);
    }, 420);
  };

  let updater: { check(): void; install(): boolean; state(): UpdateState } | null = null;
  const updateStatus = (): UpdateStatus => ({ version: app.getVersion(), ...(updater?.state() ?? { state: "unavailable" }) });
  const dashboardHost = (() => {
    try {
      return new URL(options.dashboardUrl).hostname || "demo";
    } catch {
      return "demo";
    }
  })();
  /**
   * Windows: the tray's menu is built when the rep opens it (a right click), never ahead. Kept current ahead of time, it
   * asked Windows for the microphone's permission and the screens every 5 s and on every state sent to the island; on a
   * rep's 2013 laptop that step held the main thread 0.2 to 1.9 s, 44 times in 6 hours (Movertis, 2026-11-27 and -30).
   * The Mac keeps a menu set ahead: there a click on the menu bar icon opens it.
   */
  const trayMenuOnOpen = platform === "win32";
  // The app keeps its installed name (data folder, macOS permissions, updates); the About panel says what it is now.
  app.setAboutPanelOptions({ applicationName: "Shark", applicationVersion: app.getVersion(), credits: "Shark, formerly Vocify" });
  const tray = createTray();
  /** What the menu shows, as last given to the tray: the menu is built again only when this changes. */
  let trayShown = "";
  // The microphone can be switched in the system's settings while the app runs: keep the tray's line current.
  const trayRefresh = tray && !trayMenuOnOpen ? setInterval(() => timed("refreshing the tray", () => refreshTray(controller.state)), 5000) : null;
  trayRefresh?.unref();
  if (platform === "darwin") {
    // Keeping the island over full-screen windows turns the app into one without a Dock icon; give it back.
    // The same icon as the Mac app: the mark inside a cream squircle (VocifyMark.squircle, rendered once).
    const dockIcon = nativeImage.createFromPath(join(here, "../assets/dock-icon.png"));
    // macOS puts the default icon back as the Dock entry reappears: set ours before and again just after.
    if (!dockIcon.isEmpty()) app.dock?.setIcon(dockIcon);
    void app.dock?.show().then(() => {
      setTimeout(() => {
        if (!dockIcon.isEmpty()) app.dock?.setIcon(dockIcon);
      }, 800);
    });
  }
  /** While a call is recorded, who the meeting app shows speaking goes to the dashboard (it names the other side's lines). */
  let readingSpeakers = false;
  function followSpeakers(state: IslandState): void {
    const recording = state.mode.kind === "recording" || state.mode.kind === "stopped";
    if (recording && !readingSpeakers && os.speakers) {
      readingSpeakers = true;
      const zoom = controller.recordingAppId === "us.zoom.xos";
      const ask = zoom && settings.get("askedAccessibility") !== true;
      if (ask) settings.set("askedAccessibility", true);
      os.speakers.start({ askAccessibility: ask }, (names) => dashboard.emit("meeting:speakers", { names }));
    } else if (!recording && readingSpeakers) {
      readingSpeakers = false;
      os.speakers?.stop();
    }
  }

  const trace = traceOn ? createTranscriptTrace(options.userDataDir) : null;

  /** The live call assistant's view the island was last sent: it keeps it, and is sent it again only when it changes. */
  let liveSent: IslandState["live"] | undefined;
  /**
   * The state for the island without its turns (those go as changes, `island:turns`), and with the live assistant's view
   * only when it changed (the island keeps the last one). Every transcript update is a state: sending the assistant's whole
   * view with each copied it into the island and redrew what shows it several times a second, unchanged.
   */
  const forIsland = (state: IslandState): Omit<IslandState, "turns" | "live"> & { live?: IslandState["live"] } => {
    const { turns: _turns, live, ...rest } = state;
    if (live === liveSent) return rest;
    liveSent = live;
    return { ...rest, live };
  };

  function pushState(state: IslandState): void {
    trace?.(state);
    // Each detected call gets its own lines of where the island took clicks (reachFromCursor).
    if (state.mode.kind === "call" && shownKind !== "call") reachLogs = 0;
    shownKind = state.mode.kind;
    // Every state the island shows during a call counts as activity for the quiet period before an update.
    quietForUpdate();
    followSpeakers(state);
    if (island.isDestroyed()) return;
    // The window first, so it is already big enough when the page starts drawing the bigger island.
    if (!followPlacement(state)) fit(targetSize(state), false);
    const change = controller.takeTurnsChange();
    if (change) island.webContents.send("island:turns", change);
    countTraffic("to island: state");
    island.webContents.send("island:state", forIsland(state));
    refreshTray(state);
    dashboard.releaseIfIdle();
  }

  /** The island's whole state: its turns are sent whole too, and it keeps them. */
  const sendIslandFull = () => {
    controller.takeTurnsChange();
    island.webContents.send("island:turns", { turnsFrom: 0, turns: controller.state.turns });
    // A page that loaded again holds nothing: the assistant's view goes too.
    liveSent = undefined;
    island.webContents.send("island:state", forIsland(controller.state));
  };

  await island.loadFile(join(here, "../../island/dist/index.html"));
  // Before the first state is sent: a pill saved at boot is drawn in its side column, not in the notch window.
  followPlacement(controller.state);
  sendIslandFull();
  /**
   * An island page that hangs or dies (the app having run for days, the PC woken from sleep) would sit there taking no
   * click, and only Task Manager could end it. It is logged, and the page is loaded again with the state it missed.
   */
  const reloadIsland = (why: string) => {
    if (island.isDestroyed()) return;
    log(`island: ${why}, reloading the page`);
    island.webContents.reloadIgnoringCache();
  };
  // A reloaded page has no state until it is given one, and nothing else would send it while the state stays as it is: the
  // page asks as soon as it listens (a state sent when the load finishes can arrive before that).
  ipcMain.on("island:ready", (event) => {
    if (island.isDestroyed() || event.sender !== island.webContents) return;
    followPlacement(controller.state);
    sendIslandFull();
  });
  // The island only goes when the app does. A rep's island window was closed while the app ran (2026-11-17, Windows): it
  // was gone for good, with every call to it failing, until the app was restarted. Whatever closes it is refused, and said.
  island.on("close", (event) => {
    if (quitting) return;
    event.preventDefault();
    log("island: something tried to close its window; it stays");
  });
  island.on("closed", () => log("island: its window closed"));
  island.webContents.on("render-process-gone", (_event, details) => {
    if (details.reason !== "clean-exit") pageCrashed();
    reloadIsland(`its page process is gone (${details.reason})`);
  });
  let hung: ReturnType<typeof setTimeout> | null = null;
  island.webContents.on("unresponsive", () => {
    log("island: its page stopped responding");
    // Given a few seconds to come back by itself; then it is ended, which reloads it through the event above.
    hung = setTimeout(() => {
      if (!island.isDestroyed()) island.webContents.forcefullyCrashRenderer();
    }, 5000);
  });
  island.webContents.on("responsive", () => {
    if (hung) clearTimeout(hung);
    hung = null;
    log("island: its page responds again");
  });
  island.webContents.on("did-fail-load", (_event, code, description, _url, isMainFrame) => {
    if (isMainFrame) log(`island: the page failed to load (${code} ${description})`);
  });
  // A page that is hung may raise no event at all: the preload answers a ping on the page's own thread, so a page that
  // stops answering is reloaded. (The first answer comes with the first load; a reload starts the count again.)
  // Time asleep is not silence: see page-heartbeat.ts.
  const islandHeartbeat = createPageHeartbeat({
    now: () => Date.now(),
    every: (ms, fn) => {
      const timer = setInterval(fn, ms);
      timer.unref();
      return () => clearInterval(timer);
    },
    ping: () => {
      if (!island.isDestroyed()) island.webContents.send("island:ping");
    },
    // A hung page cannot run a reload: its process is ended, and the event above loads the page again.
    end: () => {
      if (!island.isDestroyed()) island.webContents.forcefullyCrashRenderer();
    },
    log,
    name: "island",
  });
  island.webContents.on("did-finish-load", () => islandHeartbeat.answered());
  ipcMain.on("island:pong", (event) => {
    if (!island.isDestroyed() && event.sender === island.webContents) islandHeartbeat.answered();
  });
  islandHeartbeat.start();
  powerMonitor.on("resume", () => islandHeartbeat.resumed());
  // Before it is ever shown: a click on the island must never activate Vocify (that brings the dashboard forward).
  log(`island: ${os.island.prepare(island)}`);
  island.showInactive();
  // The meeting heads-up lives in the dashboard page: start it, hidden, for a rep whose calendar is connected, and for a
  // signed-in rep not yet asked (the grace below keeps it until it has answered).
  if (startsPageAtLaunch({ calendarWatch: settings.get("calendarWatch"), recorderReady: settings.get("recorderReady") })) {
    dashboard.ensureHidden();
    touch();
  }

  /* ---------- wiring ---------- */

  const shortcut = new ShortcutManager(
    platform === "win32" ? "win32" : "darwin",
    settings,
    {
      register: (accelerator, callback) => {
        try {
          return globalShortcut.register(accelerator, callback);
        } catch {
          return false;
        }
      },
      unregister: (accelerator) => globalShortcut.unregister(accelerator),
    },
    () => controller.shortcutPressed(),
  );
  /** The last `bytes` of a file, or "" when there is none. */
  const tailOf = async (file: string, bytes: number): Promise<string> => {
    try {
      const handle = await openFile(file, "r");
      try {
        const { size } = await handle.stat();
        const length = Math.min(size, bytes);
        const buffer = Buffer.alloc(length);
        await handle.read(buffer, 0, length, size - length);
        return buffer.toString("utf8");
      } finally {
        await handle.close();
      }
    } catch {
      return "";
    }
  };
  const LOG_SENT_BYTES = 400 * 1024;
  const bridge = createBridge({
    diagnosticsLog: async () => {
      const file = join(options.userDataDir, "logs", "vocify.log");
      const current = await tailOf(file, LOG_SENT_BYTES);
      // Just rotated: the end of the previous file too, so a freeze before the rotation is still there.
      const before = current.length < LOG_SENT_BYTES / 2 ? await tailOf(`${file}.1`, LOG_SENT_BYTES / 2) : "";
      return { platform: platform === "win32" ? "win32" : "darwin", version: app.getVersion(), log: (before + current).slice(-LOG_SENT_BYTES) };
    },
    platform,
    reportedPlatform: options.reportedPlatform,
    testPermissions: options.testPermissions === true,
    controller,
    loopback: os.systemAudio,
    drafts,
    shortcut,
    phone: os.phone,
    takeRunningLoopback: () => callSound?.handOver() ?? false,
    callOnPhone: { get: () => settings.get("callOnPhone") === true, set: (on) => settings.set("callOnPhone", on) },
    islandPlacement: { get: placementSetting, set: setPlacement },
    islandHiddenFromCapture: {
      get: () => settings.get("islandHiddenFromCapture") === true,
      set: (on) => {
        settings.set("islandHiddenFromCapture", on);
        island.setContentProtection(on);
        log(`island: ${on ? "left out of" : "shown in"} screen shares and screenshots`);
      },
    },
    islandFinishOnStop: {
      get: () => settings.get("islandFinishOnStop") === true,
      set: (on) => {
        settings.set("islandFinishOnStop", on);
        controller.setFinishOnStop(on);
        log(`island: Stop and hang-up ${on ? "finish at once" : "wait for the countdown"}`);
      },
    },
    emit: (channel, payload) => dashboard.emit(channel, payload),
    updates: { status: updateStatus, check: () => updater?.check(), install: () => updater?.install() ?? false },
    dashboardWindow: { compact: () => dashboard.compact, setCompact: (on, options) => dashboard.setCompact(on, options) },
    showMainWindow: () => dashboard.show(),
    microphoneAccess: () => systemPreferences.getMediaAccessStatus("microphone"),
    askMicrophone: platform === "darwin" ? () => systemPreferences.askForMediaAccess("microphone") : undefined,
    openExternal: (url) => void shell.openExternal(url),
    relaunch: () => {
      app.relaunch();
      app.quit();
    },
    fetch: async (url, init) => {
      const response = await net.fetch(url, init);
      return { status: response.status, text: () => response.text() };
    },
    log,
    onCalendarWatch: (on) => {
      // Also the first answer when it is "no": remembered, so the page is not started for nothing at every launch.
      if (on === calendarWatch && settings.get("calendarWatch") === on) return;
      calendarWatch = on;
      settings.set("calendarWatch", on);
      log(`calendar heads-up ${on ? "on: the dashboard page stays alive" : "off: the dashboard page is given back when idle"}`);
      if (!on) dashboard.releaseIfIdle();
    },
    crmTabs: platform === "darwin" ? () => os.permissions.status().crmTabs : undefined,
    askCrmTabs: platform === "darwin" ? () => os.permissions.request("crmTabs") : undefined,
    systemAudioAccess: platform === "darwin" ? () => os.permissions.status().systemAudio : undefined,
    askSystemAudio: platform === "darwin" ? () => os.permissions.request("systemAudio") : undefined,
  });
  // Only the dashboard window may talk to the shell, and only through the bridge.
  ipcMain.handle("vocify", (event, op: unknown, args: unknown) => {
    if (!dashboard.isFrom(event.sender)) return null;
    dashboard.markReady();
    touch();
    countTraffic(`dashboard asks: ${String(op)}`);
    return timed(() => `what the dashboard asked (${String(op)})`, () => bridge(String(op), typeof args === "object" && args !== null ? (args as Record<string, unknown>) : {}));
  });
  ipcMain.on("vocify:state", (event, state: unknown) => {
    if (!dashboard.isFrom(event.sender)) return;
    dashboard.markReady();
    if (typeof state === "object" && state !== null) for (const key of Object.keys(state)) countTraffic(`dashboard sets: ${key}`);
    // Voice levels alone say nothing about the page's work; anything else does.
    if (typeof state === "object" && state !== null && Object.keys(state).some((key) => key !== "levels")) touch();
    // A call on the phone ends on silence: the log keeps what each second measured, to tell why one did or did not end.
    const activity = typeof state === "object" && state !== null ? (state as { callActivity?: Record<string, unknown> }).callActivity : undefined;
    if (activity && controller.endsOnSilence) log(`call activity: them=${activity.them} (peak ${activity.themPeak ?? "?"}) you=${activity.you} (peak ${activity.youPeak ?? "?"})`);
    timed(() => `what the dashboard sent (${typeof state === "object" && state !== null ? Object.keys(state).join(", ") : "state"})`, () => void bridge("shell:state", { state }));
  });
  // A message can still arrive from the island while the app quits and its window is already gone.
  const fromIsland = (sender: Electron.WebContents) => !island.isDestroyed() && sender === island.webContents;
  ipcMain.on("island:act", (event, action: IslandAction) => {
    countTraffic(`island does: ${typeof action === "object" && action !== null && typeof action.name === "string" ? action.name : "?"}`);
    if (fromIsland(event.sender)) timed(() => `what the island did (${typeof action === "object" && action !== null ? String(action.name) : "?"})`, () => controller.act(action));
  });
  /**
   * Typing in the card needs the keyboard, which the island otherwise never takes. Windows: the window becomes able to take
   * it while the pointer is over a field ("over"), so the rep's own click in the field focuses it the way any click does
   * (Windows refuses a window that pulls itself to the front), and gives it back when the typing is done ("release").
   * A card appearing, or a click elsewhere in it, never takes it. macOS: the window can take it while the card is shown,
   * so the click in a field itself focuses it; during a call (a voice being named) it can take it while the pointer is
   * over a field and on the click, and gives it back when the typing is done.
   */
  let cardTakesKeys = false;
  ipcMain.handle("island:keyboard", (event, mode: string) => {
    if (!fromIsland(event.sender)) return false;
    const windows = platform === "win32";
    /**
     * Windows: Electron's setFocusable and blur end by handing the keyboard to the next visible window under the island (it
     * calls SetForegroundWindow on it, even when the island does not have the keyboard), not to the window the rep was in.
     * The island is topmost, so that was the taskbar (topmost too) and the rep's next keys went there. Out of the topmost
     * band for that moment, the window under the island is the top ordinary window: the one the rep is in.
     */
    const outOfTopmost = (change: () => void) => {
      if (!windows) return change();
      island.setAlwaysOnTop(false);
      change();
      island.setAlwaysOnTop(true, "screen-saver");
    };
    const setFocusable = (on: boolean) => outOfTopmost(() => island.setFocusable(on));
    const giveBack = () =>
      outOfTopmost(() => {
        island.setFocusable(false);
        if (island.isFocused()) island.blur();
      });
    if (mode === "available") {
      cardTakesKeys = true;
      if (!windows) setFocusable(true);
    } else if (mode === "over") {
      // Electron's setFocusable on Windows also drops focus: never call it when nothing changes (it would blur a field).
      if (!island.isFocusable()) setFocusable(true);
    } else if (mode === "now" && !windows) {
      // The island is a panel that never activates the app: focusing it gives its field the keys without taking the call's window away.
      if (!island.isFocusable()) setFocusable(true);
      if (!island.isFocused()) island.focus();
      island.webContents.focus();
    } else if (mode === "now") {
      // Windows: the click in the field was input to this app, so it may bring its window to the front; a window created
      // "never activate" is not activated by the click itself. Each way is tried until the island has the keyboard.
      if (windows && !island.isFocused()) {
        if (!island.isFocusable()) setFocusable(true);
        island.focus();
        if (!island.isFocused()) {
          island.show();
          island.focus();
        }
        island.webContents.focus();
        log(`keyboard for typing in the island: ${island.isFocused() ? "taken" : "not given by Windows"}`);
      }
    } else if (mode === "release") {
      if (!windows && cardTakesKeys) return true;
      giveBack();
    } else {
      cardTakesKeys = false;
      giveBack();
    }
    return true;
  });
  // The island never takes the keyboard, so Ctrl+C / Cmd+C cannot copy from it: its Copy buttons ask for the clipboard here.
  ipcMain.handle("island:copy", async (event, text: unknown) => {
    if (!fromIsland(event.sender) || typeof text !== "string" || text.length === 0 || text.length > 1_000_000) return false;
    await clipboard.writeText(text);
    return true;
  });
  ipcMain.on("island:interactive", (event, on: unknown) => {
    // Windows reads the cursor instead (see reachFromCursor): the page's pointer moves are not what decides there.
    if (platform === "win32" || !fromIsland(event.sender) || !sideActive || island.isDestroyed()) return;
    island.setIgnoreMouseEvents(on !== true, { forward: true });
  });
  ipcMain.on("island:side-hits", (event, raw: unknown) => {
    if (platform !== "win32" || !fromIsland(event.sender) || !sideActive || typeof raw !== "object" || raw === null) return;
    countTraffic("island reports: its areas");
    const { boxes, hold } = raw as { boxes?: unknown; hold?: unknown };
    const finite = (box: { x: number; y: number; width: number; height: number }) => [box.x, box.y, box.width, box.height].every(Number.isFinite);
    const before = sideHits.boxes.length;
    sideHits = {
      boxes: Array.isArray(boxes) ? boxes.slice(0, 8).filter(finite) : [],
      hold: hold === true,
    };
    if (sideHits.boxes.length !== before) log(`pill input: the page drew ${sideHits.boxes.length} pill area(s): ${areasText()}`);
  });
  // A pill dragged onto another screen takes the window with it: the page keeps drawing it under the pointer.
  ipcMain.on("island:pill-drag", (event, x: unknown, y: unknown) => {
    if (!fromIsland(event.sender) || !sideActive || island.isDestroyed() || typeof x !== "number" || typeof y !== "number") return;
    const under = screen.getDisplayNearestPoint({ x: Math.round(x), y: Math.round(y) });
    if (under.id === pillDisplay().id) return;
    pillDisplayId = under.id;
    place(sideFrame());
  });
  ipcMain.on("island:pill-drop", (event, raw: unknown) => {
    if (!fromIsland(event.sender)) return;
    const spot = readSpot(raw);
    settings.set("islandPill", { ...spot, display: pillDisplay().id });
    controller.setPill(spot);
  });
  ipcMain.on("island:resize", (event, size: { width: number; height: number }) => {
    if (!fromIsland(event.sender) || !size || !(size.width > 0) || !(size.height > 0)) return;
    countTraffic("island reports: its size");
    reportedSize = { width: Math.round(size.width), height: Math.round(size.height) };
    reportedKind = controller.state.mode.kind;
    fit(targetSize(controller.state), true);
  });

  shortcut.activate();

  // Call detection: the OS reports which app holds the microphone (none on a Mac until the native helper).
  let detection = Promise.resolve();
  // What the island was last told of the call: nothing, an app, or a browser whose page said what the call is.
  let told: "none" | "app" | "browser" = "none";
  // On Windows a browser holding the microphone is only a call once a page says so, and is then named by it
  // ("Google Meet call"), never "Google Chrome call" (see windows/browser-call.ts).
  // The hosts of the pages last logged as naming no call, so the log says why no island appeared, once per change.
  let unnamedPages: string | null = null;
  const browserCalls = createBrowserCallWatch({
    readSource: async () => {
      const pages = await pageReader.read();
      const source = CallSource.page(pages.map((page) => page.url));
      const hosts = hostnamesOf(pages).join(", ");
      if (!source && hosts !== unnamedPages) {
        unnamedPages = hosts;
        log(`a browser holds the microphone and no page names a call; pages on: ${hosts || "none read"}`);
      }
      return source;
    },
    announce: (caller) => {
      told = "browser";
      controller.callChanged(caller);
    },
    every: (ms, fn) => {
      const timer = setInterval(fn, ms);
      return () => clearInterval(timer);
    },
  });
  const report = (detected: DetectedCaller | null) => {
    // Which app holds the mic is what starts and ends a detected call (and a call on the rep's phone): the log shows it.
    const seenBy = detected?.source === "capture" ? " [capture sessions]" : detected?.source === "registry" ? " [Windows record]" : "";
    log(`call app on the mic: ${detected ? `${detected.name} (${detected.appId})${seenBy}` : "none"}`);
    // In order, and with the app's icon ready before the island hears of the call.
    detection = detection.then(async () => {
      if (platform === "win32" && detected?.browser) {
        // An app that was the call is over; the browser is only watched.
        if (told === "app") {
          controller.callChanged(null);
          told = "none";
        }
        browserCalls.held({ appId: detected.appId, icon: await iconFor(detected.path) });
        return;
      }
      browserCalls.released();
      unnamedPages = null;
      told = detected ? "app" : "none";
      // The call that page named is over once its browser lets go of the mic.
      if (namedPage && namedPage.appId !== detected?.appId) namedPage = null;
      // A browser on a Mac is named by the tab that is the call ("Google Meet"); with none, "Google Chrome call" would be a
      // guess, and the island says "Call in progress" instead.
      const page = detected?.browser ? await macCallPage(detected.appId) : null;
      if (detected?.browser) log(`browser on the mic, its tabs name ${page ? page.name : "no call"}`);
      controller.callChanged(detected ? { name: detected.browser ? (page?.name ?? null) : detected.name, appId: detected.appId, holding: detected.holding, icon: await iconFor(detected.path) } : null);
    });
  };
  os.callDetector?.start(report);
  app.on("will-quit", () => {
    os.callDetector?.stop();
    // The call's capture is released with the app, not left to the window's teardown.
    void callSound?.stop();
  });

  const reposition = () => {
    const next = measureNow();
    takePlacement(next);
    controller.setGeometry(next.geometry);
    fit(targetSize(controller.state), true);
    refreshTray(controller.state);
  };
  screen.on("display-metrics-changed", reposition);
  screen.on("display-added", reposition);
  screen.on("display-removed", reposition);
  // After sleep or a locked screen Windows may have moved or resized the window, or dropped its place above the taskbar: put
  // the island back where it belongs, now and once the displays are surely up.
  const reassert = (why: string) => {
    log(`power: ${why}, placing the island again`);
    const again = () => {
      if (island.isDestroyed()) return;
      island.setAlwaysOnTop(true, "screen-saver");
      reposition();
    };
    again();
    setTimeout(again, 2000).unref();
  };
  powerMonitor.on("resume", () => reassert("resumed from sleep"));
  powerMonitor.on("unlock-screen", () => reassert("screen unlocked"));
  // An island that has been up for days (or whose graphics process was restarted, or that woke from sleep) can end up drawing
  // nothing while its page still answers. Its page is loaded again (it asks for the state as it starts), only while it is at
  // rest so nothing the rep is doing is interrupted.
  const atRest = () => controller.state.mode.kind === "idle" && !controller.state.expanded;
  const redraw = (why: string) => {
    if (island.isDestroyed()) return;
    if (atRest()) return reloadIsland(why);
    setTimeout(() => atRest() && reloadIsland(`${why}, once at rest`), 60_000).unref();
  };
  powerMonitor.on("resume", () => setTimeout(() => redraw("woke from sleep"), 3000).unref());
  powerMonitor.on("unlock-screen", () => setTimeout(() => redraw("screen unlocked"), 3000).unref());
  app.on("child-process-gone", (_event, details) => {
    log(`${details.type} process is gone (${details.reason}, exit code ${details.exitCode})`);
    if (details.type !== "GPU") return;
    if (details.reason !== "clean-exit") {
      // Read at the next launch (main.ts): a graphics process that keeps dying is drawn in software from then on.
      settings.set("gpuCrashes", (Number(settings.get("gpuCrashes")) || 0) + 1);
    }
    redraw(`the graphics process is gone (${details.reason})`);
  });
  // Windows can lose the island without telling anyone: another always-on-top window takes its place in the stack, a
  // "show the desktop" hides or minimises it, a screen is unplugged with the window on it. Every 15 s it is shown again,
  // raised again, and put back when it is no longer on any screen.
  const keepOnScreen = setInterval(() => timed("keeping the island on top and on a screen", () => {
    if (island.isDestroyed()) return;
    if (island.isMinimized()) island.restore();
    if (!island.isVisible()) {
      log("island: the window was hidden, showing it again");
      island.showInactive();
    }
    island.setAlwaysOnTop(true, "screen-saver");
    island.moveTop();
    const bounds = island.getBounds();
    const onAScreen = screen.getAllDisplays().some((display) => {
      const area = display.bounds;
      return bounds.x < area.x + area.width && bounds.x + bounds.width > area.x && bounds.y < area.y + area.height && bounds.y + bounds.height > area.y;
    });
    if (!onAScreen) {
      log(`island: the window at ${bounds.x},${bounds.y} is on no screen, placing it again`);
      reposition();
    }
  }), 15_000);
  keepOnScreen.unref();
  island.on("minimize", () => island.restore());
  island.on("hide", () => {
    if (island.isDestroyed() || quitting) return;
    log("island: the system hid the window, showing it again");
    setTimeout(() => !island.isDestroyed() && !island.isVisible() && island.showInactive(), 500).unref();
  });
  const periodicRedraw = setInterval(() => redraw("up for hours"), 4 * 60 * 60 * 1000);
  periodicRedraw.unref();

  // What the app costs the computer, in the log a rep sends: a minute after launch, then every 10 minutes (resources.ts).
  // The helpers' memory needs a program launched to read it (tasklist), so it is read every ten minutes only and the last
  // reading is shown in between: the minute-by-minute line of a recording costs nothing (measuring must not load the PC).
  let helpersRead: { kbByPid: Map<number, number>; powershells: number | null } = { kbByPid: new Map(), powershells: null };
  const measureResources = async (withHelpers = true): Promise<ResourceSample> => {
    const pages = new Map<number, string>();
    for (const contents of webContents.getAllWebContents()) {
      const url = contents.getURL();
      const name = url.includes("/island/") ? "island" : url.includes("loopback-page") ? "call audio" : url.includes("/demo/") ? "controls" : url.startsWith("http") ? "dashboard" : "page";
      pages.set(contents.getOSProcessId(), name);
      // A page's frames from another site run in processes of their own (the dashboard's Stripe frames): named by site.
      for (const frame of contents.mainFrame.framesInSubtree) {
        if (pages.has(frame.osProcessId)) continue;
        const host = URL.canParse(frame.url) ? new URL(frame.url).hostname : "";
        if (host) pages.set(frame.osProcessId, `${name} frame ${host}`);
      }
    }
    // What the island's page is animating right now, by the animation's name and the element it runs on: an island that
    // uses the processor at rest is animating something, and this names it. One read per line; never waits on a busy page.
    const moving = await Promise.race([
      island.isDestroyed()
        ? Promise.resolve([] as [string, number][])
        : (island.webContents
            .executeJavaScript(
              `(() => { const n = new Map(); for (const a of document.getAnimations()) { if (a.playState !== "running") continue; const t = a.effect && a.effect.target; const what = (a.animationName || a.transitionProperty || "animation") + " on ." + (t && t.className && typeof t.className === "string" ? t.className.split(" ")[0] : t ? t.tagName.toLowerCase() : "?"); n.set(what, (n.get(what) || 0) + 1); } return [...n].sort((a, b) => b[1] - a[1]); })()`,
            )
            .catch(() => []) as Promise<[string, number][]>),
      new Promise<[string, number][]>((resolve) => setTimeout(() => resolve([]), 1000).unref()),
    ]);
    const own = app.getAppMetrics().map((m) => ({ name: processName(m.type, m.serviceName, pages.get(m.pid)), kb: m.memory.workingSetSize, cpu: m.cpu.percentCPUUsage, privateKb: m.memory.privateBytes }));
    const children = trackedChildren();
    let kbByPid = helpersRead.kbByPid;
    let powershells = helpersRead.powershells;
    let heaviest: HeavyProgram[] | undefined;
    if (platform === "win32") {
      if (withHelpers) {
        const output = await runQuiet("tasklist.exe", ["/FO", "CSV", "/NH"], 10_000).catch(() => "");
        if (output) {
          const listed = parseTasklist(output);
          kbByPid = listed.kbByPid;
          powershells = listed.countByName.get("powershell.exe") ?? 0;
          helpersRead = { kbByPid, powershells };
          // The same listing says what holds the computer's memory: written only while little of it is free.
          heaviest = heaviestPrograms(listed);
        }
      }
    } else if (children.length) {
      kbByPid = parsePs(await runQuiet("ps", ["-o", "pid=,rss=", "-p", children.map((c) => c.pid).join(",")], 10_000).catch(() => ""));
    }
    return {
      mode: controller.state.mode.kind,
      uptimeMs: process.uptime() * 1000,
      // Windows reports the memory programs can still get; macOS counts only pages nobody uses, which says little.
      freeBytes: platform === "win32" ? freemem() : null,
      totalBytes: totalmem(),
      computerBusy: loadSinceLastLine(),
      pageFile: pageFile(),
      own,
      children: children.map((c) => ({ name: c.name, kb: kbByPid.get(c.pid) ?? null })),
      powershells,
      launches: launchCounts(),
      ...(heaviest ? { heaviest } : {}),
      traffic: drainTraffic(),
      moving,
    };
  };
  // How loaded the computer is: since the last resources line, and over the last few seconds for a stall's line (a
  // stall on a computer with no memory left or every processor busy is the computer's, not the app's).
  const loadSinceLastLine = createLoadMeter(() => cpuTimes(cpus()));
  const loadLately = createLoadMeter(() => cpuTimes(cpus()));
  let busyLately: number | null = null;
  loadLately();
  setInterval(() => {
    busyLately = loadLately();
  }, 5000).unref();
  // Windows keeps what does not fit in memory in the page file: how full it is says whether the computer is living there.
  const pageFile = (): { usedBytes: number; totalBytes: number } | null => {
    if (platform !== "win32") return null;
    try {
      const memory = process.getSystemMemoryInfo() as { swapTotal?: number; swapFree?: number };
      if (!(typeof memory.swapTotal === "number" && memory.swapTotal > 0) || typeof memory.swapFree !== "number") return null;
      return { usedBytes: (memory.swapTotal - memory.swapFree) * 1024, totalBytes: memory.swapTotal * 1024 };
    } catch {
      return null;
    }
  };
  // When the computer last slept, woke, or was locked or unlocked: its timers come late around those, with no fault of
  // the app's.
  let powerEventAt = -Infinity;
  for (const event of ["suspend", "resume", "lock-screen", "unlock-screen"] as const) powerMonitor.on(event as "suspend", () => void (powerEventAt = performance.now()));
  // The main thread not running for half a second or more, in the log with what the island was doing (stall-watch.ts).
  createStallWatch({
    now: () => performance.now(),
    every: (ms, fn) => {
      const timer = setInterval(fn, ms);
      timer.unref();
      return () => clearInterval(timer);
    },
    log,
    mode: () => controller.state.mode.kind,
    usage: () => {
      const used = process.resourceUsage();
      return { cpuMs: (used.userCPUTime + used.systemCPUTime) / 1000, faults: used.majorPageFault, writes: used.fsWrite };
    },
    after: (ms, fn) => void setTimeout(fn, ms).unref(),
    // A computer going to sleep, waking or being locked, and the app closing, stop the timers too: those are not stalls.
    notAStall: () => (quitting ? "the app was closing" : performance.now() - powerEventAt < 90_000 ? "the computer was asleep, waking or locked" : null),
    context: () => `${platform === "win32" ? `free ${(freemem() / 1024 ** 3).toFixed(1)} GB, ` : ""}computer CPU ${busyLately === null ? "?" : `${busyLately}%`} just before`,
  }).start();
  const sampleResources = async (withHelpers = true) => log(resourceLine(await measureResources(withHelpers)));
  // The first reading only starts the count: the line a minute after start then says what starting cost.
  app.getAppMetrics();
  loadSinceLastLine();
  setTimeout(() => void sampleResources().catch((error) => log(`resources: not measured (${String(error)})`)), 60_000).unref();
  // And at minutes 2, 3 and 5: a rep who has the app open a few minutes at a time left one line per session, the one
  // above (2026-11-25). These read nothing but what the app already knows of itself.
  for (const minute of [2, 3, 5]) setTimeout(() => void sampleResources(false).catch(() => undefined), minute * 60_000).unref();
  // Every ten minutes, and every minute while recording: a call that grows the app's memory shows minute by minute
  // which process grows (a 40-minute meeting froze a rep's computer, 2026-11-17).
  let resourceMinutes = 0;
  setInterval(() => {
    resourceMinutes += 1;
    if (resourceMinutes % 10 !== 0 && !recordingOrFinishing()) return;
    void sampleResources(resourceMinutes % 10 === 0).catch((error) => log(`resources: not measured (${String(error)})`));
  }, 60_000).unref();

  // A quit the rep asked for always ends the app. On a rep's Windows PC a close took the island down and left the app
  // running without it (2026-11-17), so opening Vocify again only showed its window. If the app is still here a few
  // seconds after quitting began, the log names the windows left and the app exits. Not for an update: the updater
  // ends the app itself, and runs the installer as it does.
  let quitWatch: ReturnType<typeof setTimeout> | null = null;
  const watchQuit = () => {
    if (quitWatch || updateRestart) return;
    quitWatch = setTimeout(() => {
      const left = BrowserWindow.getAllWindows().filter((w) => !w.isDestroyed()).map((w) => w.getTitle() || w.webContents.getURL().split("?")[0] || "untitled");
      log(`quit: still running 5 s after quitting (windows left: ${left.join(", ") || "none"}); exiting`);
      app.exit(0);
    }, 5000);
    quitWatch.unref();
  };
  app.on("before-quit", (event) => {
    if (!controller.isListening) {
      quitting = true;
      watchQuit();
      return;
    }
    const choice = dialog.showMessageBoxSync({
      type: "warning",
      message: "A meeting is still recording",
      detail: `What was transcribed so far stays on this ${platform === "darwin" ? "Mac" : "computer"} and is sent for review next time you open Shark.`,
      buttons: ["Keep recording", "Quit"],
      defaultId: 0,
      cancelId: 0,
    });
    if (choice === 0) event.preventDefault();
    else {
      quitting = true;
      watchQuit();
    }
  });

  let controlsWindow: BrowserWindow | null = null;
  if (options.controls) {
    controlsWindow = new BrowserWindow({
      width: 360,
      height: 520,
      x: 40,
      y: 120,
      title: "Shark demo: call detection",
      backgroundColor: "#16171a",
      webPreferences: { preload: join(here, "controls-preload.cjs"), contextIsolation: true, nodeIntegration: false, sandbox: true },
    });
    await controlsWindow.loadFile(join(here, "../demo/controls.html"));
    controlsWindow.on("closed", () => app.quit());
    ipcMain.on("demo:cmd", (event, name: string) => {
      if (event.sender !== controlsWindow?.webContents) return;
      if (name === "quit") return app.quit();
      if (name === "mic:zoom") return controller.callChanged({ name: "Zoom", appId: "zoom.exe" });
      if (name === "mic:chrome") return controller.callChanged({ name: "Google Chrome", appId: "chrome.exe" });
      if (name === "mic:none") return controller.callChanged(null);
      if (name === "signedout:toggle") return controller.applyShellState({ recorderReady: !controller.state.recorderReady });
      if (name === "dashboard:show") return dashboard.show();
    });
  }

  log(`app ${app.getVersion()}, dashboard ${options.dashboardUrl}`);
  log(computerLine({ platform, release: osRelease(), version: osVersion(), cpuModel: cpus()[0]?.model ?? "", processors: cpus().length, totalBytes: totalmem(), onBattery: (() => { try { return powerMonitor.isOnBatteryPower(); } catch { return null; } })() }));
  log(`dashboard told the platform is ${options.reportedPlatform ?? platform}`);
  log(`screens: ${screen.getAllDisplays().map((d) => `${d.bounds.width}x${d.bounds.height} at ${d.bounds.x},${d.bounds.y} scale ${d.scaleFactor}${d.id === screen.getPrimaryDisplay().id ? " (main)" : ""}`).join("; ")}`);
  log(`started: island ${Math.round(initial.width)}x${initial.height}, notch ${Math.round(placement.geometry.notchWidth)}px, bar ${placement.geometry.barHeight}px`);
  let updateNotice: Notification | null = null;
  return {
    controller,
    dashboard,
    island,
    islandBounds: () => island.getBounds(),
    detectCall: (caller) => controller.callChanged(caller),
    /** What the app costs now (the same numbers the log's resource line shows), for the idle measurement. */
    measureResources,
    shellState: (state) => void bridge("shell:state", { state }),
    choosePlacement: (next: "notch" | "side") => setPlacement(next),
    iconFor,
    permissions: () => bridge("permissions:status", {}),
    canRestartForUpdate,
    // On its own the app never restarts under the rep's eyes: an open window waits until it is closed (or Restart now).
    canInstallUpdate: () => !dashboard.visible && canRestartForUpdate() && quietForUpdate(),
    startsOutOfSight,
    markUpdateRestart: () => {
      settings.set("restartedForUpdate", true);
      settings.set("windowInViewAtUpdate", dashboard.visible);
      // The update closes the windows before the app quits: the island must let it.
      quitting = true;
      updateRestart = true;
    },
    attachUpdater: (attached) => {
      updater = attached;
      dashboard.emit("updates:changed", updateStatus());
    },
    updateStateChanged: () => {
      dashboard.emit("updates:changed", updateStatus());
      refreshTray(controller.state);
    },
    notifyUpdate: (version, restart) => {
      if (!Notification.isSupported()) return;
      const es = controller.state.language === "es";
      // Kept in a variable: a notice that is garbage-collected before it is clicked is never clicked.
      updateNotice = new Notification({
        title: es ? "Nueva versión de Shark lista" : "New Shark version ready",
        body: es ? `Reinicia para actualizar a ${version}.` : `Restart to update to ${version}.`,
      });
      updateNotice.on("click", restart);
      updateNotice.show();
    },
    log,
    quit: () => app.quit(),
  };

  /* ---------- tray ---------- */

  function createTray(): Tray | null {
    // The Mac menu bar takes a black "template" of the mark (the mic and its waves) that macOS tints for light and dark
    // bars; the Windows notification area takes the full-colour logo. Each file has an @2x twin for sharp high-DPI.
    const image = nativeImage.createFromPath(join(here, "../assets", platform === "darwin" ? "trayTemplate.png" : "tray.png"));
    if (image.isEmpty()) return null;
    const tray = new Tray(image);
    tray.setToolTip("Shark");
    tray.on("click", () => dashboard.show());
    // With no menu given to it, the tray says it was right-clicked: the menu is built now, from the state as it is.
    if (trayMenuOnOpen) tray.on("right-click", () => openTrayMenu(tray));
    return tray;
  }

  function openTrayMenu(tray: Tray): void {
    const began = performance.now();
    const menu = timed("building the tray menu", () => Menu.buildFromTemplate(trayTemplate(controller.state)));
    countTraffic("tray: menu built");
    log(`tray: menu opened, built in ${Math.round(performance.now() - began)} ms`);
    tray.popUpContextMenu(menu);
  }

  /** "Island": under the notch, or a pill the rep drags anywhere. */
  function placementChoices(): Electron.MenuItemConstructorOptions[] {
    const current = placementSetting();
    return [
      {
        label: "Island",
        submenu: [
          { label: "At the top (notch)", type: "radio" as const, checked: current === "notch", click: () => setPlacement("notch") },
          { label: "Pill (drag it anywhere)", type: "radio" as const, checked: current === "side", click: () => setPlacement("side") },
        ],
      },
      { type: "separator" as const },
    ];
  }

  /** "Show island on": one entry per connected screen, the main one first. Absent with a single screen. */
  function screenChoices(): Electron.MenuItemConstructorOptions[] {
    const displays = screen.getAllDisplays();
    if (displays.length < 2) return [];
    const main = screen.getPrimaryDisplay();
    const shownOn = chosenDisplay() ?? main;
    const ordered = [main, ...displays.filter((display) => display.id !== main.id)];
    return [
      {
        label: "Show island on",
        submenu: ordered.map((display, index) => ({
          label: `${display.id === main.id ? "Main screen" : `Screen ${index + 1}`}${display.label ? ` · ${display.label}` : ""} (${display.bounds.width}×${display.bounds.height})`,
          type: "radio" as const,
          checked: display.id === shownOn.id,
          click: () => {
            // The main screen is stored as "nothing chosen", so the island follows it if the rep changes which screen is main.
            settings.set("islandDisplayId", display.id === main.id ? null : display.id);
            log(`island: moved to ${display.id === main.id ? "the main screen" : `screen ${display.id}`}`);
            reposition();
          },
        })),
      },
      { type: "separator" as const },
    ];
  }

  /** Called on every island change (several a second while recording) and every 5 s (the microphone line): the native
   * menu is only rebuilt when something it shows changed. */
  function refreshTray(state: IslandState): void {
    // Windows builds it when it is opened (openTrayMenu).
    if (!tray || trayMenuOnOpen) return;
    const entries = trayTemplate(state);
    const shown = JSON.stringify(entries, (_key, value) => (typeof value === "function" ? undefined : value));
    if (shown === trayShown) return;
    trayShown = shown;
    countTraffic("tray: menu built");
    tray.setContextMenu(Menu.buildFromTemplate(entries));
  }

  function trayTemplate(state: IslandState): Electron.MenuItemConstructorOptions[] {
    const update = updater?.state();
    const items = trayItems(
      state,
      `Shark ${app.getVersion()} · ${dashboardHost}`,
      microphoneLabel(systemPreferences.getMediaAccessStatus("microphone")),
      update?.state === "ready" ? update.next : null,
    );
    const mics = micChoices(state.mic);
    const entries: Electron.MenuItemConstructorOptions[] = items.map((item) => {
      if (item.id === "separator") return { type: "separator" as const };
      // Once the dashboard has named the mics, the microphone line is where one is picked (the island's card lists the same).
      if (item.id === "microphone" && mics.length > 0) {
        return {
          label: "Microphone",
          submenu: mics.map((choice) =>
            "separator" in choice
              ? { type: "separator" as const }
              : { label: choice.label, type: "radio" as const, checked: choice.checked, enabled: choice.enabled, click: () => controller.act({ name: "pickMic", mic: choice.mic }) },
          ),
        };
      }
      const click = () => {
        if (item.id === "open") dashboard.show();
        else if (item.id === "record") controller.shortcutPressed();
        else if (item.id === "stop") controller.act({ name: "stop" });
        else if (item.id === "update") updater?.check();
        else if (item.id === "install") updater?.install();
        else if (item.id === "permissions") void shell.openExternal(microphoneSettingsUrl(platform));
        else app.quit();
      };
      return { label: item.label, enabled: item.enabled, click };
    });
    // Before "Check for updates" and "Quit", which end the menu.
    entries.splice(Math.max(0, entries.length - 2), 0, ...placementChoices(), ...screenChoices());
    return entries;
  }
}

