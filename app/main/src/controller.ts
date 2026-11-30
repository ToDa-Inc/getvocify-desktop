import { decodeDial, decodeOnScreen, isVocifyCallUp } from "../../core/callIsland.ts";
import { decodeMeeting } from "../../core/meetingHeadsUp.ts";
import { LostAudio } from "../../core/islandWording.ts";
import { StopGrace, type StopStep } from "../../core/stopGrace.ts";
import { TypeMenu } from "../../core/typeMenu.ts";
import { TypeProposal, type Language } from "../../core/typeProposal.ts";
import { WaveSide } from "../../core/waveSide.ts";
import { DEFAULT_SPOT, type PillSpot } from "../../core/pill.ts";
import type { Assist, Geometry, IslandAction, IslandState, Levels, LiveAction, Mode, PostCallData, Turn, VoiceAction } from "../../island/src/types.ts";
import { postCallPending } from "../../island/src/types.ts";
import { parseAssist, parseBackground, parseClock, parseContact, parseFinish, parseLiveBrain, parseLiveType, parseMic, parsePostCall, parsePeople, parseRecordingContact, parseTeam, parseTurnChanges, parseTurns, parseVoices, type LiveChannelKind, type LiveType } from "./parse.ts";

/**
 * The island's brain: what it shows and what each click does. A port of `MeetingPillController` and
 * `MeetingPillState.apply` (MeetingPill.swift), with every side effect injected so it can be tested with a fake clock.
 * Nothing here knows about windows or Electron.
 */

const AFTER_CALL_QUIET = 120;
/** Once the app has let go of the mic the call is over: the next time it holds the mic is a new call, after a short flap. */
const QUIET_AFTER_RELEASE = 5;
const IDLE_LINGER = 5;
/** A meeting's heads-up stays open this long (the pointer on it holds it). */
const MEETING_LINGER = 60;
const CALL_LINGER = 8;
const POST_CALL_LINGER = 14;
const DONE_LINGER = 3;
/** A call app can drop the mic for a moment (device switch); a hang-up lasts. 2 s covers a switch and keeps the end quick.
 * Where the mic is polled (Windows, every 2 s) the app passes a longer one: a grace no longer than the poll would turn one
 * late reading into a hang-up. */
const HANG_UP_GRACE = 2;
const START_TIMEOUT = 8;
/** A heard call that no recording took within START_TIMEOUT is still listened to this long (a late start takes it over), then
 * let go: its capture (a window, the audio and video services) must not stay open while the computer is idle. */
const SOUND_RELEASE = 60;
const LEVEL_FADE_SECONDS = 0.5;
/** Waiting for the dashboard to report the call the rep just placed from the island. */
const DIAL_TIMEOUT = 8;
/** How long a call opened on the rep's phone has to connect (its call service taking the mic) before the island says it
 * didn't: the OS asks the rep to confirm first, and the phone needs a moment to reach the computer. */
const PHONE_CONNECT_TIMEOUT = 45;
/** How long the island says a call on the phone didn't connect, or that an ended recording was not kept. */
const PHONE_FAILED_LINGER = 10;
const SKIPPED_LINGER = 4;
/** How long the island says an ended recording could not be finished before it goes back to rest by itself: long enough
 * to read the line, and never a card the rep has to close before the next call (Movertis, 2026-11-23: one stayed up 13
 * minutes and three calls were not offered under it). */
const FINISH_FAILED_LINGER = 10;
/** Both sides silent this long ends the recording, in any app (a call, a meeting, a softphone that keeps the mic open). Ten
 * seconds is past a conversation's normal gaps and a thinking pause, and short enough that a call which is over stops soon
 * after the last word. Hold music is sound, so it never counts. Only once the far side has been heard (see `farSideHeard`). */
const CALL_END_SILENCE = 10;
/** The same while the call app being recorded still holds the mic. Its letting go is the hang-up (`watchForHangUp`), so the
 * silence is only the backstop for an app that keeps the mic after hanging up: a silent hold or a transfer («te paso con mi
 * compañero») must not end the call. Ringover and Chrome at Movertis cut 10 s into a hold (2026-11-18). */
const CALL_APP_SILENCE = 60;
/** A pointer resting on a countdown holds it, but never this long: a leave the island never hears (a click-through window,
 * a menu that took the pointer) must not keep the card open for good. */
const HOVER_HOLD_CAP = 20;
/** What the island says when the dashboard never took a call, and for how long (s). */
const DIAL_FAILED = "Couldn't start the call";
const DIAL_FAILED_HOLD = 4;
const DIGIT = /^[0-9*#]$/;
/** Waiting on a memo that never came (nothing was said, the upload failed): the dashboard says why in its window, and the island goes back to rest. */
const FINISH_GIVE_UP = 30;

/** The app holding the mic, as detection reports it. */
export type Caller = { name: string | null; appId: string | null; icon?: string | null; /** Every call app on the mic (absent: just `appId`). */ holding?: string[] };

/** The services a call on the rep's iPhone runs its audio in (FaceTime places and answers them on the Mac). */
const PHONE_CALL_SERVICES = ["com.apple.avconferenced", "com.apple.FaceTime"];

/** Whether `appId` is among the apps on the mic. A platform that does not list them all (Windows) says "yes" for any app. */
function holds(caller: Caller | null, appId: string | null): boolean {
  if (caller === null || appId === null) return false;
  return caller.holding ? caller.holding.includes(appId) : true;
}

/** What the dashboard's `voice:` command carries (the island's `text` is the dashboard's `name`: `name` says which action it is here). */
function voiceCommand(action: VoiceAction): Record<string, unknown> {
  if (action.op === "rename") return { op: "rename", voice: action.voice, name: action.text };
  if (action.op === "merge") return { op: "merge", keep: action.keep, drop: action.drop };
  return { op: "move", starts: action.starts, voice: action.voice };
}

export type Effects = {
  now(): number;
  /** Runs `fn` after `ms`; returns a function that cancels it. */
  after(ms: number, fn: () => void): () => void;
  /** To the dashboard page: `__vocifyEmit(channel, payload)`. */
  emit(channel: string, payload: unknown): void;
  showMainWindow(): void;
  /** Full state, whenever anything but the voice levels changed. */
  onState(state: IslandState): void;
  /** Voice levels, about ten times a second; they never trigger a full state. */
  onLevels(levels: Levels): void;
  /** Remembered across launches so the island is not "signed out" while the dashboard is still loading. */
  saveRecorderReady(ready: boolean): void;
  /** One line for the log (optional): why a call was or was not offered. */
  log?(line: string): void;
  /** Recording without a detected call: name the app holding the mic, if any (never asks for browser access). */
  lookUpCallSource?(caller: Caller | null): void;
  /** A call was detected: read the CRM page on screen and the call source. */
  lookUpCallContact?(caller: Caller | null): void;
  /** Opens a web link in the default browser (a meeting's call link). */
  openExternal?(url: string): void;
  /** Where a call on the phone is heard through the PC's sound, not seen on the mic (Windows): listen for it while the
   * island waits; `onSound` once it plays. Absent where the mic shows the call (Mac). */
  watchCallSound?(onSound: () => void): void;
  stopCallSound?(): void;
};

/** How long "Recording with … · Change" stays once the island is open (the call type's line has 4 s; this one is read and acted on). */
const MIC_NOTE_SECONDS = 8;

type Timers = "autoClose" | "hoverHold" | "startTimeout" | "hangUp" | "finishTimeout" | "dialTimeout" | "dialFailedHold" | "phoneConnect" | "callSilence" | "typeNote" | "micNote" | "soundRelease";

export class IslandController {
  private effects: Effects;
  private current: IslandState;
  /** Everything the dashboard has pushed, key by key (`listening` is read from here). */
  private shell: Record<string, unknown> = {};
  private pointerLogs = 0;
  private liveType: LiveType | null = null;
  /** Which type is Vocify's and which the rep's, and the line that announces a change. */
  private proposal = new TypeProposal();
  private grace: StopGrace | null = null;
  private cancels = new Map<Timers, () => void>();
  /** Set by a recording or a dismiss; cleared once the mic goes quiet, i.e. the call ended. */
  private callHandled = false;
  /** The rep's preference: Stop or a hang-up finishes the recording at once, without the countdown (Discard / Resume). */
  private finishOnStop = false;
  private readonly hangUpGrace: number;
  /** The pointer has left the stopped card since Stop: coming back over it restarts the countdown. */
  private leftStoppedCard = false;
  private lastPostCallStage: PostCallData["stage"] | null = null;
  /** The card on show when the recording ended: `finishing` waits for a newer one. */
  private finishingAfter: string | null = null;
  /** The call app being recorded; its letting go of the mic is the hang-up. */
  private recordingCaller: Caller | null = null;
  /** The call app holding the mic right now, as last reported. */
  private currentCaller: Caller | null = null;
  /** The caller the island is offering to record (what Record acts on, even if the mic's holder changed since). */
  private shownCaller: Caller | null = null;
  /** The app just recorded is not offered again for a while: dialers grab the mic again after a call. */
  private quiet: { appId: string; until: number } | null = null;
  private levelValues = { you: { value: 0, at: 0 }, them: { value: 0, at: 0 } };
  private shownSide: "you" | "them" = "them";
  /** The Vocify call on show was answered: its end waits for the memo ("processing"), not back to rest. */
  private dialAnswered = false;
  /** Recording a call on the phone that started on its sound: its audio session stopping is its hang-up. */
  private soundCall = false;
  /** The far side has been heard in this recording. Until then (ringing, a silent connect, a dictation) silence on both
   * sides ends nothing. */
  private farSideHeard = false;
  /** Meetings already announced: each opens the island once. */
  private announcedMeetings = new Set<string>();
  /** One meeting at one time: a meeting moved to another time is announced (and can be closed) again. */
  private static occasion(meeting: { id: string; startsAt: number }): string {
    return `${meeting.id}@${meeting.startsAt}`;
  }
  /** The mic whose "Recording with …" line has had its time: not shown again until the recording ends. */
  private micNoticeDone: string | null = null;
  /** The meeting the rep closed: not shown again. */
  private dismissedMeeting: string | null = null;
  /** True when a native recorder draws the transcript itself; the dashboard's overlay then must not overwrite it. */
  nativeTranscript = false;
  /** The turns changed since the island was last sent them: the island keeps the first `turnsFrom` and takes `turns`. */
  private turnsChange: { turnsFrom: number; turns: Turn[] } | null = null;

  /** What the island must be sent for its turns (then cleared); null when they are as the island has them. */
  takeTurnsChange(): { turnsFrom: number; turns: Turn[] } | null {
    const change = this.turnsChange;
    this.turnsChange = null;
    return change;
  }

  constructor(effects: Effects, geometry: Geometry, options: { recorderReady?: boolean; material: IslandState["material"]; reduceMotion: boolean; softwareDrawn?: boolean; language?: Language; placement?: "notch" | "side"; pill?: PillSpot; finishOnStop?: boolean; hangUpGrace?: number }) {
    this.effects = effects;
    this.hangUpGrace = options.hangUpGrace ?? HANG_UP_GRACE;
    this.finishOnStop = options.finishOnStop ?? false;
    this.current = {
      mode: { kind: "idle" },
      expanded: false,
      paused: false,
      recorderReady: options.recorderReady ?? false,
      callAudioLost: false,
      transcriptPaused: false,
      micSilent: false,
      callContact: null,
      clock: null,
      levels: { you: 0, them: 0, side: "them", at: effects.now() },
      turns: [],
      assist: null,
      lastHelp: null,
      typeMenu: null,
      liveHelp: null,
      live: null,
      liveTab: "transcript",
      placement: options.placement ?? "notch",
      pill: options.pill ?? DEFAULT_SPOT,
      countdown: null,
      geometry,
      postCall: null,
      background: null,
      mic: null,
      finish: null,
      onScreen: null,
      dial: null,
      meeting: null,
      crmBlocked: null,
      keypadOpen: false,
      material: options.material,
      reduceMotion: options.reduceMotion,
      softwareDrawn: options.softwareDrawn ?? false,
      language: options.language ?? "en",
    };
  }

  get state(): IslandState {
    return this.current;
  }

  /** Recording a call on the phone that ends on silence (Windows): its per-second activity is worth the log. */
  get endsOnSilence(): boolean {
    return this.soundCall && (this.mode === "recording" || this.mode === "stopped");
  }

  /** The app the call being recorded happens in (what Record was pressed on, else what holds the mic). */
  get recordingAppId(): string | null {
    return this.recordingCaller?.appId ?? this.currentCaller?.appId ?? null;
  }

  /** The browser in front macOS won't let Vocify read (its name), or null once one is read again. */
  setCrmBlocked(browser: string | null): void {
    if ((this.current.crmBlocked?.browser ?? null) === browser) return;
    this.set({ crmBlocked: browser ? { browser } : null });
  }

  /** The dashboard says it is recording (`shell:state` listening). */
  get isListening(): boolean {
    return this.shell.listening === true;
  }

  private set(patch: Partial<IslandState>): void {
    this.current = { ...this.current, ...patch };
    // A type Vocify changed while the island was closed waits: its line is on show for a few seconds once it is open.
    if (this.proposal.note && this.current.expanded && !this.cancels.has("typeNote")) {
      this.start("typeNote", TypeProposal.noteSeconds, () => this.typeNoteEnded());
    }
    // The same for the line that names a mic other than the usual one: timed only while it can be read.
    if (this.current.mic?.notice && this.current.expanded && !this.cancels.has("micNote")) {
      this.start("micNote", MIC_NOTE_SECONDS, () => this.micNoteEnded());
    }
    this.effects.onState(this.current);
  }

  private start(name: Timers, seconds: number, fn: () => void): void {
    this.stopTimer(name);
    this.cancels.set(name, this.effects.after(seconds * 1000, () => {
      this.cancels.delete(name);
      fn();
    }));
  }

  private stopTimer(name: Timers): void {
    this.cancels.get(name)?.();
    this.cancels.delete(name);
  }

  private get mode(): Mode["kind"] {
    return this.current.mode.kind;
  }

  /** A Vocify call is connecting, ringing or answered: nothing else may offer or start a recording. */
  private get vocifyCallUp(): boolean {
    return isVocifyCallUp(this.current.dial);
  }

  /* ---------- what the dashboard says (MeetingPillState.apply) ---------- */

  /** Applies one `shell:state` update; keys that are absent keep their value. */
  applyShellState(update: Record<string, unknown>): void {
    Object.assign(this.shell, update);
    const patch: Partial<IslandState> = {};
    const has = (key: string) => Object.prototype.hasOwnProperty.call(update, key);

    if (typeof update.paused === "boolean" && update.paused !== this.current.paused) patch.paused = update.paused;
    if (typeof update.recorderReady === "boolean" && update.recorderReady !== this.current.recorderReady) {
      patch.recorderReady = update.recorderReady;
      this.effects.saveRecorderReady(update.recorderReady);
    }
    let audioChange: [boolean, boolean] | null = null;
    if (typeof update.callAudioLost === "boolean" && update.callAudioLost !== this.current.callAudioLost) {
      audioChange = [this.current.callAudioLost, update.callAudioLost];
      patch.callAudioLost = update.callAudioLost;
    }
    if (typeof update.transcriptPaused === "boolean" && update.transcriptPaused !== this.current.transcriptPaused) {
      // Opens the island like a lost audio side: the rep sees why no words come, even with the dashboard hidden.
      audioChange ??= [this.current.transcriptPaused, update.transcriptPaused];
      patch.transcriptPaused = update.transcriptPaused;
    }
    if (typeof update.micSilent === "boolean" && update.micSilent !== this.current.micSilent) {
      // Opens the island the same way: a recording that hears nothing must say so even with the dashboard hidden.
      audioChange ??= [this.current.micSilent, update.micSilent];
      patch.micSilent = update.micSilent;
    }
    let postCallChanged = false;
    if (has("postCall")) {
      const next = parsePostCall(update.postCall);
      if (JSON.stringify(next) !== JSON.stringify(this.current.postCall)) {
        patch.postCall = next;
        postCallChanged = true;
      }
    }
    if (has("mic")) {
      const parsed = parseMic(update.mic);
      // A recording that ended takes its line with it: the next one on another mic says so again.
      if (!parsed?.inUse) this.micNoticeDone = null;
      const next = parsed && parsed.notice && parsed.inUse === this.micNoticeDone ? { ...parsed, notice: false } : parsed;
      if (!next?.notice) this.stopTimer("micNote");
      if (JSON.stringify(next) !== JSON.stringify(this.current.mic ?? null)) patch.mic = next;
    }
    if (has("background")) {
      const next = parseBackground(update.background);
      if (JSON.stringify(next) !== JSON.stringify(this.current.background ?? null)) patch.background = next;
    }
    let finishChanged = false;
    if (has("finish")) {
      const next = parseFinish(update.finish);
      if (JSON.stringify(next) !== JSON.stringify(this.current.finish)) {
        patch.finish = next;
        finishChanged = true;
      }
    }
    if ((update.language === "es" || update.language === "en") && update.language !== this.current.language) patch.language = update.language;
    if (typeof update.liveHelp === "boolean" && update.liveHelp !== this.current.liveHelp) patch.liveHelp = update.liveHelp;
    if (has("liveBrain")) {
      const next = parseLiveBrain(update.liveBrain);
      if (JSON.stringify(next) !== JSON.stringify(this.current.live)) patch.live = next;
    }
    if (has("liveType")) {
      const next = parseLiveType(update.liveType);
      if (JSON.stringify(next) !== JSON.stringify(this.liveType)) {
        this.liveType = next;
        const note = next ? this.proposal.hear(next.selected, next.proposed) : (this.proposal.reset(), null);
        // A new note gets its own full time (set() starts it once the island is open); a gone one has nothing to time.
        if (note || !this.proposal.note) this.stopTimer("typeNote");
        patch.typeMenu = this.typeMenuView();
      }
    }
    let meetingChanged = false;
    if (has("meeting")) {
      const decoded = decodeMeeting(update.meeting);
      const next = decoded && IslandController.occasion(decoded) === this.dismissedMeeting ? null : decoded;
      if (JSON.stringify(next) !== JSON.stringify(this.current.meeting)) {
        patch.meeting = next;
        meetingChanged = true;
      }
    }
    if (has("onScreen")) {
      const next = decodeOnScreen(update.onScreen);
      if (JSON.stringify(next) !== JSON.stringify(this.current.onScreen)) patch.onScreen = next;
    }
    let dialChanged = false;
    if (has("dial")) {
      const next = decodeDial(update.dial);
      if (JSON.stringify(next) !== JSON.stringify(this.current.dial)) {
        patch.dial = next;
        if (next?.phase !== "active") patch.keypadOpen = false;
        dialChanged = true;
      }
    }
    if (has("callContact")) {
      const next = parseContact(update.callContact);
      if (next !== this.current.callContact) patch.callContact = next;
    }
    const clock = parseClock(update.clock);
    if (clock && JSON.stringify(clock) !== JSON.stringify(this.current.clock)) patch.clock = clock;
    if (update.levels !== undefined) this.applyLevels(update.levels);
    if (update.callActivity !== undefined) this.callActivity(update.callActivity);
    if (has("assist")) {
      const next = parseAssist(update.assist);
      if (JSON.stringify(next) !== JSON.stringify(this.current.assist)) {
        const previous = this.current.assist;
        if (previous && !previous.drafting && next === null) patch.lastHelp = previous;
        patch.assist = next;
      }
    }
    if (!this.nativeTranscript && has("overlay")) {
      // A dashboard that takes changes sends `from` and the turns from there: the list keeps the turns before it.
      // Otherwise the overlay is the whole list.
      const changes = parseTurnChanges(update.overlay);
      if (changes) {
        const kept = this.current.turns.slice(0, changes.from);
        if (changes.from <= this.current.turns.length && (changes.turns.length > 0 || changes.from < this.current.turns.length)) {
          patch.turns = [...kept, ...changes.turns];
          this.turnsChange = { turnsFrom: changes.from, turns: changes.turns };
        }
      } else {
        // An overlay without a list of turns (voices or people only) leaves the turns as they are.
        const turns = (update.overlay as { turns?: unknown }).turns === undefined ? null : parseTurns(update.overlay);
        if (turns && JSON.stringify(turns) !== JSON.stringify(this.current.turns)) {
          patch.turns = turns;
          this.turnsChange = { turnsFrom: 0, turns };
        }
      }
      const voices = parseVoices(update.overlay);
      if (JSON.stringify(voices) !== JSON.stringify(this.current.voices ?? [])) patch.voices = voices;
      const people = parsePeople(update.overlay);
      if (JSON.stringify(people) !== JSON.stringify(this.current.people ?? [])) patch.people = people;
      const team = parseTeam(update.overlay);
      if (JSON.stringify(team) !== JSON.stringify(this.current.team ?? [])) patch.team = team;
    }
    if (has("recordingContact")) {
      const next = parseRecordingContact(update.recordingContact);
      if (JSON.stringify(next) !== JSON.stringify(this.current.recordingContact ?? null)) patch.recordingContact = next;
    }

    if (Object.keys(patch).length === 0) return;
    this.set(patch);
    if (audioChange && LostAudio.opensIsland(audioChange[0], audioChange[1], this.mode === "recording", this.current.expanded)) {
      this.transition({ kind: "recording" }, true);
    }
    if (postCallChanged) this.postCallChanged();
    if (finishChanged) this.finishChanged();
    if (dialChanged) this.dialChanged();
    if (meetingChanged) this.meetingChanged();
  }

  /** A meeting is about to start: the resting island opens once to say who it is with.
   * Busy (a call, a recording), it is not interrupted: it is announced as soon as the island is back at rest. */
  private meetingChanged(): void {
    const meeting = this.current.meeting;
    if (!meeting || this.mode !== "idle" || this.announcedMeetings.has(IslandController.occasion(meeting))) return;
    this.announcedMeetings.add(IslandController.occasion(meeting));
    this.transition({ kind: "idle" }, true);
    this.startCountdown(MEETING_LINGER);
  }

  private typeMenuView(): IslandState["typeMenu"] {
    if (!this.liveType) return null;
    const menu = new TypeMenu(this.liveType.options, this.liveType.selected, this.liveType.proposed);
    // Types by channel: the same menu says the channel first, unless it cannot change (a Vocify call).
    const live = this.liveType.channel;
    const channel = live && !live.fixed
      ? {
          title: live.options.find((option) => option.key === live.selected)?.label ?? live.selected,
          rows: live.options.map((option) => ({ key: option.key, label: option.label, checked: option.key === live.selected })),
          ...(live.groups && {
            // A type under two headings is ticked only under the call's own channel.
            groups: live.groups.map((group) => ({
              key: group.key,
              label: group.label,
              rows: group.options.map((option) => ({ key: option.key, label: option.label, checked: group.key === live.selected && option.key === this.liveType?.selected })),
            })),
            general: (live.general ?? []).map((option) => ({ key: option.key, label: option.label, checked: option.key === this.liveType?.selected })),
          }),
        }
      : null;
    // "Reunión · Call type" would name the wrong thing: with a channel shown, no type yet is just "Type".
    const title = channel && menu.placeholder ? "Type" : menu.title;
    const noted = this.proposal.note;
    const label = noted && this.liveType.options.find((option) => option.key === noted.key)?.label;
    const note = noted && label ? { id: noted.id, kind: noted.kind, label } : null;
    // The contact's preparation is its own row, first; running on it is no guess of Vocify's to correct.
    const own = this.liveType.prep;
    const prep = own ? { key: own.key, label: own.label, checked: this.liveType.selected === own.key } : null;
    const rows = own ? menu.rows.filter((row) => row.key !== own.key) : menu.rows;
    const proposed = menu.placeholder || prep?.checked ? false : this.liveType.proposed;
    const offered = this.liveType.profiles;
    const profiles = offered
      ? {
          selected: offered.selected,
          rows: offered.options.map((option) => ({ ...option, checked: option.key === offered.selected })),
        }
      : null;
    return { title, placeholder: menu.placeholder, proposed, rows, channel, note, prep, profiles };
  }

  private micNoteEnded(): void {
    const mic = this.current.mic;
    if (!mic) return;
    this.micNoticeDone = mic.inUse;
    this.set({ mic: { ...mic, notice: false } });
  }

  private typeNoteEnded(): void {
    this.proposal.expire();
    if (this.liveType) this.set({ typeMenu: this.typeMenuView() });
  }

  private applyLevels(raw: unknown): void {
    if (typeof raw !== "object" || raw === null) return;
    const now = this.effects.now();
    const you = typeof (raw as { you?: unknown }).you === "number" ? (raw as { you: number }).you : 0;
    const them = typeof (raw as { them?: unknown }).them === "number" ? (raw as { them: number }).them : 0;
    if (you !== this.levelValues.you.value) this.levelValues.you = { value: you, at: now };
    if (them !== this.levelValues.them.value) this.levelValues.them = { value: them, at: now };
    const fade = (side: { value: number; at: number }) => side.value * Math.max(0, 1 - (now - side.at) / 1000 / LEVEL_FADE_SECONDS);
    // Whose voice the wave shows: it holds its colour through silence and near ties.
    this.shownSide = WaveSide.next(fade(this.levelValues.you), fade(this.levelValues.them), this.shownSide);
    this.current = { ...this.current, levels: { you, them, side: this.shownSide, at: now } };
    this.effects.onLevels(this.current.levels);
  }

  /* ---------- the island's own actions ---------- */

  act(action: IslandAction): void {
    // What the rep pressed and what the island was showing, so a press that seems lost can be told from one never made.
    if (action.name !== "pointer") this.effects.log?.(`island: ${action.name} pressed (${this.mode})`);
    else if (this.pointerLogs < 20) {
      // The cursor reaching the island at all: a rep whose presses never show here may not even be reaching it.
      this.pointerLogs += 1;
      this.effects.log?.(`island: pointer ${action.inside ? "over it" : "left it"} (${this.mode})`);
    }
    switch (action.name) {
      case "toggle":
        return this.toggle();
      case "pointer":
        return this.pointer(action.inside);
      case "record":
        return this.record();
      case "dismissCall":
        this.callHandled = true;
        return this.hide(false, false);
      case "openApp":
        return this.effects.showMainWindow();
      case "togglePause":
        return this.effects.emit("shell:command", this.current.paused ? "resume" : "pause");
      case "stop":
        return this.stop(false);
      case "resume":
        return this.resumeRecording();
      case "finish":
        return this.finishRecording();
      case "discard":
        return this.discardRecording();
      case "dismissFinish":
        return this.dismissFinish();
      case "pickCallType":
        return this.pickCallType(action.key, action.channel);
      case "undoCallType":
        return this.undoCallType();
      case "pickMic":
        return this.pickMic(action.mic);
      case "pickChannel":
        return this.pickChannel(action.kind);
      case "pickProfile":
        return this.pickProfile(action.key);
      case "toggleLiveHelp":
        return this.effects.emit("shell:command", this.current.liveHelp === false ? "assist-on" : "assist-off");
      case "voice":
        // The dashboard holds the transcript: it renames, merges and moves, and tells the call's backend.
        return this.effects.emit("shell:command", `voice:${JSON.stringify(voiceCommand(action))}`);
      case "recordingContact":
        // Who the recording is with: the dashboard holds the recording, searches the CRM and keeps the one picked.
        if (this.mode !== "recording") return;
        return this.effects.emit("shell:command", `contact:${JSON.stringify(action.op === "search" ? { op: "search", query: action.query.slice(0, 100) } : { op: "set", contactId: action.contactId })}`);
      case "postCall":
        return this.postCallAction(action.type, action.details ?? {});
      case "liveTab":
      case "liveAsk":
      case "liveTick":
      case "liveDismiss":
      case "liveRewrite":
      case "liveAskStep":
      case "liveRespondTurn":
      case "liveEvent":
        return this.liveAction(action);
      case "openDialConfirm":
        return this.openDialConfirm();
      case "dial":
        return this.dial();
      case "hangup":
        return this.hangUpCall();
      case "toggleMute":
        if (this.current.dial?.phase === "active") this.effects.emit("shell:command", this.current.dial.muted ? "unmute" : "mute");
        return;
      case "keypad":
        return this.set({ keypadOpen: action.open });
      case "digit":
        if (DIGIT.test(action.digit)) this.effects.emit("shell:command", `digit:${action.digit}`);
        return;
      case "openCalling":
        this.transition({ kind: "idle" }, false);
        return this.effects.emit("shell:command", "open-calling");
      case "cancelPhoneCall":
        return this.endPhoneCall(false);
      case "setUpPhone":
        return this.endPhoneCall(true);
      case "joinMeeting":
        if (this.current.meeting?.url) this.effects.openExternal?.(this.current.meeting.url);
        return this.collapse();
      case "dismissMeeting":
        this.dismissedMeeting = this.current.meeting ? IslandController.occasion(this.current.meeting) : null;
        this.set({ meeting: null });
        return this.collapse();
      case "fixCrmAccess":
        // The dashboard shows how to allow it (its permission card opens the exact System Settings page).
        this.collapse();
        this.effects.showMainWindow();
        return this.effects.emit("shell:command", "open-crm-access");
    }
  }

  /* ---------- calling the CRM contact on screen ---------- */

  /** The phone beside the mark: who would be called, and from which number. */
  private openDialConfirm(): void {
    // Also from a detected call that is not being recorded: an app holding the mic does not stop the rep calling a contact.
    if ((this.mode !== "idle" && this.mode !== "call") || !this.current.onScreen) return;
    this.transition({ kind: "dialConfirm" }, true);
    this.startCountdown(CALL_LINGER);
  }

  /** Places the call through the dashboard; the island follows its `dial` state. */
  private dial(): void {
    // From the confirm row, or straight from the open island at rest.
    const offered = this.mode === "dialConfirm" || (this.mode === "idle" && this.current.expanded);
    if (!offered || this.current.onScreen?.state !== "callable") return;
    if (!this.current.recorderReady) return this.effects.showMainWindow();
    this.dialAnswered = false;
    this.transition({ kind: "dialing" }, true);
    this.effects.emit("shell:command", "dial");
    this.start("dialTimeout", DIAL_TIMEOUT, () => {
      // The dashboard never took the call.
      if (this.mode === "dialing" && this.current.dial === null) this.dialFailed(DIAL_FAILED);
    });
  }

  /** Says why the call did not start, where the rep clicked, for a moment. Never opens the dashboard for it. */
  private dialFailed(message: string): void {
    this.stopTimer("dialTimeout");
    const offer = this.current.onScreen;
    this.set({ dial: { phase: "ended", name: offer?.name ?? null, phone: offer?.phone ?? "", answeredAt: null, muted: false, message, brief: null, companyBrief: null } });
    this.start("dialFailedHold", DIAL_FAILED_HOLD, () => {
      if (this.mode !== "dialing" || this.current.dial?.message !== message) return;
      this.set({ dial: null });
      this.rest();
    });
  }

  /** The call is open in the rep's phone app (Vocify calling off): the island waits for it to connect. */
  phoneDialed(): void {
    if (this.mode !== "dialing" || this.current.dial !== null) return;
    this.stopTimer("dialTimeout");
    this.transition({ kind: "phoneCall", name: this.current.onScreen?.name ?? null, failed: false }, true);
    this.effects.watchCallSound?.(() => this.callSoundHeard());
    this.start("phoneConnect", PHONE_CONNECT_TIMEOUT, () => {
      if (this.current.mode.kind !== "phoneCall" || this.current.mode.failed) return;
      this.effects.stopCallSound?.();
      // Never connected: the rep cancelled the OS's confirm, or calls from the phone aren't set up on this computer.
      this.effects.emit("call:ended", {});
      this.transition({ ...this.current.mode, failed: true }, true);
      this.startCountdown(PHONE_FAILED_LINGER);
    });
  }

  /** The call on the phone played through the PC (its ring or the other side): it is recorded, and silence on both
   * sides ends it (see `callActivity`). */
  private callSoundHeard(): void {
    if (this.current.mode.kind !== "phoneCall" || this.current.mode.failed) return;
    this.soundCall = true;
    this.phoneConnected(null);
  }

  /** The call on the phone connected: its call service took the mic (its letting go is the hang-up), or its sound played. */
  private phoneConnected(caller: Caller | null): void {
    this.stopTimer("phoneConnect");
    // Seen on the mic: the sound is not needed. Heard: its capture goes on as the recording's.
    if (caller) this.effects.stopCallSound?.();
    this.recordingCaller = caller;
    this.transition({ kind: "starting" }, false);
    this.effects.emit("shell:command", "listen");
    this.start("startTimeout", START_TIMEOUT, () => {
      if (this.mode !== "starting") return;
      this.rest();
      this.effects.showMainWindow();
      // No recording came: the heard call's sound is let go after a while, not kept open for as long as the app runs.
      if (this.soundCall) {
        this.start("soundRelease", SOUND_RELEASE, () => {
          if (!this.soundCall || this.mode === "recording") return;
          this.soundCall = false;
          this.effects.stopCallSound?.();
        });
      }
    });
  }

  /** Stops waiting for the call on the phone (Cancel), or sends the rep to set it up (it never connected). */
  private endPhoneCall(setUp: boolean): void {
    if (this.current.mode.kind !== "phoneCall") return;
    const failed = this.current.mode.failed;
    this.stopTimer("phoneConnect");
    if (!failed) this.effects.stopCallSound?.();
    if (!failed) this.effects.emit("call:ended", {});
    this.rest();
    if (setUp) this.effects.emit("shell:command", "open-phone-setup");
  }

  /** The rep's phone app could not open the call (`message` says why, in the rep's words). */
  phoneDialFailed(message: string): void {
    if (this.mode === "dialing" && this.current.dial === null) this.dialFailed(message);
  }

  /** Hangs up, or cancels while it rings. Answered, the island waits for the call's memo. */
  private hangUpCall(): void {
    if (this.mode === "recording") this.hide(true);
    this.effects.emit("shell:command", "hangup");
  }

  /** The dashboard moved the call on (from the island or its own dialer). */
  private dialChanged(): void {
    const dial = this.current.dial;
    if (dial) this.stopTimer("dialTimeout");
    if (dial?.phase === "active") this.dialAnswered = true;
    switch (this.mode) {
      case "idle":
      case "dialConfirm":
      case "call":
      case "postCall":
        if (dial && dial.phase !== "ended") this.transition({ kind: "dialing" }, true);
        // Answered: from here on the island is the call's live view, not a bar waiting for the dashboard.
        if (dial?.phase === "active") this.show();
        return;
      case "dialing":
        if (dial?.phase === "active") return this.show();
        if (!dial) {
          const answered = this.dialAnswered;
          this.dialAnswered = false;
          return answered ? this.finish() : this.rest();
        }
        // Missed: open to say why until the dashboard clears it.
        if (dial.phase === "ended" && !this.current.expanded) this.transition({ kind: "dialing" }, true);
        return;
      case "recording":
        // Answered and now over (either side hung up): hold the island until its memo arrives.
        if (!dial) this.hide(true);
        return;
      default:
        return;
    }
  }

  /** The record shortcut: the same as pressing Record, or Stop while recording. */
  shortcutPressed(): void {
    if (this.vocifyCallUp) return;
    switch (this.mode) {
      case "recording":
        return this.stop(false);
      case "stopped":
        return this.resumeRecording();
      case "starting":
        return;
      case "finishing":
        // A recording still being handed over is not interrupted; a line about the ended one is no reason to wait.
        if (!this.noticeUp) return;
        this.endNotice();
        return this.shortcutPressed();
      case "postCall":
        // A new call: the last one's card stays in Vocify.
        this.transition({ kind: "idle" }, false);
        return this.record();
      default:
        return this.record();
    }
  }

  toggle(): void {
    const { mode, expanded } = this.current;
    switch (mode.kind) {
      case "recording":
        return this.transition(mode, !expanded);
      case "idle":
      case "call":
        this.transition(mode, !expanded);
        if (this.current.expanded) this.startCountdown(mode.kind === "idle" ? IDLE_LINGER : CALL_LINGER);
        return;
      case "postCall":
        this.transition(mode, !expanded);
        if (this.current.expanded) this.postCallCountdown();
        return;
      case "finishing":
        // Closing what it says about the ended recording ends it; otherwise it just peeks at where the call is.
        if (this.noticeUp && expanded) return this.endNotice();
        return this.transition(mode, !expanded);
      case "dialConfirm":
        return this.leaveDialConfirm();
      case "dialing":
        return this.transition(mode, !expanded);
      case "phoneCall":
        // A call that never connected is over once its card closes.
        if (mode.failed && expanded) return this.endPhoneCall(false);
        return this.transition(mode, !expanded);
      case "starting":
      case "stopped":
        return;
    }
  }

  collapse(): void {
    // The confirm row is only ever open: closing it is going back to rest.
    if (this.mode === "dialConfirm") this.leaveDialConfirm();
    else if (this.current.mode.kind === "phoneCall" && this.current.mode.failed) this.endPhoneCall(false);
    else if (this.noticeUp) this.endNotice();
    else if (this.current.expanded) this.transition(this.current.mode, false);
  }

  /** Back from the confirm row: to the call offer it was opened from while that app still holds the mic, else to rest. */
  private leaveDialConfirm(): void {
    const caller = this.currentCaller;
    if (caller && !this.callHandled && !this.isListening && !this.isQuiet(caller)) {
      this.transition({ kind: "call", caller: { name: caller.name, icon: caller.icon ?? null } }, false);
    } else {
      this.transition({ kind: "idle" }, false);
    }
  }

  /** The pointer holds a self-closing card open; leaving starts its countdown again from the full length, so the rep who
   * looked at it always gets the whole time back. The hold is capped (HOVER_HOLD_CAP): the leave can be lost (see app.ts's
   * click-through window), and then the card still runs out. */
  pointer(inside: boolean): void {
    const countdown = this.current.countdown;
    if (!countdown || !this.current.expanded) return;
    if (this.mode === "stopped") {
      // Coming back over the stopped card gives the rep the full countdown again to choose (Discard, Resume, Finish).
      // It always keeps running: the pointer resting where Stop was clicked, or staying over it, never holds the memo back.
      if (!inside) this.leftStoppedCard = true;
      else if (this.leftStoppedCard) {
        this.leftStoppedCard = false;
        this.startCountdown(StopGrace.seconds);
      }
      return;
    }
    const now = this.effects.now();
    if (inside && countdown.runningSince !== null) {
      this.stopTimer("autoClose");
      this.start("hoverHold", HOVER_HOLD_CAP, () => this.pointer(false));
      this.set({ countdown: { ...countdown, remaining: countdown.remaining - (now - countdown.runningSince) / 1000, runningSince: null } });
    } else if (!inside && countdown.runningSince === null) {
      this.stopTimer("hoverHold");
      // The rep was looking at it: the full countdown again, not what was left.
      const remaining = countdown.total;
      this.set({ countdown: { ...countdown, remaining, runningSince: now } });
      this.scheduleAutoClose(remaining);
    }
  }

  /**
   * The open after-call card's countdown. A card the rep still has to act on (a call they spoke on, with something to save
   * or check) never closes by itself: it stays until they save, dismiss or close it. A rep's card closed twice while they
   * were unticking a task, and they had to open it again each time (2026-11-20). A call nobody answered offers an optional
   * follow-up only, so its card still closes after the usual wait and waits on the closed island; a saved one goes after 3 s.
   */
  private postCallCountdown(): void {
    const postCall = this.current.postCall;
    if (!postCall) return;
    if ((postCall.stage === "ready" || postCall.stage === "review") && !postCall.noAnswer) {
      this.stopTimer("autoClose");
      this.stopTimer("hoverHold");
      this.set({ countdown: null });
      return;
    }
    this.startCountdown(postCall.stage === "done" && postCallPending(postCall) === 0 ? DONE_LINGER : POST_CALL_LINGER);
  }

  private startCountdown(total: number): void {
    this.set({ countdown: { total, remaining: total, runningSince: this.effects.now() } });
    this.scheduleAutoClose(total);
  }

  private scheduleAutoClose(seconds: number): void {
    this.start("autoClose", seconds, () => {
      if (this.current.countdown === null) return;
      const mode = this.current.mode;
      if (mode.kind === "stopped" && this.grace) {
        this.run(this.grace.onFinish);
      } else if (mode.kind === "postCall" && this.current.postCall?.stage === "done" && postCallPending(this.current.postCall) === 0) {
        this.postCallAction("dismiss", {});
      } else {
        this.collapse();
      }
    });
  }

  /** The dashboard's reading of the last second: the far side played sound, the rep spoke. Any sound restarts the countdown
   * to silence, so a meeting where the others talk and the rep is quiet never ends; the far side's first sound latches
   * `farSideHeard`, which the silence needs. */
  private callActivity(raw: unknown): void {
    if (this.mode !== "recording" || typeof raw !== "object" || raw === null) return;
    const { them, you } = raw as { them?: unknown; you?: unknown };
    if (them === true) this.farSideHeard = true;
    if (them === true || you === true) this.armSilence();
  }

  /** Counts the silence that ends the recording, once the far side has been heard: longer while the call app is on the mic. */
  private armSilence(): void {
    if (this.farSideHeard) this.start("callSilence", this.silenceLimit(), () => this.callWentSilent());
  }

  private silenceLimit(): number {
    const appId = this.recordingCaller?.appId ?? null;
    return appId !== null && holds(this.currentCaller, appId) ? CALL_APP_SILENCE : CALL_END_SILENCE;
  }

  /** The call on the phone stopped playing in its audio session (Windows): its hang-up, with a call app's grace. */
  callAudioEnded(): void {
    if (!this.soundCall || this.mode !== "recording") return;
    this.start("hangUp", this.hangUpGrace, () => {
      if (this.soundCall && this.mode === "recording") this.stop(true);
    });
  }

  /** It played again within the grace: a dropout, not a hang-up. */
  callAudioBack(): void {
    if (this.soundCall) this.stopTimer("hangUp");
  }

  private callWentSilent(): void {
    if (this.mode !== "recording") return;
    // Paused, nothing is measured: the silence says nothing about the call.
    if (this.current.paused) return this.armSilence();
    this.effects.log?.(`recording ended: ${this.silenceLimit()} s of silence on both sides`);
    this.stop(true);
  }

  /** Pauses, says so with Resume, and ends once the grace runs out (see StopGrace). */
  stop(byHangUp: boolean): void {
    if (this.mode !== "recording") return;
    this.stopTimer("hangUp");
    this.stopTimer("callSilence");
    const grace = new StopGrace(byHangUp, this.current.paused);
    this.grace = grace;
    this.leftStoppedCard = false;
    this.run(grace.onStop);
    // Processed at once (Finish when the call ends): the stopped card is not opened, only to close a few milliseconds later
    // (a rep's island flashed open and shut at each hang-up, 2026-11-19).
    this.transition({ kind: "stopped", title: grace.title }, !this.finishOnStop);
    // No step in between: the call is processed now, as if Finish had been pressed (it can still be deleted in Vocify).
    if (this.finishOnStop) return this.finishRecording();
    this.startCountdown(StopGrace.seconds);
  }

  /** Carries on recording the same call, as if Stop never happened. */
  resumeRecording(): void {
    if (this.mode !== "stopped" || !this.grace) return;
    const grace = this.grace;
    this.grace = null;
    this.run(grace.onResume);
    this.transition({ kind: "recording" }, false);
    this.armSilence();
  }

  /** Ending the recording hands it to the dashboard; the memo is written in the background. */
  private run(steps: StopStep[]): void {
    for (const step of steps) {
      switch (step) {
        case "pause":
          this.effects.emit("shell:command", "pause");
          break;
        case "resume":
          this.effects.emit("shell:command", "resume");
          break;
        case "callEnded":
          this.effects.emit("call:ended", {});
          break;
        case "stop":
          this.grace = null;
          this.hide(true);
          this.effects.emit("shell:command", "stop");
          break;
      }
    }
  }

  /** Starts in the background so the call keeps focus; errors bring Vocify forward. Signed out, it opens Vocify to sign in. */
  record(): void {
    const previous = this.current.mode;
    if (this.vocifyCallUp) return;
    // The confirm row offers Record next to Call, as the open island at rest does.
    if (previous.kind !== "idle" && previous.kind !== "call" && previous.kind !== "dialConfirm") return;
    if (!this.current.recorderReady) return this.effects.showMainWindow();
    if (previous.kind === "call") this.recordingCaller = this.shownCaller;
    else this.effects.lookUpCallSource?.(this.currentCaller);
    this.transition({ kind: "starting" }, false);
    this.effects.emit("shell:command", "listen");
    this.start("startTimeout", START_TIMEOUT, () => {
      if (this.mode !== "starting") return;
      this.transition(previous.kind === "dialConfirm" ? { kind: "idle" } : previous, false);
      this.effects.showMainWindow();
    });
  }

  /** The dashboard started recording (`overlay:show`), from the island or from its own button; an answered Vocify call
   * counts from the answer itself, so the transcript view is there before the live session has started. */
  show(): void {
    // Only a call app already holding the mic is the one being handled (until it lets go). A recording that is not a detected
    // call (a Vocify call, a meeting) must not hide the next call app from the island.
    this.callHandled = this.currentCaller !== null;
    if (this.mode !== "recording") this.farSideHeard = false;
    this.stopTimer("startTimeout");
    // The recording took the heard call's sound: it is not let go any more.
    this.stopTimer("soundRelease");
    // The dashboard ends a Vocify call; another app letting go of the mic says nothing about it.
    if (this.vocifyCallUp) this.recordingCaller = null;
    else if (this.current.mode.kind === "call") this.recordingCaller = this.shownCaller;
    // Started from the island's offer: the call it named is the one to follow, even if it already let go of the mic.
    else if (this.mode !== "recording" && this.mode !== "starting") this.recordingCaller = this.currentCaller;
    // The call the rep placed from the island stays as open (or closed) as they had it when it is answered.
    const keepsShape = this.mode === "recording" || (this.mode === "dialing" && this.vocifyCallUp);
    this.transition({ kind: "recording" }, keepsShape && this.current.expanded);
    // The call app let go of the mic while the recording was still starting: nothing else will say so, so the hang-up is watched now.
    if (this.recordingCaller?.appId && !holds(this.currentCaller, this.recordingCaller.appId)) this.watchForHangUp(this.currentCaller);
  }

  /** Ends the stop grace now, without waiting for its line to run out. */
  finishRecording(): void {
    if (this.mode !== "stopped" || !this.grace) return;
    this.run(this.grace.onFinish);
  }

  /** Throws the stopped recording away: the dashboard drops it instead of writing its memo. */
  discardRecording(): void {
    if (this.mode !== "stopped" || !this.grace) return;
    this.grace = null;
    this.hide();
    this.effects.emit("shell:command", "discard");
  }

  /** Back to rest: the last call's update if one is pending, else the mark beside the camera. `finishing`: the recording just ended from the island; wait for its memo instead. */
  hide(finishing = false, reopen = true): void {
    this.stopTimer("startTimeout");
    this.stopTimer("hangUp");
    if ((this.mode === "recording" || this.mode === "stopped") && this.recordingCaller?.appId) {
      // The mic already let go (a hang-up): that call is over. Held still (the rep stopped it by hand): dialers grab it again.
      const seconds = this.currentCaller === null ? QUIET_AFTER_RELEASE : AFTER_CALL_QUIET;
      this.quiet = { appId: this.recordingCaller.appId, until: this.effects.now() + seconds * 1000 };
    }
    this.recordingCaller = null;
    // The call on the phone is over: stop following its sound and audio session.
    if (this.soundCall) this.effects.stopCallSound?.();
    this.soundCall = false;
    this.stopTimer("callSilence");
    this.set({ callContact: null });
    if (finishing) this.finish();
    // The dashboard hides the island as it stops; a finishing one keeps waiting.
    else if (this.mode !== "finishing") this.rest(reopen);
  }

  /** Holds the island on a spinner from the moment the recording ends until its memo is being written, so there is no gap where it looks idle and a new recording could start. */
  private finish(): void {
    // A dashboard that reports the finished calls keeps nothing to wait for: the island is free for the next recording or
    // call at once, and what the ended one still needs shows as a badge and a line (see Background.tsx). The card that was on
    // show is the last call's, which the dashboard has just handed on, so it does not open again.
    if (this.current.background != null) {
      this.stopTimer("autoClose");
      this.set({ finish: null, countdown: null });
      this.transition({ kind: "idle" }, false);
      this.offerWaitingCall();
      return;
    }
    this.finishingAfter = this.current.postCall?.memoId ?? null;
    this.stopTimer("autoClose");
    this.set({ finish: null, countdown: null });
    this.transition({ kind: "finishing" }, false);
    this.start("finishTimeout", FINISH_GIVE_UP, () => {
      if (this.mode !== "finishing") return;
      this.rest();
      this.offerWaitingCall();
    });
  }

  /** A call app that took the mic while the island was held (waiting for a memo, or saying what happened to the ended
   * recording) was ignored then, and nothing reports it again: back at rest, it is offered. */
  private offerWaitingCall(): void {
    if (this.mode === "idle" && this.currentCaller && !this.callHandled && !this.isListening && !this.isQuiet(this.currentCaller)) this.callChanged(this.currentCaller);
  }

  /** The island is saying what happened to the ended recording (not kept, or not finished) rather than waiting for it. */
  private get noticeUp(): boolean {
    const step = this.current.finish?.step;
    return this.mode === "finishing" && (step === "failed" || step === "skipped");
  }

  /** That line goes (its time ran out, the rep closed it, or a call came): back to rest, free for the next call. */
  private endNotice(): void {
    if (!this.noticeUp) return;
    this.stopTimer("finishTimeout");
    this.set({ finish: null });
    this.rest();
    this.offerWaitingCall();
  }

  /** The rep closes the line about the ended recording (the dashboard has already kept what it could). */
  private dismissFinish(): void {
    this.endNotice();
  }

  /** The dashboard says how the ended recording is going. One it did not keep (an unanswered call, nothing transcribed) or
   * could not finish opens the island to say so, for a moment: it goes by itself (the pointer over it holds it, a click
   * closes it) and never holds the next call back. */
  private finishChanged(): void {
    const step = this.current.finish?.step;
    if (step !== "skipped" && step !== "failed") return;
    // A dashboard that keeps the finished calls leaves the island at rest after a recording; what it says about one that was
    // not kept still opens the island for it. A call that could not be written is its job's line, which stays.
    const background = this.current.background;
    const atRest = background != null && this.mode === "idle" && (step === "skipped" || !background.some((job) => job.state === "failed"));
    if (this.mode !== "finishing" && !atRest) return;
    this.stopTimer("finishTimeout");
    this.transition({ kind: "finishing" }, true);
    this.startCountdown(step === "skipped" ? SKIPPED_LINGER : FINISH_FAILED_LINGER);
  }

  /** `reopen` false: a pending card goes back closed (the rep opens it), not open on its own. */
  private rest(reopen = true): void {
    const postCall = this.current.postCall;
    if (postCall) {
      this.lastPostCallStage = postCall.stage;
      const open = reopen && postCall.stage !== "writing";
      this.transition({ kind: "postCall" }, open);
      if (open && postCall.stage !== "applying") this.postCallCountdown();
    } else {
      this.transition({ kind: "idle" }, false);
    }
  }

  /** The type the rep chose while recording; null hands it back to Vocify's proposal. */
  private pickCallType(key: string | null, channel?: LiveChannelKind): void {
    this.proposal.pick(key);
    this.stopTimer("typeNote");
    const live = this.liveType;
    // Picked under the other channel's heading: the call is on that channel from now (the dashboard sends back its types).
    if (live?.channel && channel && !live.channel.fixed && live.channel.selected !== channel) {
      const types = live.channel.groups?.find((group) => group.key === channel)?.options ?? live.options;
      this.liveType = { ...live, options: [...types, ...(live.channel.general ?? [])], channel: { ...live.channel, selected: channel } };
    }
    if (key !== null && this.liveType) this.liveType = { ...this.liveType, selected: key, proposed: false };
    if (this.liveType) this.set({ typeMenu: this.typeMenuView() });
    this.effects.emit("call:type", channel ? { key, channel } : { key });
  }

  /** The mic the rep picked (island or the app's menu); the dashboard remembers it and moves a live recording onto it. */
  pickMic(mic: { id: string; label: string } | null): void {
    const current = this.current.mic;
    this.stopTimer("micNote");
    if (current) this.set({ mic: { ...current, chosen: mic, notice: false } });
    this.effects.emit("mic:choose", mic);
  }

  /** Undo on a change Vocify made: the type before, sent as the rep's own pick, so Vocify proposes no more. */
  private undoCallType(): void {
    const key = this.proposal.undo();
    if (key === null) return;
    this.pickCallType(key);
  }

  /** Whose live help this call gets (null: the company's own). Ticked at once; the dashboard keeps it for the call. */
  private pickProfile(key: string | null): void {
    const live = this.liveType;
    if (!live?.profiles) return;
    const next = key !== null && live.profiles.options.some((option) => option.key === key) ? key : null;
    this.liveType = { ...live, profiles: { ...live.profiles, selected: next } };
    this.set({ typeMenu: this.typeMenuView() });
    this.effects.emit("call:profile", { key: next });
  }

  /** Types by channel: the channel the rep switched to. Shown at once; the dashboard sends back the
   * channel's types (and drops a type of the other channel). A fixed channel never switches. */
  private pickChannel(kind: LiveChannelKind): void {
    const channel = this.liveType?.channel;
    if (!this.liveType || !channel || channel.fixed || channel.selected === kind) return;
    if (!channel.options.some((option) => option.key === kind)) return;
    this.liveType = { ...this.liveType, channel: { ...channel, selected: kind } };
    this.set({ typeMenu: this.typeMenuView() });
    this.effects.emit("call:channel", { kind });
  }

  /** A choice made in the after-call card, sent to the dashboard as it is. */
  private postCallAction(type: string, details: Record<string, unknown>): void {
    this.effects.emit("postcall:action", { ...details, type });
    // These also bring the dashboard forward, like the Swift controller.
    if (type === "review" || type === "openEmail" || type === "openNotes" || type === "notes" || type === "chooseContact") this.effects.showMainWindow();
    // The updated record opens in the browser, never in Vocify's window (only a web link reaches here: see parse).
    if (type === "openCrm" && this.current.postCall?.crmUrl) this.effects.openExternal?.(this.current.postCall.crmUrl);
    // The card closes here, not when the dashboard answers: a page that was signed out, reloaded or closed since the
    // call never answers, and the card would stay on screen with nothing able to close it.
    if (type === "dismiss" && this.current.postCall) {
      this.lastPostCallStage = null;
      this.set({ postCall: null });
      if (this.mode === "postCall") this.transition({ kind: "idle" }, false);
    }
  }

  /** The dashboard moved the call on (written, ready, email drafted...). */
  private postCallChanged(): void {
    switch (this.mode) {
      case "recording":
      case "starting":
      case "call":
      case "stopped":
      case "dialConfirm":
      case "dialing":
        return; // shown once the island is back at rest
      case "finishing": {
        // The card just cleared, or is still the last call's: keep waiting for this one.
        const card = this.current.postCall;
        if (!card || card.memoId === this.finishingAfter) return;
        this.stopTimer("finishTimeout");
        return this.rest();
      }
      case "idle":
        if (this.current.postCall) this.rest();
        return;
      case "postCall": {
        const postCall = this.current.postCall;
        if (!postCall) {
          this.lastPostCallStage = null;
          return this.transition({ kind: "idle" }, false);
        }
        const previous = this.lastPostCallStage;
        this.lastPostCallStage = postCall.stage;
        if (previous === postCall.stage) return; // a row arrived: the card grows in place, a closed island just counts it
        switch (postCall.stage) {
          case "writing":
            // Nothing to decide yet: the closed island's spinner says enough.
            if (this.current.expanded) this.transition({ kind: "postCall" }, false);
            return;
          case "applying":
            this.stopTimer("autoClose");
            this.set({ countdown: null });
            return;
          default:
            return this.rest();
        }
      }
    }
  }

  /* ---------- call detection (from the platform helper) ---------- */

  /** The app now holding the mic, or null when none does. */
  callChanged(caller: Caller | null): void {
    this.currentCaller = caller;
    // Our own call holds the mic: never offer to record it, or anything else, on top of it.
    if (this.vocifyCallUp) {
      if (caller) this.effects.log?.("call offer: not offered (a Vocify call is up)");
      return;
    }
    // What the island says about the ended recording never holds the next call back: the line goes and the call is offered.
    if (caller !== null && this.noticeUp) {
      this.stopTimer("finishTimeout");
      this.set({ finish: null });
      this.rest();
    }
    if (caller !== null && this.mode !== "idle" && this.mode !== "call" && this.mode !== "postCall") this.effects.log?.(`call offer: not offered (island is ${this.mode})`);
    if (caller === null) {
      this.callHandled = false;
      // The app let go of the mic: that call is over, so the same app holding it again is a new call, not the old one's tail.
      if (this.quiet) this.quiet.until = Math.min(this.quiet.until, this.effects.now() + QUIET_AFTER_RELEASE * 1000);
      if (this.mode !== "recording" && this.mode !== "starting" && this.mode !== "stopped") this.effects.emit("call:ended", {});
    }
    switch (this.mode) {
      case "recording":
        return this.watchForHangUp(caller);
      case "phoneCall":
        // The first call app to take the mic while the island waits is the call on the phone.
        if (caller && this.current.mode.kind === "phoneCall" && !this.current.mode.failed) {
          // Where the call is not heard through the PC's sound, the call service taking the mic is the call. Any other app
          // on the mic (WhatsApp sitting on it, a browser) is not: recording then began when Call was pressed.
          const service = this.effects.watchCallSound ? caller : (PHONE_CALL_SERVICES.find((id) => holds(caller, id)) ?? null);
          if (typeof service === "string") this.phoneConnected({ name: "FaceTime", appId: service });
          else if (service) this.phoneConnected(service);
        }
        return;
      case "starting":
      case "stopped":
      case "finishing":
      case "dialing":
        return;
      default: {
        const detected = caller !== null && !this.callHandled && !this.isListening && !this.isQuiet(caller);
        if (caller) this.effects.log?.(`call offer: ${detected ? "offered" : `not offered (${this.callHandled ? "already handled" : this.isListening ? "already recording" : "just recorded"})`}`);
        if (detected && caller) {
          const same = this.current.mode.kind === "call" && this.shownCaller?.appId === caller.appId && this.shownCaller?.name === caller.name;
          if (same) return;
          this.shownCaller = caller;
          this.set({ callContact: null });
          // Drops down once to be noticed, then settles beside the camera.
          this.transition({ kind: "call", caller: { name: caller.name, icon: caller.icon ?? null } }, true);
          this.startCountdown(CALL_LINGER);
          this.effects.lookUpCallContact?.(caller);
        } else if (this.mode === "call") {
          // The offered call went without being recorded: an earlier call's card does not open again in its place, as if it
          // were this one's (2026-11-30: a rep saw the last recorded call's card after calling someone else). It waits closed.
          this.hide(false, false);
        }
      }
    }
  }

  private isQuiet(caller: Caller): boolean {
    return this.quiet !== null && this.effects.now() < this.quiet.until && caller.appId === this.quiet.appId;
  }

  /** Recording a detected call: the call app letting go of the mic ends the recording too. */
  private watchForHangUp(caller: Caller | null): void {
    if (!this.recordingCaller?.appId) return;
    this.stopTimer("hangUp");
    // Its own app letting go is the hang-up, whichever other apps still hold the mic.
    if (holds(caller, this.recordingCaller.appId)) return;
    this.start("hangUp", this.hangUpGrace, () => {
      if (this.mode === "recording" && !holds(this.currentCaller, this.recordingCaller?.appId ?? null)) this.stop(true);
    });
  }

  /* ---------- window-facing ---------- */

  setGeometry(geometry: Geometry): void {
    this.set({ geometry });
  }

  /** `mode` and `expanded` change together; any open countdown and its timer end with the old shape. */
  /** The live assistant's asks and marks go to the dashboard (`livebrain:action`), which owns its state; the open tab stays
   * here too, because the island's height follows it. */
  private liveAction(action: LiveAction): void {
    if (this.mode !== "recording" || !this.current.live) return;
    switch (action.name) {
      case "liveTab":
        if (action.tab !== this.current.liveTab) this.set({ liveTab: action.tab });
        return this.effects.emit("livebrain:action", { type: "tab", tab: action.tab });
      case "liveAsk":
        return this.effects.emit("livebrain:action", { type: action.ask === "respond" ? "responder" : action.ask === "now" ? "preguntar" : "resumen" });
      case "liveTick":
        return this.effects.emit("livebrain:action", { type: action.on ? "tick" : "untick", id: action.id, kind: action.kind });
      case "liveDismiss":
        return this.effects.emit("livebrain:action", { type: "dismiss", id: action.id });
      case "liveRewrite":
        return this.effects.emit("livebrain:action", { type: "rewrite", id: action.id, version: action.version });
      case "liveAskStep":
        return this.effects.emit("livebrain:action", { type: "ask_step", kind: action.kind, id: action.id });
      case "liveRespondTurn":
        return this.effects.emit("livebrain:action", { type: "responder_turn", turn_id: action.turnId });
      case "liveEvent":
        return this.effects.emit("livebrain:action", { type: "event", kind: action.event, ...(action.id ? { id: action.id } : {}) });
    }
  }

  /** Where the island sits (the desktop setting): the window follows it. */
  /** Stop and hang-up finish at once (true) or after the countdown (false). */
  setFinishOnStop(on: boolean): void {
    this.finishOnStop = on;
  }

  setPlacement(placement: "notch" | "side"): void {
    if (placement !== this.current.placement) this.set({ placement });
  }

  /** Where the rep left the pill. */
  setPill(pill: PillSpot): void {
    if (pill.edge !== this.current.pill.edge || pill.at !== this.current.pill.at) this.set({ pill });
  }

  private transition(mode: Mode, expanded: boolean): void {
    this.stopTimer("autoClose");
    this.stopTimer("hoverHold");
    // Every recording starts on its transcript.
    this.set({ mode, expanded, countdown: null, ...(mode.kind !== "recording" && this.current.liveTab !== "transcript" ? { liveTab: "transcript" as const } : {}) });
    // A meeting that came up while a call, a recording or a card held the island is announced once it is back at rest.
    if (mode.kind === "idle" && !expanded) this.meetingChanged();
  }
}
