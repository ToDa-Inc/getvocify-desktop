import assert from "node:assert/strict";
import { test } from "node:test";
import { crmUrlsOf, createPageReader, encodePowerShell, hostnamesOf, normalizeAddress, parsePageOutput, READ_PAGES_SCRIPT } from "../src/windows/browser-pages.ts";
import { dialedDigits, parsePhoneLinkCall, phoneLinkCallScript } from "../src/windows/phone-link-call.ts";
import { callAppFor, filetimeToMs, genericCallApp, MicWatcher, parseMicConsent, pickCaller, type DetectedCaller, type MicUse } from "../src/windows/mic-use.ts";
import { CaptureSessions, parseCaptureLine, parseConsentLine } from "../src/windows/capture-sessions.ts";

/* ---------- microphone use ---------- */

/** FILETIME for a ms-since-epoch time, as `reg query` prints it. */
const filetime = (ms: number) => `0x${((BigInt(ms) + 11644473600000n) * 10000n).toString(16)}`;

const KEY = "HKEY_CURRENT_USER\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\CapabilityAccessManager\\ConsentStore\\microphone";
const app = (path: string, started: number, stopped: number) =>
  `${KEY}\\NonPackaged\\${path.replace(/\\/g, "#")}\n    Value    REG_SZ    Allow\n    LastUsedTimeStart    REG_QWORD    ${started === 0 ? "0x0" : filetime(started)}\n    LastUsedTimeStop    REG_QWORD    ${stopped === 0 ? "0x0" : filetime(stopped)}\n`;
const store = (family: string, started: number, stopped: number) =>
  `${KEY}\\${family}\n    Value    REG_SZ    Allow\n    LastUsedTimeStart    REG_QWORD    ${filetime(started)}\n    LastUsedTimeStop    REG_QWORD    ${stopped === 0 ? "0x0" : filetime(stopped)}\n`;

const NOW = 1_800_000_000_000;

test("a Windows FILETIME becomes ms since 1970", () => {
  assert.equal(filetimeToMs(132539328000000000n), 1609459200000, "2021-01-01T00:00:00Z");
  assert.equal(filetimeToMs(0n), 0);
});

test("the microphone record is read into apps, desktop and Store, and containers are not apps", () => {
  const output = [
    `${KEY}\nValue    REG_SZ    Allow\n`,
    `${KEY}\\NonPackaged\n`,
    app("C:\\Program Files\\Zoom\\bin\\Zoom.exe", NOW - 60_000, 0),
    app("C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe", NOW - 600_000, NOW - 500_000),
    store("MSTeams_8wekyb3d8bbwe", NOW - 5_000, 0),
  ].join("\n");
  const uses = parseMicConsent(output);
  assert.deepEqual(uses.map((u) => u.exe), ["zoom.exe", "chrome.exe", "msteams_8wekyb3d8bbwe"]);
  assert.equal(uses[0].path, "C:\\Program Files\\Zoom\\bin\\Zoom.exe");
  assert.deepEqual(uses.map((u) => u.active), [true, false, true]);
  assert.equal(uses[0].started, NOW - 60_000);
  assert.equal(uses[2].path, null);
});

test("an app is active only while its start is newer than its stop", () => {
  const [a, b, c] = parseMicConsent([app("C:\\x\\a.exe", 5000, 0), app("C:\\x\\b.exe", 9000, 5000), app("C:\\x\\c.exe", 4000, 8000)].join("\n"));
  assert.deepEqual([a.active, b.active, c.active], [true, true, false]);
  assert.equal(parseMicConsent(app("C:\\x\\never.exe", 0, 0))[0].active, false, "never used");
});

test("damaged or empty output gives no apps and never throws", () => {
  assert.deepEqual(parseMicConsent(""), []);
  assert.deepEqual(parseMicConsent("ERROR: The system was unable to find the specified registry key or value."), []);
  const odd = `${KEY}\\NonPackaged\\C:#x#y.exe\n    LastUsedTimeStart    REG_QWORD    not-a-number\n`;
  assert.equal(parseMicConsent(odd)[0].active, false);
});

test("call apps by desktop executable and by Store package family", () => {
  assert.equal(callAppFor("Zoom.exe")?.name, "Zoom");
  assert.equal(callAppFor("ms-teams.exe")?.name, "Microsoft Teams");
  assert.equal(callAppFor("MSTeams_8wekyb3d8bbwe")?.name, "Microsoft Teams");
  assert.equal(callAppFor("msteams_8wekyb3d8bbwe_variant")?.name, "Microsoft Teams");
  assert.equal(callAppFor("chrome.exe")?.browser, true);
  assert.equal(callAppFor("slack.exe")?.browser, false);
  assert.equal(callAppFor("PhoneExperienceHost.exe")?.name, "Phone Link", "a call on the rep's phone, through Phone Link");
  assert.equal(callAppFor("Microsoft.YourPhone_8wekyb3d8bbwe")?.name, "Phone Link");
  assert.equal(callAppFor("granola.exe"), null, "note-takers use the microphone too and are not calls");
  assert.equal(callAppFor("wispr flow.exe"), null);
});

const use = (exe: string, started: number, extra: Partial<MicUse> = {}): MicUse => ({ id: `C:\\x\\${exe}`, path: `C:\\x\\${exe}`, exe, started, stopped: 0, active: true, ...extra });

test("the caller is the call app that has held the mic long enough, a named app before a browser", () => {
  const options = { now: NOW, settleMs: 300 };
  assert.equal(pickCaller([use("chrome.exe", NOW - 5000), use("zoom.exe", NOW - 4000)], options)?.name, "Zoom");
  assert.equal(pickCaller([use("chrome.exe", NOW - 5000)], options)?.name, "Google Chrome");
  assert.equal(pickCaller([use("zoom.exe", NOW - 100)], options), null, "a blip is skipped");
  assert.equal(pickCaller([use("zoom.exe", NOW - 5000, { active: false })], options), null);
  assert.equal(pickCaller([use("granola.exe", NOW - 5000), use("wispr.exe", NOW - 5000)], options), null);
  assert.equal(pickCaller([], options), null);
});

test("any app that takes the microphone is a call, a softphone Vocify has never heard of included", () => {
  const options = { now: NOW, settleMs: 300 };
  const ringover = pickCaller([use("Ringover.exe", NOW - 5000)], options);
  assert.equal(ringover?.name, "Ringover");
  assert.equal(ringover?.appId, "Ringover.exe", "the app it watches for the hang-up");
  assert.equal(pickCaller([use("chrome.exe", NOW - 5000), use("Ringover.exe", NOW - 5000)], options)?.name, "Ringover", "an app before a browser");
});

test("a Store app Vocify does not know is named by its package without the publisher's code", () => {
  const options = { now: NOW, settleMs: 300, ownExePath: null };
  const ringover = pickCaller(parseMicConsent(store("51849KM94.Ringover_m8zfe450pjjp8", NOW - 5000, 0)), options);
  assert.equal(ringover?.name, "Ringover", "not \"51849km94 ringover\" (2026-12-02)");
  assert.equal(ringover?.appId, "51849km94.ringover_m8zfe450pjjp8", "still watched by its package for the hang-up");
  assert.equal(pickCaller(parseMicConsent(store("91750D7E.Slack_8she8kybcnzg4", NOW - 5000, 0)), options)?.name, "Slack");
  assert.equal(genericCallApp({ exe: "dialer.exe", path: null })?.name, "Dialer", "a capture session with no path keeps its own name");
});

test("a Store app's icon comes from its running executable, when the capture sessions give its path", () => {
  const options = { now: NOW, settleMs: 300, ownExePath: null };
  const record = parseMicConsent(store("51849KM94.Ringover_m8zfe450pjjp8", NOW - 5000, 0));
  const exe = "C:\\Program Files\\WindowsApps\\51849KM94.Ringover_3.4.1.0_x64__m8zfe450pjjp8\\app\\Ringover.exe";
  const sessions = new CaptureSessions();
  sessions.update([{ pid: 7, app: "Ringover", path: exe, id: "r1" }], NOW - 5000);
  const caller = pickCaller([...record, ...sessions.uses()], options);
  assert.equal(caller?.name, "Ringover");
  assert.equal(caller?.appId, "51849km94.ringover_m8zfe450pjjp8", "the record's package stays the call");
  assert.equal(caller?.path, exe);
  assert.equal(pickCaller(record, options)?.path, null, "no executable seen: no path, no icon");
  const other = new CaptureSessions();
  other.update([{ pid: 8, app: "Ringover", path: "C:\\Program Files\\WindowsApps\\12345AB.Ringover_1.0.0.0_x64__aaaaaaaaaaaaa\\Ringover.exe", id: "r2" }], NOW - 5000);
  assert.equal(pickCaller([...record, ...other.uses()], options)?.path, null, "another publisher's package is not this app");
});

test("apps that keep the mic open for something else, and Windows itself, are not calls", () => {
  const options = { now: NOW, settleMs: 300 };
  for (const exe of ["krisp.exe", "NVIDIA Broadcast.exe", "obs64.exe", "Granola.exe", "Wispr Flow.exe", "voicemeeter.exe", "Vocify.exe"]) {
    assert.equal(pickCaller([use(exe, NOW - 5000)], options), null, exe);
  }
  assert.equal(pickCaller([use("svchost.exe", NOW - 5000, { path: "C:\\Windows\\System32\\svchost.exe" })], options), null);
  assert.equal(genericCallApp({ exe: "jobsite.exe", path: "C:\\Apps\\jobsite.exe" })?.name, "Jobsite", "only OBS itself, not every name with obs in it");
});

test("Vocify's own microphone use is never a call", () => {
  const own = "C:\\Users\\a\\AppData\\Local\\Programs\\Vocify\\Vocify.exe";
  const uses = [use("vocify.exe", NOW - 5000, { path: own, id: own })];
  assert.equal(pickCaller(uses, { now: NOW, settleMs: 300, ownExePath: own }), null);
  assert.equal(pickCaller(uses, { now: NOW, settleMs: 300, ownExePath: own.toLowerCase().replace(/\\/g, "/") }), null, "case and slashes do not matter");
});

/* ---------- capture sessions: the apps holding the microphone, through Core Audio ---------- */

const CHROME = "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
const capture = (items: unknown[]) => `CAPTURE ${JSON.stringify(items)}`;

test("the capture reader's report is parsed into the sessions holding the mic; system and unnamed processes are not", () => {
  const chrome = { pid: 4242, app: "chrome", path: CHROME, id: "s1" };
  const parsed = parseCaptureLine(capture([chrome, { pid: 0, app: "system-sounds", path: "", id: "s0" }, { pid: 7, app: "?", path: "", id: "s7" }, { pid: 9, app: "zoom", path: "", id: "" }]));
  assert.deepEqual(parsed, [
    { pid: 4242, app: "chrome", path: CHROME, id: "s1" },
    { pid: 9, app: "zoom", path: null, id: "" },
  ]);
  assert.deepEqual(parseCaptureLine("CAPTURE []"), []);
  assert.equal(parseCaptureLine("SESSIONS []"), null, "the render reader's line is not a capture report");
  assert.equal(parseCaptureLine("ERROR access denied"), null);
  assert.equal(parseCaptureLine("CAPTURE not json"), null);
});

test("a capture session starts when the reader first saw it, and is gone once it is no longer reported", () => {
  const sessions = new CaptureSessions();
  const zoom = { pid: 88, app: "Zoom", path: "C:\\Program Files\\Zoom\\bin\\Zoom.exe", id: "z1" };
  sessions.update([zoom], NOW);
  sessions.update([zoom], NOW + 2000);
  assert.deepEqual(sessions.uses(), [{ id: zoom.path, path: zoom.path, exe: "zoom.exe", started: NOW, stopped: 0, active: true, source: "capture" }]);
  assert.deepEqual(sessions.apps(), ["zoom.exe"]);
  sessions.update([], NOW + 4000);
  assert.deepEqual(sessions.uses(), []);
  assert.deepEqual(sessions.apps(), []);
});

test("two sessions of one app are two uses, and a session with no path is named by its app", () => {
  const sessions = new CaptureSessions();
  sessions.update([{ pid: 5, app: "Ringover", path: null, id: "r1" }, { pid: 5, app: "Ringover", path: null, id: "r2" }], NOW);
  assert.equal(sessions.uses().length, 2);
  assert.deepEqual(sessions.apps(), ["ringover.exe"]);
});

test("capture sessions and the record together: a call the record misses is still a call", () => {
  const options = { now: NOW, settleMs: 300, ownExePath: null };
  const stale = parseMicConsent(app("C:\\Program Files\\Zoom\\bin\\Zoom.exe", NOW - 60_000, NOW - 50_000));
  const sessions = new CaptureSessions();
  sessions.update([{ pid: 4242, app: "chrome", path: CHROME, id: "c1" }], NOW - 5000);
  const caller = pickCaller([...stale, ...sessions.uses()], options);
  assert.equal(caller?.name, "Google Chrome");
  assert.equal(caller?.source, "capture");
  assert.equal(pickCaller(stale, options), null, "the stale record alone sees nothing");
  const both = pickCaller([...parseMicConsent(app("C:\\x\\Zoom.exe", NOW - 5000, 0)), ...sessions.uses()], options);
  assert.equal(both?.name, "Zoom", "a named app still wins over a browser");
  assert.equal(both?.source, "registry");
});

test("Vocify's own capture session is never a call, by its path or by its name", () => {
  const own = "C:\\Users\\a\\AppData\\Local\\Programs\\Vocify\\Vocify.exe";
  const sessions = new CaptureSessions();
  sessions.update([{ pid: 1, app: "Vocify", path: own, id: "v1" }, { pid: 2, app: "Vocify", path: null, id: "v2" }], NOW - 5000);
  assert.equal(pickCaller(sessions.uses(), { now: NOW, settleMs: 300, ownExePath: own }), null);
});

test("the watcher reports a call seen only through capture sessions, with the source it was seen by", async () => {
  let now = NOW;
  let tick: (() => void) | null = null;
  const callers: (DetectedCaller | null)[] = [];
  const sessions = new CaptureSessions();
  const watcher = new MicWatcher({
    read: async () => app("C:\\Program Files\\Zoom\\bin\\Zoom.exe", NOW - 900_000, NOW - 800_000),
    now: () => now,
    every: (_ms, fn) => {
      tick = fn;
      return () => {};
    },
    ownExePath: null,
    onCaller: (caller) => callers.push(caller),
    captures: () => sessions.uses(),
  });
  const settle = () => new Promise((resolve) => setImmediate(resolve));
  watcher.start();
  await settle();
  assert.deepEqual(callers, [null]);
  sessions.update([{ pid: 4242, app: "chrome", path: CHROME, id: "c1" }], now);
  now += 2000;
  tick?.();
  await settle();
  assert.equal(callers.at(-1)?.name, "Google Chrome");
  assert.equal(callers.at(-1)?.source, "capture");
  sessions.update([], now);
  now += 2000;
  tick?.();
  await settle();
  assert.equal(callers.at(-1), null, "the end of the call is seen the same way");
});

function watcherSetup(outputs: (() => string | Error)[]) {
  let now = NOW;
  let polls = 0;
  const callers: (DetectedCaller | null)[] = [];
  let tick: (() => void) | null = null;
  let stopped = false;
  const errors: unknown[] = [];
  const active: string[][] = [];
  const watcher = new MicWatcher({
    read: async () => {
      const next = outputs[Math.min(polls, outputs.length - 1)]();
      polls += 1;
      if (next instanceof Error) throw next;
      return next;
    },
    now: () => now,
    every: (_ms, fn) => {
      tick = fn;
      return () => void (stopped = true);
    },
    ownExePath: null,
    onCaller: (caller) => callers.push(caller),
    onError: (error) => errors.push(error),
    onActive: (apps) => active.push(apps),
  });
  const advance = async (ms: number) => {
    now += ms;
    tick?.();
    await new Promise((resolve) => setImmediate(resolve));
  };
  return { watcher, callers, advance, polls: () => polls, isStopped: () => stopped, errors, active };
}

test("the watcher reports a call when it starts and when it ends, and nothing in between", async () => {
  const quiet = () => "";
  const zoom = () => app("C:\\Program Files\\Zoom\\bin\\Zoom.exe", NOW - 10_000, 0);
  const t = watcherSetup([quiet, quiet, zoom, zoom, zoom, quiet]);
  t.watcher.start();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(t.callers, [null], "the first answer is reported once, even when it is 'no call'");
  await t.advance(1000);
  assert.equal(t.callers.length, 1);
  await t.advance(1000);
  assert.equal(t.callers.at(-1)?.name, "Zoom");
  await t.advance(1000);
  await t.advance(1000);
  assert.equal(t.callers.length, 2, "the same call is not reported again");
  await t.advance(1000);
  assert.equal(t.callers.at(-1), null);
});

test("a call that only just started is reported once it has settled", async () => {
  let start = NOW + 100;
  const fresh = () => app("C:\\Program Files\\Zoom\\bin\\Zoom.exe", start, 0);
  const t = watcherSetup([fresh]);
  t.watcher.start();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(t.callers, [null]);
  await t.advance(1000);
  assert.equal(t.callers.at(-1)?.name, "Zoom", "the same record, but its start is now older than the settle time");
  start = 0;
});

test("a failing read is reported and the next poll still works; halting stops the polling", async () => {
  const zoom = () => app("C:\\Program Files\\Zoom\\bin\\Zoom.exe", NOW - 10_000, 0);
  const t = watcherSetup([() => new Error("reg.exe failed"), zoom]);
  t.watcher.start();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(t.errors.length, 1);
  await t.advance(1000);
  assert.equal(t.callers.at(-1)?.name, "Zoom");
  t.watcher.halt();
  assert.equal(t.isStopped(), true);
});

test("every app holding the mic is reported when the set changes, call app or not (what a Phone Link call holds is unknown)", async () => {
  const quiet = () => "";
  const unknown = () => app("C:\\Windows\\System32\\SomeCallHost.exe", NOW - 10_000, 0);
  const t = watcherSetup([quiet, unknown, unknown, quiet]);
  t.watcher.start();
  await new Promise((resolve) => setImmediate(resolve));
  await t.advance(1000);
  await t.advance(1000);
  await t.advance(1000);
  assert.deepEqual(t.active, [[], ["C:\\Windows\\System32\\SomeCallHost.exe"], []]);
  assert.deepEqual(t.callers, [null], "not a known call app: not a call");
});

/* ---------- browser pages ---------- */

test("an address bar's text becomes a URL, with the scheme the browser hides", () => {
  assert.equal(normalizeAddress("app.hubspot.com/contacts/123/contact/456"), "https://app.hubspot.com/contacts/123/contact/456");
  assert.equal(normalizeAddress("https://meet.google.com/abc-defg-hij"), "https://meet.google.com/abc-defg-hij");
  assert.equal(normalizeAddress("  acme.pipedrive.com/person/9  "), "https://acme.pipedrive.com/person/9");
  assert.equal(normalizeAddress("chrome://newtab"), "chrome://newtab");
  assert.equal(normalizeAddress("what is the weather"), null, "a search is not a page");
  assert.equal(normalizeAddress(""), null);
  assert.equal(normalizeAddress("localhost"), null);
});

test("the script's lines become pages, and only CRM links are kept for the dashboard", () => {
  const output = ["chrome\tapp.hubspot.com/contacts/123/contact/456", "msedge\tmeet.google.com/abc-defg-hij", "chrome\tacme.pipedrive.com/person/9", "firefox\tnews.ycombinator.com", "garbage line", "chrome\tapi.pipedrive.com/x", "chrome\thttp://app.hubspot.com/insecure"].join("\r\n");
  const pages = parsePageOutput(output);
  assert.equal(pages.length, 6);
  assert.deepEqual(crmUrlsOf(pages), ["https://app.hubspot.com/contacts/123/contact/456", "https://acme.pipedrive.com/person/9"]);
});

test("the script is sent as encoded text and never walks a page's content", () => {
  assert.equal(Buffer.from(encodePowerShell(READ_PAGES_SCRIPT), "base64").toString("utf16le"), READ_PAGES_SCRIPT);
  assert.match(READ_PAGES_SCRIPT, /\$CT::Document\) \{ continue \}/, "Document controls (the page) are skipped");
  assert.match(READ_PAGES_SCRIPT, /Chrome_WidgetWin_1/);
  assert.match(READ_PAGES_SCRIPT, /MozillaWindowClass/);
});

test("the page reader shares one run, reuses a recent answer, and never throws", async () => {
  let runs = 0;
  let now = 0;
  const slow = createPageReader(
    async () => {
      runs += 1;
      await new Promise((resolve) => setImmediate(resolve));
      return "chrome\tapp.hubspot.com/contacts/1/contact/2\n";
    },
    () => now,
    1500,
  );
  const [a, b] = await Promise.all([slow.read(), slow.read()]);
  assert.equal(runs, 1, "two callers at once share one run");
  assert.deepEqual(a, b);
  now = 1000;
  await slow.read();
  assert.equal(runs, 1, "a recent answer is reused");
  now = 2000;
  await slow.read();
  assert.equal(runs, 2);
  const broken = createPageReader(async () => {
    throw new Error("powershell missing");
  }, () => 0);
  assert.deepEqual(await broken.read(), []);
});

/* ---------- pressing Phone Link's Call ---------- */

test("Phone Link's Call is pressed only for the exact digits Vocify sent", () => {
  const script = phoneLinkCallScript("+34 600-111 222");
  assert.match(script, /\$want='34600111222'/);
  assert.match(script, /AutomationIdProperty,\$id/);
  assert.match(script, /'ButtonCall'/);
  assert.match(script, /'AccumulatorTextBlock'/);
  assert.match(script, /-ne \$want\)\{ continue \}/, "a different number in the dialer is never called");
  assert.ok(!/SendKeys|SetFocus/.test(script), "nothing is typed into whatever window is in front");
  assert.equal(dialedDigits("+34 612 34 56 78"), "34612345678");
  assert.throws(() => phoneLinkCallScript("abc"));
});

test("Phone Link's Call script answers called, not ready, or failed", () => {
  assert.equal(parsePhoneLinkCall("called\r\n"), "called");
  assert.equal(parsePhoneLinkCall("not_ready"), "not_ready");
  assert.equal(parsePhoneLinkCall(""), "failed");
  assert.equal(parsePhoneLinkCall("Exception: ..."), "failed");
});

test("the pages a browser shows, as hostnames only for the log: no path, no query, each host once", () => {
  const pages = [
    { browser: "chrome", url: "https://app.hubspot.com/contacts/1/record/0-1/2?secret=1" },
    { browser: "msedge", url: "https://meet.google.com/abc-defg-hij" },
    { browser: "chrome", url: "https://app.hubspot.com/contacts/1/record/0-1/3" },
    { browser: "chrome", url: "not a url" },
  ];
  assert.deepEqual(hostnamesOf(pages), ["app.hubspot.com", "meet.google.com"]);
  assert.deepEqual(hostnamesOf([]), []);
});

/* ---------- the record read by the capture reader (in process, no registry query per look) ---------- */

/** The same apps as `reg query` lists them, as the reader prints them: `CONSENT [{"k":..,"s":..,"e":..}]`. */
const consentLine = (entries: [string, number, number][]) =>
  `CONSENT ${JSON.stringify(entries.map(([path, started, stopped]) => ({
    k: `NonPackaged\\${path.replace(/\\/g, "#")}`,
    s: started === 0 ? "0" : String((BigInt(started) + 11644473600000n) * 10000n),
    e: stopped === 0 ? "0" : String((BigInt(stopped) + 11644473600000n) * 10000n),
  })))}`;

test("the reader's record is the registry's record: the same apps, times and activity", () => {
  const entries: [string, number, number][] = [
    ["C:\\Program Files\\Zoom\\bin\\Zoom.exe", NOW - 60_000, 0],
    ["C:\\Program Files\\Foo\\bar.exe", NOW - 90_000, NOW - 80_000],
  ];
  const fromReader = parseConsentLine(consentLine(entries));
  assert.deepEqual(fromReader, parseMicConsent(entries.map(([path, started, stopped]) => app(path, started, stopped)).join("")));
  assert.equal(fromReader?.find((u) => u.exe === "zoom.exe")?.active, true);
  assert.equal(fromReader?.find((u) => u.exe === "bar.exe")?.active, false);
});

test("a line that is not a record is not read as one", () => {
  assert.equal(parseConsentLine("CONSENT_ERROR access denied"), null);
  assert.equal(parseConsentLine("CAPTURE []"), null);
  assert.equal(parseConsentLine("CONSENT not json"), null);
  assert.deepEqual(parseConsentLine("CONSENT []"), []);
  assert.deepEqual(parseConsentLine(`CONSENT [{"k":"NonPackaged","s":"0","e":"0"},{"s":"0"}]`), [], "containers and items without a key are not apps");
});

test("the watcher takes the reader's record and launches nothing while it is fresh", async () => {
  let now = NOW;
  let tick: (() => void) | null = null;
  let reads = 0;
  const callers: (DetectedCaller | null)[] = [];
  let record: MicUse[] | null = null;
  const watcher = new MicWatcher({
    read: async () => {
      reads += 1;
      return "";
    },
    now: () => now,
    every: (_ms, fn) => {
      tick = fn;
      return () => {};
    },
    ownExePath: null,
    onCaller: (caller) => callers.push(caller),
    record: () => record,
  });
  const settle = () => new Promise((resolve) => setImmediate(resolve));
  watcher.start();
  await settle();
  assert.equal(reads, 1, "until the reader reports, the registry is asked");
  record = parseConsentLine(consentLine([["C:\\Program Files\\Zoom\\bin\\Zoom.exe", NOW - 10_000, 0]])) ?? [];
  now += 2000;
  tick?.();
  await settle();
  assert.equal(callers.at(-1)?.name, "Zoom");
  assert.equal(callers.at(-1)?.source, "registry");
  const before = reads;
  for (let i = 0; i < 3; i++) {
    now += 2000;
    tick?.();
    await settle();
  }
  assert.equal(reads, before, "no registry query while the reader's record is fresh");
  record = null;
  now += 2000;
  tick?.();
  await settle();
  assert.equal(reads, before + 1, "and the registry is asked again once the reader's record is gone");
  assert.equal(callers.at(-1), null);
});
