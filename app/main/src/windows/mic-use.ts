/**
 * Which app is using the microphone right now, on Windows, without a driver or a helper process.
 *
 * Windows records every app's microphone use under
 *   HKCU\SOFTWARE\Microsoft\Windows\CurrentVersion\CapabilityAccessManager\ConsentStore\microphone
 * (the data behind the microphone indicator in the tray). Each app has `LastUsedTimeStart` and `LastUsedTimeStop`
 * (Windows FILETIME): while an app is capturing, the start is newer than the stop (the stop is 0 or older).
 * Desktop apps are under `NonPackaged\<path with \ written as #>`, Store apps under their package family name.
 * This is the Windows counterpart of the CoreAudio per-process "is running input" flag the Mac island reads.
 */

export const MIC_CONSENT_KEY = "HKCU\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\CapabilityAccessManager\\ConsentStore\\microphone";

/**
 * One app that has used the microphone, and when (ms since the epoch; 0 when never). `source` says where it was seen:
 * the privacy record (registry, the default) or a capture audio session (capture-sessions.ts).
 */
export type MicUse = { id: string; path: string | null; exe: string; started: number; stopped: number; active: boolean; source?: MicSource };
export type MicSource = "registry" | "capture";

const FILETIME_EPOCH_MS = 11644473600000n;

/** A FILETIME (100 ns ticks since 1601) as ms since 1970. */
export function filetimeToMs(ticks: bigint): number {
  if (ticks === 0n) return 0;
  return Number(ticks / 10000n - FILETIME_EPOCH_MS);
}

/** A FILETIME text from the registry (hex, as `reg query` prints it, or decimal) as ticks; 0 when absent or not one. */
export function parseTicks(raw: string | undefined): bigint {
  if (!raw) return 0n;
  try {
    return BigInt(raw.trim());
  } catch {
    return 0n;
  }
}

/**
 * One app's use of the microphone, from its key below the microphone key: `NonPackaged\<path with # for \>` for a desktop
 * app, a package name for a Store app. Null for the bare "NonPackaged" key and for nested keys, which are containers.
 */
export function useOf(rest: string, startedTicks: bigint, stoppedTicks: bigint): MicUse | null {
  const nonPackaged = /^NonPackaged\\(.+)$/i.exec(rest);
  const id = nonPackaged ? nonPackaged[1] : rest;
  if (id.length === 0 || id.includes("\\") || rest.toLowerCase() === "nonpackaged") return null;
  const path = nonPackaged ? id.replace(/#/g, "\\") : null;
  const started = filetimeToMs(startedTicks);
  const stopped = filetimeToMs(stoppedTicks);
  const exe = (path ? path.slice(path.lastIndexOf("\\") + 1) : id).toLowerCase();
  return { id: path ?? id, path, exe, started, stopped, active: started > 0 && started > stopped };
}

/** The output of `reg query <MIC_CONSENT_KEY> /s` as the apps that have used the microphone. */
export function parseMicConsent(output: string): MicUse[] {
  const uses: MicUse[] = [];
  let key: string | null = null;
  let values: Record<string, string> = {};

  const flush = () => {
    if (key === null) return;
    const marker = "\\microphone\\";
    const at = key.toLowerCase().indexOf(marker);
    if (at >= 0) {
      const use = useOf(key.slice(at + marker.length), parseTicks(values.LastUsedTimeStart), parseTicks(values.LastUsedTimeStop));
      if (use) uses.push(use);
    }
    key = null;
    values = {};
  };

  for (const line of output.split(/\r?\n/)) {
    if (/^HKEY_/i.test(line.trim())) {
      flush();
      key = line.trim();
      continue;
    }
    const value = /^\s+(\S+)\s+REG_\w+\s+(.*)$/.exec(line);
    if (value && key !== null) values[value[1]] = value[2];
  }
  flush();
  return uses;
}

export type CallApp = { name: string; browser: boolean };

/** Apps people take calls in, by executable (desktop) or package family prefix (Store). Browsers count for Meet and web dialers. */
const CALL_APPS: Record<string, CallApp> = {
  "zoom.exe": { name: "Zoom", browser: false },
  "teams.exe": { name: "Microsoft Teams", browser: false },
  "ms-teams.exe": { name: "Microsoft Teams", browser: false },
  "msteams_8wekyb3d8bbwe": { name: "Microsoft Teams", browser: false },
  "slack.exe": { name: "Slack", browser: false },
  "whatsapp.exe": { name: "WhatsApp", browser: false },
  "5319275a.whatsappdesktop_cv1g1gvanyjgm": { name: "WhatsApp", browser: false },
  "telegram.exe": { name: "Telegram", browser: false },
  "discord.exe": { name: "Discord", browser: false },
  "webex.exe": { name: "Webex", browser: false },
  // Calls on the rep's own phone (Android or iPhone), placed and heard on the PC.
  "phoneexperiencehost.exe": { name: "Phone Link", browser: false },
  "microsoft.yourphone_8wekyb3d8bbwe": { name: "Phone Link", browser: false },
  "ciscocollabhost.exe": { name: "Webex", browser: false },
  "chrome.exe": { name: "Google Chrome", browser: true },
  "msedge.exe": { name: "Microsoft Edge", browser: true },
  "firefox.exe": { name: "Firefox", browser: true },
  "brave.exe": { name: "Brave", browser: true },
  "opera.exe": { name: "Opera", browser: true },
  "vivaldi.exe": { name: "Vivaldi", browser: true },
  "arc.exe": { name: "Arc", browser: true },
};

export function callAppFor(exeOrId: string): CallApp | null {
  const key = exeOrId.toLowerCase();
  if (CALL_APPS[key]) return CALL_APPS[key];
  // Store apps carry a version or publisher suffix that varies; match their stable prefix.
  const prefix = Object.keys(CALL_APPS).find((known) => !known.endsWith(".exe") && key.startsWith(known.split("_")[0] + "_"));
  return prefix ? CALL_APPS[prefix] : null;
}

/**
 * Apps that keep the microphone open without being a call: noise filters and virtual mics, dictation, recorders, other
 * note-takers. Matched by name, so a new version or install path is still known. Anything else holding the mic is a call.
 */
export const NOT_A_CALL = /vocify|krisp|nvidia broadcast|rtx voice|voicemeeter|voicemod|sonar|wave ?link|\bobs|streamlabs|loopback|audio ?hijack|granola|otter|fathom|fireflies|tldv|wispr|superwhisper|dragon|dictat|speech|cortana|voiceaccess|search(app|host)|audiodg|soundrecorder|voice ?recorder/i;

/** A mic user Vocify does not know by name: a call, unless it is part of Windows or keeps the mic open for another reason. */
export function genericCallApp(use: Pick<MicUse, "exe" | "path">): CallApp | null {
  const where = (use.path ?? "").replace(/\//g, "\\").toLowerCase();
  if (where.includes("\\windows\\")) return null;
  let base = (use.exe.split(/[\\/]/).pop() ?? use.exe).replace(/\.exe$/i, "").replace(/_[a-z0-9]{13}$/i, "");
  // A Store app is named by its package, which starts with its publisher's code ("51849KM94.Ringover"): its name is the
  // last part ("Ringover").
  if (!use.path && !/\.exe$/i.test(use.exe)) base = base.slice(base.lastIndexOf(".") + 1);
  if (!base || NOT_A_CALL.test(base) || NOT_A_CALL.test(where)) return null;
  const name = base.replace(/[._-]+/g, " ").trim();
  return { name: name.charAt(0).toUpperCase() + name.slice(1), browser: false };
}

export type DetectedCaller = { name: string; appId: string; path: string | null; browser: boolean; source: MicSource };

const normalizePath = (value: string) => value.replace(/\//g, "\\").toLowerCase();

/**
 * The call app to offer, or null. Any app that takes the microphone counts (a softphone Vocify has never heard of is a
 * call too), except Windows itself and apps that keep the mic open for something else (NOT_A_CALL). The
 * app must have held it for `settleMs` so a blip is skipped, Vocify's own capture is ignored, and a named app wins
 * over a browser, as on the Mac.
 */
export function pickCaller(uses: MicUse[], options: { now: number; settleMs: number; ownExePath?: string | null }): DetectedCaller | null {
  const own = options.ownExePath ? normalizePath(options.ownExePath) : null;
  const candidates: DetectedCaller[] = [];
  for (const use of uses) {
    if (!use.active || options.now - use.started < options.settleMs) continue;
    if (own && use.path && normalizePath(use.path) === own) continue;
    const app = callAppFor(use.exe) ?? genericCallApp(use);
    if (!app) continue;
    candidates.push({ name: app.name, appId: use.exe, path: use.path, browser: app.browser, source: use.source ?? "registry" });
  }
  candidates.sort((a, b) => Number(a.browser) - Number(b.browser));
  const caller = candidates[0] ?? null;
  // A Store app's record has no path, so no icon: its running executable, seen by the capture sessions, gives it one.
  if (caller && !caller.path) caller.path = storeAppPath(caller.appId, uses);
  return caller;
}

/**
 * The executable of a Store app from its package family name ("51849KM94.Ringover_m8zfe450pjjp8"), when another use
 * has its path: a Store app is installed in a folder "<name>_<version>_<architecture>_<resource>_<publisher id>".
 */
export function storeAppPath(familyName: string, uses: MicUse[]): string | null {
  const family = /^(.+)_([a-z0-9]{13})$/i.exec(familyName.toLowerCase());
  if (!family) return null;
  const [, name, publisher] = family;
  const installed = (path: string) => path.toLowerCase().split(/[\\/]/).some((part) => part.startsWith(`${name}_`) && part.endsWith(`_${publisher}`));
  return uses.find((use) => use.path && installed(use.path))?.path ?? null;
}

export type MicWatcherDeps = {
  /** Runs `reg query <MIC_CONSENT_KEY> /s` and returns its output. */
  read(): Promise<string>;
  now(): number;
  /** Repeats `fn` every `ms`; returns a function that stops it. */
  every(ms: number, fn: () => void): () => void;
  ownExePath: string | null;
  onCaller(caller: DetectedCaller | null): void;
  onError?(error: unknown): void;
  /** Every app holding the mic (path or package), call app or not, when that set changes: for the log, to see what a
   * call no detection knows (a Phone Link call) holds. */
  onActive?(apps: string[]): void;
  /** The microphone uses the capture audio sessions show now (apps holding the mic whatever the record says). Read at
   * every look, so a call is seen even when the record has stopped being written. */
  captures?(): MicUse[];
  /** The record as the capture reader reads it in process, when that is fresh; null (or no such source) sends the look to
   * `read`, the registry query: the same record, but a program launched per look. */
  record?(): MicUse[] | null;
};

const POLL_MS = 2000;
const SETTLE_MS = 300;

/** Polls the microphone-use record and reports the caller only when it changes. */
export class MicWatcher {
  private readonly deps: MicWatcherDeps;
  private stop: (() => void) | null = null;
  private busy = false;
  private reported: string | null | undefined = undefined;
  private lastActive: string | null = null;

  constructor(deps: MicWatcherDeps) {
    this.deps = deps;
  }

  start(): void {
    if (this.stop) return;
    void this.tick();
    this.stop = this.deps.every(POLL_MS, () => void this.tick());
  }

  /** A look now, not at the next poll: the reader saw the record change. */
  refresh(): void {
    void this.tick();
  }

  halt(): void {
    this.stop?.();
    this.stop = null;
  }

  private async tick(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    try {
      const record = this.deps.record?.() ?? parseMicConsent(await this.deps.read());
      const active = record.filter((u) => u.active).map((u) => u.id).sort();
      if (active.join("\n") !== this.lastActive) {
        this.lastActive = active.join("\n");
        this.deps.onActive?.(active);
      }
      const uses = [...record, ...(this.deps.captures?.() ?? [])];
      const now = this.deps.now();
      const caller = pickCaller(uses, { now, settleMs: SETTLE_MS, ownExePath: this.deps.ownExePath });
      const id = caller ? `${caller.appId}` : null;
      if (id !== this.reported) {
        this.reported = id;
        this.deps.onCaller(caller);
      }
    } catch (error) {
      this.deps.onError?.(error);
    } finally {
      this.busy = false;
    }
  }
}
