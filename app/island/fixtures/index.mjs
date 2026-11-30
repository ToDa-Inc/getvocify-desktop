// Island states, one per screen the Mac island can show. `expect` sizes are worked out by hand
// from the Swift rules in IslandGeometry.size, so they check the port rather than repeat it.
import { liveFixtures, liveInteractions, pillDrags, sayFixtures, sayInteractions } from "./live.mjs";
export { pillDrags };

export const NOW = 1_700_000_000_000;

const NOTCH = { notchWidth: 185, barHeight: 32, screenHeight: 982 };
const BAR_ONLY = { notchWidth: 0, barHeight: 30, screenHeight: 900 };

const base = {
  mode: { kind: "idle" },
  expanded: false,
  paused: false,
  recorderReady: true,
  callAudioLost: false,
  transcriptPaused: false,
  micSilent: false,
  callContact: null,
  clock: null,
  levels: { you: 0, them: 0, side: "them", at: NOW },
  turns: [],
  assist: null,
  lastHelp: null,
  typeMenu: null,
  liveHelp: null,
  countdown: null,
  geometry: NOTCH,
  postCall: null,
  finish: null,
  onScreen: null,
  dial: null,
  meeting: null,
  crmBlocked: null,
  keypadOpen: false,
  material: "vibrancy",
  reduceMotion: true,
  softwareDrawn: false,
  language: "es",
  live: null,
  liveTab: "transcript",
};

const clock = (seconds, extra = {}) => ({ startedAt: NOW - seconds * 1000, pausedMs: 0, pausedAt: null, ...extra });

const turns = [
  { id: "t1", you: true, label: null, text: "Hi Marta, thanks for making time today. How is the quarter going?", pending: "" },
  { id: "t2", you: false, label: "Marta Ruiz", text: "Busy, honestly. We are still deciding whether to move the whole team off the old CRM before the summer.", pending: "" },
  { id: "t3", you: true, label: null, text: "That is exactly what I wanted to dig into. What is the main blocker today?", pending: "" },
  { id: "t4", you: false, label: "Marta Ruiz", text: "Mainly price. Pues, también nos preocupa la migración de los datos y quién lo va a hacer.", pending: "" },
  { id: "t5", you: true, label: null, text: "Understood.", pending: "we can cover migration for you and" },
  { id: "t6", you: false, label: "Marta Ruiz", text: "", pending: "and how long would that" },
];

const voiceTurns = [
  { id: "v1", you: true, label: null, text: "Thanks both for joining. Shall we start with how you run sales today?", pending: "" },
  { id: "v2", you: false, label: "Voice 1", voice: 1, starts: [12.4], text: "Sure. We are six reps, all on HubSpot, and most calls happen on Teams.", pending: "" },
  { id: "v3", you: false, label: "Voice 2", voice: 2, starts: [19.8], text: "And I look after the pipeline reviews every Monday, so the notes matter to me.", pending: "" },
  { id: "v4", you: true, label: null, text: "Got it. What happens to the notes after a call today?", pending: "" },
  { id: "v5", you: false, label: "Voice 1", voice: 1, starts: [31.2], text: "", pending: "honestly half of them never get" },
];
const voiceChoices = [{ id: 1, label: "Voice 1" }, { id: 2, label: "Voice 2" }];

const ana = { provider: "hubspot", crmLabel: "HubSpot", name: "Ana Ruiz", phone: "+34600111222", callerId: "+34910000000", state: "callable" };
const ago = (days) => new Date(NOW - days * 24 * 3600 * 1000).toISOString();
const BRIEF = [
  { text: "Proposal still to send", type: "task", at: ago(-2) },
  { text: "Demo with the ops team; asked for pricing for 12 seats", type: "meeting", at: ago(1) },
  { text: "Budget for Q4 confirmed", type: "vocify_conversation", at: ago(9) },
];
// Others at the contact's company (who and when come from what was read).
const ACME = {
  name: "Acme SL",
  latest: { type: "call", at: ago(21), who: "Toni García (CFO)" },
  people: 2,
  lines: [
    { text: "Asked for a demo for the ops team; wants reporting first", type: "call", at: ago(21), who: "Toni García (CFO)" },
    { text: "Renewal of their current tool is in March", type: "note", at: ago(60), who: null },
  ],
};
const dial = (phase, extra = {}) => ({ phase, name: "Ana Ruiz", phone: "+34600111222", answeredAt: null, muted: false, message: null, ...extra });
const inCall = {
  mode: { kind: "recording" },
  expanded: true,
  onScreen: ana,
  liveHelp: true,
  typeMenu: { title: "Llamada en frío", placeholder: false, proposed: true, rows: [] },
  dial: dial("active", { answeredAt: NOW - 65_000 }),
  clock: { startedAt: NOW - 65_000, pausedMs: 0, pausedAt: null },
  assist: { label: "Price", isQuestion: false, drafting: false, bridge: "Fair question.", sayThis: "Most teams make it back in the first month of calls.", thenAsk: "" },
  turns: [
    { id: "c1", you: true, label: null, text: "Hi Ana, it's Dani from Vocify.", pending: "" },
    { id: "c2", you: false, label: "Ana Ruiz", text: "Hi! Yes, I saw your email. How much is it?", pending: "" },
  ],
};

/** The rep picked AirPods, which are not connected: the recording fell back to the system's default (the iPhone). */
const micFellBack = {
  devices: [
    { id: "mac", label: "MacBook Pro Microphone (Built-in)" },
    { id: "iphone", label: "iPhone Microphone (Continuity)" },
  ],
  defaultLabel: "iPhone Microphone (Continuity)",
  chosen: { id: "airpods", label: "AirPods Pro (Bluetooth)" },
  inUse: "iPhone Microphone (Continuity)",
  notice: true,
};

const typeMenu = {
  title: "Discovery call",
  placeholder: false,
  proposed: true,
  rows: [
    { key: "discovery", label: "Discovery call", checked: true },
    { key: "demo", label: "Demo", checked: false },
    { key: "follow_up", label: "Follow-up", checked: false },
    { key: "internal", label: "Internal", checked: false },
  ],
};

// Types by channel: the same menu says the channel first (Spanish labels, as the dashboard sends them).
const channelTypeMenu = {
  title: "Llamada en frío",
  placeholder: false,
  proposed: true,
  rows: [
    { key: "cold", label: "Llamada en frío", checked: true },
    { key: "inbound_lead", label: "Lead inbound", checked: false },
    { key: "internal", label: "Interna", checked: false },
  ],
  channel: {
    title: "Llamada",
    rows: [
      { key: "call", label: "Llamada", checked: true },
      { key: "meeting", label: "Reunión", checked: false },
    ],
  },
};

// The same, with both channels' types in one list under two headings (a type of both is under both), Interna once.
const groupedTypeMenu = {
  ...channelTypeMenu,
  channel: {
    ...channelTypeMenu.channel,
    groups: [
      { key: "call", label: "Llamadas", rows: [{ key: "cold", label: "Llamada en frío", checked: true }, { key: "negotiation", label: "Propuesta y negociación", checked: false }] },
      { key: "meeting", label: "Reuniones", rows: [{ key: "demo", label: "Demo", checked: false }, { key: "negotiation", label: "Propuesta y negociación", checked: false }, { key: "operations", label: "Operaciones", checked: false }] },
    ],
    general: [{ key: "internal", label: "Interna", checked: false }],
  },
};

const postCall = (stage, extra = {}) => ({
  stage, memoId: "memo-1", contactName: "Marta Ruiz", changes: [], canApprove: false, applied: null, undoUntil: null, note: null,
  email: null, meeting: null, notes: false, summary: null, crm: "HubSpot", offerStopEmails: false, type: null, crmUrl: null, noAnswer: false, noAnswerLogged: false, savedOn: [], dealCreatable: false,
  contactId: "c-marta", contacts: [], contactSearch: null, ...extra,
});

// Who the call may have been with (the preview's candidates), and what a search in the picker found.
const CONTACTS = [
  { id: "c-marta", name: "Marta Ruiz", detail: "Acme Logistics" },
  { id: "c-matias", name: "Matias Trujillo", detail: "mtrujillo@involvegbi.es" },
  { id: "c-noel", name: "Noel Garcia", detail: "LYN" },
];
const NO_CONTACT = { contactId: null, contactName: "Noel", canApprove: false, contacts: CONTACTS.slice(1) };

const SAVED_ON = [{ kind: "deal", name: "Acme renewal 2027" }, { kind: "company", name: "Acme Logistics" }, { kind: "contact", name: "Marta Ruiz" }];

const postCallTasks = [
  { key: "task:next_step_task_0", label: "Next Step (Task)", object: "other", from: null, to: "Llamada con Marta: confirmar el presupuesto", value: "Llamada con Marta: confirmar el presupuesto", options: [], multiple: false, editable: false, check: false, when: "Tue 20 Oct, 18:30", whenSuggested: false, dueAt: "2026-10-20T18:30:00+02:00" },
  { key: "task:next_step_task_1", label: "Next Step 2 (Task)", object: "other", from: null, to: "Enviar la propuesta", value: "Enviar la propuesta", options: [], multiple: false, editable: false, check: false, when: "Sat 17 Oct, 09:00", whenSuggested: true, dueAt: "2026-10-17T09:00:00+02:00" },
];

const leadStatusToPick = { key: "contacts:hs_lead_status", label: "Lead Status", object: "contact", from: null, to: "Choose", value: "", options: [{ value: "NEW", label: "New" }, { value: "ATTEMPTED_TO_CONTACT", label: "Attempted to contact" }, { value: "CONNECTED", label: "Connected" }], multiple: false, editable: false, check: false, pending: true, when: null, whenSuggested: false, dueAt: null };

// As the app's parser hands them over: a field that is not a task has no day (`when` null), never undefined.
const postCallChanges = [
  {
    key: "contact:title",
    label: "Title",
    object: "contact",
    from: "Manager",
    to: "Director of Sales",
    value: "director",
    options: [
      { value: "director", label: "Director" },
      { value: "manager", label: "Manager" },
      { value: "individual_contributor", label: "Individual Contributor" },
    ],
    multiple: false,
    check: false,
  },
  {
    key: "contact:interests",
    label: "Interests",
    object: "contact",
    from: null,
    to: "CRM;Sales automation",
    value: "CRM;Sales automation",
    options: [
      { value: "crm", label: "CRM" },
      { value: "sales_automation", label: "Sales automation" },
      { value: "analytics", label: "Analytics" },
      { value: "reporting", label: "Reporting" },
    ],
    multiple: true,
    check: false,
  },
  {
    key: "contact:needs_review",
    label: "Something unclear",
    object: "contact",
    from: null,
    to: "Budget approval pending",
    value: "Budget approval pending",
    options: [],
    multiple: false,
    check: true,
  },
  {
    key: "company:industry",
    label: "Industry",
    object: "company",
    from: "Manufacturing",
    to: "Software",
    value: "Software",
    options: [],
    multiple: false,
    check: false,
  },
  {
    key: "deal:stage",
    label: "Stage",
    object: "deal",
    from: "Qualification",
    to: "Needs Analysis",
    value: "Needs Analysis",
    options: [],
    multiple: false,
    check: false,
  },
].map((change) => ({ when: null, whenSuggested: false, dueAt: null, ...change }));

const answer = {
  label: "Price objection",
  isQuestion: false,
  drafting: false,
  bridge: "That is a fair concern, let me put it in context.",
  sayThis: "Most teams recover the cost in the first quarter because reps stop doing manual CRM updates. Want me to show the numbers for a team your size?",
  thenAsk: "How many reps would use it?",
};

export const fixtures = [
  // idle
  { name: "idle-closed", state: {}, expect: { width: 257, height: 32 } },
  { name: "idle-closed-bar-only", state: { geometry: BAR_ONLY }, expect: { width: 84, height: 30 } },
  { name: "idle-open", state: { expanded: true }, expect: { width: 380, height: 88 } },
  { name: "idle-open-signed-out", state: { expanded: true, recorderReady: false }, expect: { width: 380, height: 88 } },
  { name: "idle-open-opaque-material", state: { expanded: true, material: "opaque" }, expect: { width: 380, height: 88 } },
  // call detected
  { name: "call-closed", state: { mode: { kind: "call", caller: { name: "Zoom" } } }, expect: { width: 277, height: 32 } },
  { name: "call-open-contact", state: { mode: { kind: "call", caller: { name: "Google Chrome" } }, expanded: true, callContact: "Marta Ruiz · Acme Logistics" }, expect: { width: 380, height: 88 } },
  { name: "call-open-app-only", state: { mode: { kind: "call", caller: { name: "Zoom" } }, expanded: true }, expect: { width: 380, height: 88 } },
  { name: "call-open-signed-out", state: { mode: { kind: "call", caller: { name: "Zoom" } }, expanded: true, recorderReady: false }, expect: { width: 380, height: 88 } },
  // starting
  { name: "starting", state: { mode: { kind: "starting" } }, expect: { width: 277, height: 32 } },
  { name: "starting-no-notch", state: { mode: { kind: "starting" }, geometry: BAR_ONLY }, expect: { width: 104, height: 30 } },
  // recording closed
  { name: "recording-closed", state: { mode: { kind: "recording" }, clock: clock(754), levels: { you: 0.5, them: 0, side: "you", at: NOW } }, expect: { width: 349, height: 32 } },
  { name: "recording-closed-hour", state: { mode: { kind: "recording" }, clock: clock(3725), levels: { you: 0, them: 0.6, side: "them", at: NOW } }, expect: { width: 349, height: 32 } },
  { name: "recording-closed-help-ready", state: { mode: { kind: "recording" }, clock: clock(300), assist: answer, levels: { you: 0, them: 0.4, side: "them", at: NOW } }, expect: { width: 349, height: 32 } },
  { name: "recording-closed-audio-lost", state: { mode: { kind: "recording" }, clock: clock(95), callAudioLost: true, levels: { you: 0.3, them: 0, side: "you", at: NOW } }, expect: { width: 349, height: 32 } },
  // Saved on nothing: after a few seconds (a page read at Record may still name them), and never with a contact or a deal.
  { name: "recording-closed-unlinked", state: { mode: { kind: "recording" }, clock: clock(95), recordingContact: { id: null, record: false, contacts: [], search: null }, levels: { you: 0.3, them: 0, side: "you", at: NOW } }, expect: { width: 349, height: 32, warn: "Sin contacto ni deal" } },
  { name: "recording-closed-unlinked-early", state: { mode: { kind: "recording" }, clock: clock(2), recordingContact: { id: null, record: false, contacts: [], search: null }, levels: { you: 0.3, them: 0, side: "you", at: NOW } }, expect: { width: 349, height: 32, warn: null } },
  { name: "recording-closed-on-deal", state: { mode: { kind: "recording" }, clock: clock(95), recordingContact: { id: null, record: true, contacts: [], search: null }, levels: { you: 0.3, them: 0, side: "you", at: NOW } }, expect: { width: 349, height: 32, warn: null } },
  { name: "recording-closed-audio-lost-unlinked", state: { mode: { kind: "recording" }, clock: clock(95), callAudioLost: true, recordingContact: { id: null, record: false, contacts: [], search: null }, levels: { you: 0.3, them: 0, side: "you", at: NOW } }, expect: { width: 349, height: 32, warn: "Can't hear the call" } },
  { name: "recording-closed-paused", state: { mode: { kind: "recording" }, clock: clock(412, { pausedAt: NOW }), paused: true }, expect: { width: 349, height: 32 } },
  { name: "recording-closed-bar-only", state: { geometry: BAR_ONLY, mode: { kind: "recording" }, clock: clock(754), levels: { you: 0.5, them: 0, side: "you", at: NOW } }, expect: { width: 176, height: 30 } },
  // recording open
  { name: "recording-open-empty", state: { mode: { kind: "recording" }, expanded: true, clock: clock(3) }, expect: { width: 460, height: 400 } },
  { name: "recording-open-conversation", state: { mode: { kind: "recording" }, expanded: true, clock: clock(754), turns, typeMenu, liveHelp: true, levels: { you: 0, them: 0.5, side: "them", at: NOW } }, expect: { width: 460, height: 400 } },
  { name: "recording-open-help-answer", state: { mode: { kind: "recording" }, expanded: true, clock: clock(754), turns, typeMenu, liveHelp: true, assist: answer }, expect: { width: 460, height: 400 } },
  { name: "recording-open-help-drafting", state: { mode: { kind: "recording" }, expanded: true, clock: clock(754), turns, typeMenu, liveHelp: true, assist: { ...answer, drafting: true, sayThis: "" } }, expect: { width: 460, height: 400 } },
  { name: "recording-open-help-earlier", state: { mode: { kind: "recording" }, expanded: true, clock: clock(754), turns, typeMenu, liveHelp: true, lastHelp: answer }, expect: { width: 460, height: 400 } },
  { name: "recording-open-help-off", state: { mode: { kind: "recording" }, expanded: true, clock: clock(754), turns, typeMenu, liveHelp: false }, expect: { width: 460, height: 400 } },
  { name: "recording-open-type-list", state: { mode: { kind: "recording" }, expanded: true, clock: clock(754), turns, typeMenu, liveHelp: true }, steps: [".type-tag-button"], expect: { width: 460, height: 400 } },
  // A type Vocify just set or changed: the tag grows into one line for 4 s (here at rest, as with reduced motion).
  { name: "recording-open-type-propose", state: { mode: { kind: "recording" }, expanded: true, clock: clock(754), turns, typeMenu: { ...channelTypeMenu, title: "Demo y cierre", note: { id: 1, kind: "propose", label: "Demo y cierre" } }, liveHelp: true }, expect: { width: 460, height: 400 } },
  { name: "recording-open-type-change", state: { mode: { kind: "recording" }, expanded: true, clock: clock(754), turns, typeMenu: { ...channelTypeMenu, title: "Demo y cierre", note: { id: 2, kind: "change", label: "Demo y cierre" } }, liveHelp: true }, expect: { width: 460, height: 400 } },
  { name: "recording-open-type-change-long", state: { mode: { kind: "recording" }, expanded: true, clock: clock(754), turns, typeMenu: { ...channelTypeMenu, title: "Llamada de seguimiento con decisor", note: { id: 3, kind: "change", label: "Llamada de seguimiento con decisor" } }, liveHelp: true }, expect: { width: 460, height: 400 } },
  { name: "recording-open-type-propose-en", state: { mode: { kind: "recording" }, expanded: true, clock: clock(754), turns, language: "en", typeMenu: { ...typeMenu, title: "Discovery call", note: { id: 4, kind: "propose", label: "Discovery call" } }, liveHelp: true }, expect: { width: 460, height: 400 } },
  { name: "recording-open-type-groups", state: { mode: { kind: "recording" }, expanded: true, clock: clock(754), turns, typeMenu: groupedTypeMenu, liveHelp: true }, steps: [".type-tag-button"], expect: { width: 460, height: 400 } },
  { name: "recording-open-channel", state: { mode: { kind: "recording" }, expanded: true, clock: clock(754), turns, typeMenu: channelTypeMenu, liveHelp: true }, expect: { width: 460, height: 400 } },
  { name: "recording-open-channel-list", state: { mode: { kind: "recording" }, expanded: true, clock: clock(754), turns, typeMenu: channelTypeMenu, liveHelp: true }, steps: [".type-tag-button"], expect: { width: 460, height: 400 } },
  { name: "recording-open-channel-no-type", state: { mode: { kind: "recording" }, expanded: true, clock: clock(754), turns, typeMenu: { ...channelTypeMenu, title: "Type", placeholder: true, proposed: false, channel: { title: "Reunión", rows: [{ key: "call", label: "Llamada", checked: false }, { key: "meeting", label: "Reunión", checked: true }] } }, liveHelp: true }, expect: { width: 460, height: 400 } },
  { name: "recording-open-voices", state: { mode: { kind: "recording" }, expanded: true, clock: clock(40), turns: voiceTurns, voices: voiceChoices, typeMenu, liveHelp: true }, expect: { width: 460, height: 400 } },
  { name: "recording-open-voices-menu", state: { mode: { kind: "recording" }, expanded: true, clock: clock(40), turns: voiceTurns, voices: voiceChoices, people: ["Laura Gómez", "Pablo Ruiz"], typeMenu, liveHelp: true }, steps: [".voice-label"], expect: { width: 460, height: 400 } },
  { name: "recording-open-voices-menu-es", state: { mode: { kind: "recording" }, expanded: true, clock: clock(40), language: "es", turns: voiceTurns.map((turn) => (turn.voice ? { ...turn, label: `Voz ${turn.voice}` } : turn)), voices: voiceChoices.map((voice) => ({ ...voice, label: `Voz ${voice.id}` })), people: ["Toni Mora", "Arnau González", "Javier Ramírez"], typeMenu: channelTypeMenu, liveHelp: true }, steps: [".voice-label"], expect: { width: 460, height: 400 } },
  { name: "recording-open-audio-lost", state: { mode: { kind: "recording" }, expanded: true, clock: clock(95), turns: turns.slice(0, 2), typeMenu, liveHelp: true, callAudioLost: true }, expect: { width: 460, height: 400 } },
  { name: "recording-open-transcript-paused", state: { mode: { kind: "recording" }, expanded: true, clock: clock(95), turns: turns.slice(0, 2), typeMenu, liveHelp: true, transcriptPaused: true }, expect: { width: 460, height: 400 } },
  // Which mic records the rep: Chromium's names for the mics, as the dashboard reports them.
  { name: "recording-open-mic-notice", state: { mode: { kind: "recording" }, expanded: true, clock: clock(12), turns: turns.slice(0, 2), typeMenu, liveHelp: true, mic: micFellBack }, expect: { width: 460, height: 400 } },
  { name: "recording-open-mic-list", state: { mode: { kind: "recording" }, expanded: true, clock: clock(12), turns: turns.slice(0, 2), typeMenu, liveHelp: true, mic: micFellBack }, steps: [".mic-line .type-tag-button"], expect: { width: 460, height: 400 } },
  { name: "recording-open-mic-silent", state: { mode: { kind: "recording" }, expanded: true, clock: clock(95), turns: turns.slice(0, 2), typeMenu, liveHelp: true, micSilent: true, mic: { ...micFellBack, notice: false } }, expect: { width: 460, height: 400 } },
  { name: "recording-open-paused", state: { mode: { kind: "recording" }, expanded: true, clock: clock(412, { pausedAt: NOW }), paused: true, turns: turns.slice(0, 4), typeMenu, liveHelp: true }, expect: { width: 460, height: 400 } },
  { name: "recording-open-bar-only", state: { geometry: BAR_ONLY, mode: { kind: "recording" }, expanded: true, clock: clock(754), turns, typeMenu, liveHelp: true, material: "opaque" }, expect: { width: 460, height: 400 } },
  // stopped
  { name: "stopped-open-manual", state: { mode: { kind: "stopped", title: "Recording stopped" }, expanded: true, clock: clock(754, { pausedAt: NOW }), countdown: { total: 5, remaining: 3, runningSince: null } }, expect: { width: 380, height: 88 } },
  { name: "stopped-open-hangup", state: { mode: { kind: "stopped", title: "Call ended" }, expanded: true, clock: clock(1810, { pausedAt: NOW }) }, expect: { width: 380, height: 88 } },
  // finishing: the recording ended, the memo is not being written yet
  { name: "finishing-closed", state: { mode: { kind: "finishing" } }, expect: { width: 277, height: 32 } },
  { name: "finishing-open-stopping", state: { mode: { kind: "finishing" }, expanded: true, finish: { step: "stopping", message: null } }, expect: { width: 380, height: 88 } },
  { name: "finishing-open-uploading", state: { mode: { kind: "finishing" }, expanded: true, finish: { step: "uploading", message: null } }, expect: { width: 380, height: 88 } },
  { name: "finishing-open-failed", state: { mode: { kind: "finishing" }, expanded: true, finish: { step: "failed", message: "Nothing was heard, so there is no call to write up. Your recording is kept in Vocify." } }, expect: { width: 380, height: 88 } },
  { name: "finishing-closed-failed", state: { mode: { kind: "finishing" }, finish: { step: "failed", message: "Couldn't send the call" } }, expect: { width: 277, height: 32 } },
  // post-call (closed only in previous slice)
  { name: "postcall-closed-writing", state: { mode: { kind: "postCall" }, postCall: postCall("writing") }, expect: { width: 277, height: 32 } },
  { name: "postcall-closed-ready-3", state: { mode: { kind: "postCall" }, postCall: postCall("ready", { email: { state: "ready", to: "marta@acme.com", subject: "Next steps", preview: "Hi Marta, thanks for the time today" }, meeting: { state: "pending", when: "Thursday 10:00" } }) }, expect: { width: 277, height: 32 } },
  { name: "postcall-closed-done", state: { mode: { kind: "postCall" }, postCall: postCall("done", { applied: 4 }) }, expect: { width: 277, height: 32 } },
  // post-call open
  { name: "postcall-open-writing", state: { mode: { kind: "postCall" }, expanded: true, postCall: postCall("writing") }, expect: { width: 420, height: 200 }, fit: true },
  { name: "postcall-open-ready", state: { mode: { kind: "postCall" }, expanded: true, postCall: postCall("ready", { changes: postCallChanges.slice(0, 4), canApprove: true }) }, expect: { width: 420, height: 380 }, fit: true },
  // At the side of the screen the after-call card is narrow (300 + 40), not the notch's wide bar.
  { name: "side-postcall-open", side: true, state: { mode: { kind: "postCall" }, expanded: true, placement: "side", postCall: postCall("ready", { changes: postCallChanges.slice(0, 4), canApprove: true }) }, expect: { width: 1000, height: 720 } },
  { name: "side-call-open", side: true, state: { mode: { kind: "call", caller: { name: "Zoom" } }, expanded: true, placement: "side" }, expect: { width: 1000, height: 720, side: { strip: { width: 40, height: 148, edge: "right", gap: 12 }, open: false, view: false, marker: false, panel: null, inside: null, glyph: true, action: "record-dot" } } },
  { name: "side-call-open-hover", side: true, hover: ".pill-record .record-dot", state: { mode: { kind: "call", caller: { name: "Zoom" } }, expanded: true, placement: "side" }, expect: { width: 1000, height: 720, side: { strip: { width: 40, height: 148, edge: "right", gap: 12 }, open: false, view: false, marker: false, panel: null, inside: null, glyph: true, action: "record-dot" } } },
  { name: "postcall-open-tasks", state: { mode: { kind: "postCall" }, expanded: true, postCall: postCall("ready", { changes: postCallTasks, canApprove: true }) }, expect: { width: 420 }, fit: true },
  // The finished calls the dashboard is still on (Background.tsx): a spinner / the count on the closed island, one line under the open one, a badge beside the clock in a recording.
  { name: "background-idle-closed-working", state: { mode: { kind: "idle" }, background: [{ id: "d1", name: "Marta Ruiz", state: "working" }] }, expect: { width: 257, height: 32 } },
  { name: "background-idle-closed-needs", state: { mode: { kind: "idle" }, background: [{ id: "d1", name: "Marta Ruiz", state: "needs" }, { id: "d2", name: "Ana Ruiz", state: "working" }] }, expect: { width: 257, height: 32 } },
  { name: "background-idle-open-working", state: { mode: { kind: "idle" }, expanded: true, background: [{ id: "d1", name: "Marta Ruiz", state: "working" }] }, expect: { width: 380, height: 120 } },
  { name: "background-idle-open-needs-more", state: { mode: { kind: "idle" }, expanded: true, background: [{ id: "d1", name: "Ana Ruiz", state: "working" }, { id: "d2", name: "Marta Ruiz", state: "needs" }, { id: "d3", name: "Toni García", state: "followup" }] }, expect: { width: 380, height: 120 } },
  { name: "background-idle-open-failed", state: { mode: { kind: "idle" }, expanded: true, background: [{ id: "d1", name: "Marta Ruiz", state: "failed" }] }, expect: { width: 380, height: 120 } },
  { name: "background-idle-open-two-working", state: { mode: { kind: "idle" }, expanded: true, background: [{ id: "d1", name: "Ana Ruiz", state: "working" }, { id: "d2", name: "Marta Ruiz", state: "working" }] }, expect: { width: 380, height: 120 } },
  { name: "background-idle-open-two-needs-list", state: { mode: { kind: "idle" }, expanded: true, background: [{ id: "d1", name: "Ana Ruiz", state: "needs" }, { id: "d2", name: "Marta Ruiz", state: "needs" }] }, expect: { width: 380, height: 120 } },
  { name: "background-confirm-needs", state: { mode: { kind: "dialConfirm" }, expanded: true, onScreen: ana, background: [{ id: "d1", name: "Marta Ruiz", state: "needs" }] }, expect: { width: 380, height: 120 } },
  { name: "background-recording-badge", state: { ...inCall, background: [{ id: "d1", name: "Marta Ruiz", state: "needs" }] }, expect: { width: 460, height: 400 } },
  { name: "background-recording-list", state: { ...inCall, background: [{ id: "d1", name: "Marta Ruiz", state: "needs" }, { id: "d2", name: "Ana Ruiz", state: "failed" }] }, expect: { width: 460, height: 400 } },
  { name: "postcall-open-noanswer", state: { mode: { kind: "postCall" }, expanded: true, postCall: postCall("ready", { noAnswer: true, canApprove: true, changes: [leadStatusToPick] }) }, expect: { width: 420 }, fit: true },
  // A call Vocify placed is in the CRM as no answer already, and the card says so; one recorded from another app is not.
  { name: "postcall-open-noanswer-logged", state: { mode: { kind: "postCall" }, expanded: true, postCall: postCall("ready", { noAnswer: true, noAnswerLogged: true, canApprove: true, changes: [] }) }, expect: { width: 420 }, fit: true },
  // no answer and nothing to pick (Pipedrive): the card stays for a follow-up task on the day the rep picks
  { name: "postcall-open-noanswer-task", state: { mode: { kind: "postCall" }, expanded: true, postCall: postCall("ready", { noAnswer: true, canApprove: true, changes: [] }) }, expect: { width: 420 }, fit: true, steps: [".task-open"] },
  // "Add note" beside "Add task" opens the call's note
  { name: "postcall-open-add-note", state: { mode: { kind: "postCall" }, expanded: true, postCall: postCall("ready", { changes: postCallTasks, canApprove: true, summary: "Quiere precio para 5 vehículos.", notes: true }) }, expect: { width: 420 }, fit: true, steps: [".task-actions .task-open + .task-open"] },
  { name: "postcall-open-tasks-date-open", state: { mode: { kind: "postCall" }, expanded: true, postCall: postCall("ready", { changes: postCallTasks, canApprove: true }) }, expect: { width: 420 }, fit: true, steps: [".task-when"] },
  { name: "postcall-open-add-task", state: { mode: { kind: "postCall" }, expanded: true, postCall: postCall("ready", { changes: postCallTasks, canApprove: true }) }, expect: { width: 420 }, fit: true, steps: [".task-open"] },
  // where the call is saved: deal, company and contact as chips; the group labels name their record
  { name: "postcall-open-saved-on", state: { mode: { kind: "postCall" }, expanded: true, postCall: postCall("ready", { changes: postCallChanges, canApprove: true, savedOn: SAVED_ON }) }, expect: { width: 420 }, fit: true },
  // the rep leaves the deal out of this call: its changes go quiet and are not written
  { name: "postcall-open-saved-on-deal-off", state: { mode: { kind: "postCall" }, expanded: true, postCall: postCall("ready", { changes: postCallChanges, canApprove: true, savedOn: SAVED_ON }) }, expect: { width: 420 }, fit: true, steps: [".saved-chip"] },
  // a company that works by contact only: one chip, which can't be switched off
  { name: "postcall-open-saved-on-contact", state: { mode: { kind: "postCall" }, expanded: true, postCall: postCall("ready", { changes: postCallChanges.slice(0, 2), canApprove: true, savedOn: [SAVED_ON[2]] }) }, expect: { width: 420 }, fit: true },
  // a call without a deal where the company creates them: "+ New deal" is offered, off until ticked
  { name: "postcall-open-new-deal", state: { mode: { kind: "postCall" }, expanded: true, postCall: postCall("ready", { changes: [leadStatusToPick], canApprove: true, savedOn: SAVED_ON.slice(1), dealCreatable: true, summary: "Llamada en frío.", notes: true, email: { state: "ready", to: "j@acme.com", subject: "Hola", preview: "Hola" } }) }, expect: { width: 420 }, fit: true },
  { name: "postcall-open-new-deal-on", state: { mode: { kind: "postCall" }, expanded: true, postCall: postCall("ready", { changes: postCallChanges.slice(0, 2), canApprove: true, savedOn: [SAVED_ON[2]], dealCreatable: true }) }, expect: { width: 420 }, fit: true, steps: [".saved-chip[data-offer]"] },
  // nothing to change on the record, but the call has its note: it can still be saved
  // Who the call is saved on is picked in the card: the name in the title opens the people Vocify found, and a search.
  { name: "postcall-open-contact-picker", state: { mode: { kind: "postCall" }, expanded: true, postCall: postCall("ready", { changes: postCallChanges.slice(0, 2), canApprove: true, contacts: CONTACTS }) }, expect: { width: 420, menuInside: true }, fit: true, steps: [".postcall-contact"] },
  { name: "postcall-open-contact-search", state: { mode: { kind: "postCall" }, expanded: true, postCall: postCall("ready", { changes: postCallChanges.slice(0, 2), canApprove: true, contacts: CONTACTS, contactSearch: { query: "Lucia", results: [{ id: "c-lucia", name: "Lucía Pérez", detail: "Transportes Pérez" }], busy: false } }) }, expect: { width: 420, menuInside: true }, fit: true, steps: [".postcall-contact"] },
  // No contact on the call: the card asks who it was with and picks them here, fields or none.
  { name: "postcall-open-no-contact", state: { mode: { kind: "postCall" }, expanded: true, postCall: postCall("ready", { ...NO_CONTACT, changes: postCallChanges.slice(0, 2) }) }, expect: { width: 420 }, fit: true },
  { name: "postcall-open-no-contact-no-fields", state: { mode: { kind: "postCall" }, expanded: true, postCall: postCall("ready", { ...NO_CONTACT, summary: "Revisamos el presupuesto con Noel.", notes: true }) }, expect: { width: 420 }, fit: true },
  { name: "postcall-open-no-contact-picker", state: { mode: { kind: "postCall" }, expanded: true, postCall: postCall("ready", { ...NO_CONTACT, summary: "Revisamos el presupuesto con Noel.", notes: true }) }, expect: { width: 420, menuInside: true }, fit: true, steps: [".postcall-actions .primary-action"] },
  { name: "postcall-open-note-only", state: { mode: { kind: "postCall" }, expanded: true, postCall: postCall("ready", { changes: [], canApprove: true, savedOn: [SAVED_ON[0]], summary: "Revisamos el presupuesto con Marta.", notes: true }) }, expect: { width: 420 }, fit: true },
  { name: "postcall-open-ready-all-changes", state: { mode: { kind: "postCall" }, expanded: true, postCall: postCall("ready", { changes: postCallChanges, canApprove: true }) }, expect: { width: 420, height: 450 }, fit: true },
  { name: "postcall-open-applying", state: { mode: { kind: "postCall" }, expanded: true, postCall: postCall("applying", { undoUntil: NOW + 3500 }) }, expect: { width: 420, height: 200 }, fit: true },
  { name: "postcall-open-done", state: { mode: { kind: "postCall" }, expanded: true, postCall: postCall("done", { applied: 4 }) }, expect: { width: 420, height: 200 }, fit: true },
  { name: "postcall-open-review", state: { mode: { kind: "postCall" }, expanded: true, postCall: postCall("review") }, expect: { width: 420, height: 200 }, fit: true },
  { name: "postcall-open-internal", state: { mode: { kind: "postCall" }, expanded: true, postCall: postCall("internal") }, expect: { width: 420, height: 200 }, fit: true },
  { name: "postcall-open-type-open", state: { mode: { kind: "postCall" }, expanded: true, postCall: postCall("ready", { changes: postCallChanges.slice(0, 2), canApprove: true, type: { key: "discovery", label: "Discovery call", options: [{ key: "discovery", label: "Discovery call" }, { key: "demo", label: "Demo" }, { key: "follow_up", label: "Follow-up" }] } }) }, expect: { width: 420 }, fit: true, steps: [".type-tag"] },
  { name: "postcall-open-option-open", state: { mode: { kind: "postCall" }, expanded: true, postCall: postCall("ready", { changes: postCallChanges.slice(0, 2), canApprove: true }) }, expect: { width: 420 }, fit: true, steps: [".change-row .change-value"] },
  { name: "postcall-open-email-ready", state: { mode: { kind: "postCall" }, expanded: true, postCall: postCall("ready", { changes: postCallChanges.slice(0, 2), canApprove: true, email: { state: "ready", to: "marta@acme.com", subject: "Next steps", preview: "Hi Marta, thanks for the time today. Let's move forward with the pilot." } }) }, expect: { width: 420 }, fit: true, steps: [".postcall-tab:nth-child(2)"] },
  { name: "postcall-open-email-writing", state: { mode: { kind: "postCall" }, expanded: true, postCall: postCall("ready", { changes: postCallChanges.slice(0, 2), canApprove: true, email: { state: "writing", to: "marta@acme.com", subject: null, preview: null } }) }, expect: { width: 420 }, fit: true, steps: [".postcall-tab:nth-child(2)"] },
  { name: "postcall-open-opaque", state: { material: "opaque", mode: { kind: "postCall" }, expanded: true, postCall: postCall("ready", { changes: postCallChanges.slice(0, 3), canApprove: true, email: { state: "ready", to: "marta@acme.com", subject: "Next steps", preview: "Hi Marta" } }) }, expect: { width: 420 }, fit: true },
  { name: "postcall-open-email-skipped", state: { mode: { kind: "postCall" }, expanded: true, postCall: postCall("ready", { changes: postCallChanges.slice(0, 2), canApprove: true, email: { state: "skipped", to: null, subject: null, preview: null } }) }, expect: { width: 420 }, fit: true, steps: [".postcall-tab:nth-child(2)"] },
  { name: "postcall-open-email-sent", state: { mode: { kind: "postCall" }, expanded: true, postCall: postCall("ready", { changes: postCallChanges.slice(0, 2), canApprove: true, email: { state: "sent", to: null, subject: null, preview: null } }) }, expect: { width: 420 }, fit: true, steps: [".postcall-tab:nth-child(2)"] },
  { name: "postcall-open-meeting-added", state: { mode: { kind: "postCall" }, expanded: true, postCall: postCall("ready", { changes: postCallChanges.slice(0, 2), canApprove: true, meeting: { state: "added", when: "Thursday 10:00" } }) }, expect: { width: 420 }, fit: true },
  { name: "postcall-open-meeting-check", state: { mode: { kind: "postCall" }, expanded: true, postCall: postCall("ready", { changes: postCallChanges.slice(0, 2), canApprove: true, meeting: { state: "check", when: "Thursday 10:00" } }) }, expect: { width: 420 }, fit: true },
  { name: "postcall-open-notes-tab", state: { mode: { kind: "postCall" }, expanded: true, postCall: postCall("ready", { changes: postCallChanges.slice(0, 2), canApprove: true, summary: "Discussed CRM migration timeline. Team concerned about data migration and costs. Marta interested in pilot next quarter.", notes: true }) }, expect: { width: 420 }, fit: true, steps: [".postcall-tab:nth-child(2)"] },
  // every change is ticked, the one Vocify was less sure of included
  { name: "postcall-open-all-ticked", state: { mode: { kind: "postCall" }, expanded: true, postCall: postCall("ready", { changes: postCallChanges, canApprove: true }) }, expect: { width: 420, ticked: 5, saveLabel: "Save 5 to HubSpot" }, fit: true },
  // a recording with no contact: nothing is saved from here, the card sends the rep to Vocify's contact picker
  { name: "postcall-open-needs-contact", state: { mode: { kind: "postCall" }, expanded: true, postCall: postCall("ready", { contactName: null, contactId: null, changes: postCallChanges.slice(3) }) }, expect: { width: 420, ticked: 2, saveLabel: "Choose contact" }, fit: true },
  { name: "postcall-open-done-link", state: { mode: { kind: "postCall" }, expanded: true, postCall: postCall("done", { applied: 4, crmUrl: "https://app.hubspot.com/contacts/1/record/0-1/42" }) }, expect: { width: 420, height: 200, crmLink: "Open in HubSpot" }, fit: true },
  // a call with no field to write: the lead status is still offered, and its note can be saved on its own
  { name: "postcall-open-lead-status-only", state: { mode: { kind: "postCall" }, expanded: true, postCall: postCall("ready", { changes: [leadStatusToPick], canApprove: true, summary: "Voicemail.", notes: true }) }, expect: { width: 420, ticked: 0, saveLabel: "Save note to HubSpot" }, fit: true },
  // nothing to write at all (no field, no note): Save says so
  { name: "postcall-open-nothing-to-save", state: { mode: { kind: "postCall" }, expanded: true, postCall: postCall("ready", { changes: [leadStatusToPick], canApprove: true }) }, expect: { width: 420, ticked: 0, saveLabel: "Nothing to save" }, fit: true },
  { name: "postcall-open-nothing-sure", state: { mode: { kind: "postCall" }, expanded: true, postCall: postCall("ready", { changes: [], canApprove: false }) }, expect: { width: 420 }, fit: true },
  // calling the CRM contact on screen: same names and values as the Mac app's IslandFixtures.swift
  { name: "idle-callable", state: { onScreen: ana }, expect: { width: 257, height: 32 } },
  { name: "idle-open-callable", state: { mode: { kind: "idle" }, expanded: true, onScreen: ana }, expect: { width: 380, height: 88 } },
  { name: "idle-open-needs-contact", state: { mode: { kind: "idle" }, expanded: true, onScreen: { ...ana, name: null, phone: null, state: "needs_contact" } }, expect: { width: 380, height: 88 } },
  // macOS refused Vocify the browser in front: the call icon's place says so, and the open island offers Fix.
  { name: "idle-crm-blocked", state: { crmBlocked: { browser: "Google Chrome" } }, expect: { width: 257, height: 32 } },
  { name: "idle-open-crm-blocked", state: { mode: { kind: "idle" }, expanded: true, crmBlocked: { browser: "Google Chrome" } }, expect: { width: 380, height: 88, noCut: [".menu-title", ".menu-line"] } },
  // the contact's recent activity under the offer: every line in full, with what it is about and when (from the
  // interaction it cites); a line without them (an older dashboard, the company) is text alone
  { name: "idle-open-brief", state: { mode: { kind: "idle" }, expanded: true, onScreen: { ...ana, brief: { state: "ready", lines: BRIEF } } }, expect: { width: 380, lines: 3, whens: 3, icons: 3 }, natural: true },
  { name: "confirm-brief", state: { mode: { kind: "dialConfirm" }, expanded: true, onScreen: { ...ana, brief: { state: "ready", lines: BRIEF } } }, expect: { width: 380, lines: 3, whens: 3, icons: 3 }, natural: true },
  { name: "confirm-brief-long", state: { mode: { kind: "dialConfirm" }, expanded: true, onScreen: { ...ana, brief: { state: "ready", lines: [{ text: "Asked for pricing for 12 seats, whether onboarding can start before the end of the quarter, and who signs off on a pilot of this size.", type: "email", at: ago(1) }, { text: "Logistics, 120 people.", type: "company", at: null }] } } }, expect: { width: 380, lines: 2, whens: 1, icons: 2 }, natural: true },
  { name: "idle-open-brief-plain", state: { mode: { kind: "idle" }, expanded: true, onScreen: { ...ana, brief: { state: "ready", lines: ["Demo with the ops team yesterday."] } } }, expect: { width: 380, lines: 1, whens: 0, icons: 0 }, natural: true },
  // what others at the company said: who and when at rest, what they discussed on request
  { name: "confirm-brief-company", state: { mode: { kind: "dialConfirm" }, expanded: true, onScreen: { ...ana, brief: { state: "ready", lines: BRIEF, company: ACME } } }, expect: { width: 380, lines: 4, whens: 4, icons: 4, who: 0 }, natural: true },
  { name: "confirm-brief-company-open", state: { mode: { kind: "dialConfirm" }, expanded: true, onScreen: { ...ana, brief: { state: "ready", lines: BRIEF, company: ACME } } }, expect: { width: 380, lines: 5, whens: 5, icons: 5, who: 1 }, natural: true, steps: [".company-toggle"] },
  { name: "confirm-company-only", state: { mode: { kind: "dialConfirm" }, expanded: true, onScreen: { ...ana, brief: { state: "ready", lines: [], company: { ...ACME, people: 1, lines: [] } } } }, expect: { width: 380, lines: 1, whens: 1, icons: 1, who: 0, toggles: 0 }, natural: true },
  { name: "confirm-brief-loading", state: { mode: { kind: "dialConfirm" }, expanded: true, onScreen: { ...ana, brief: { state: "loading" } } }, expect: { width: 380, lines: 0, loading: true }, natural: true },
  // a meeting about to start carries the same brief as a call offer
  { name: "idle-open-meeting", state: { mode: { kind: "idle" }, expanded: true, meeting: { id: "ev-1", who: "Marta García", title: "Demo Vocify", startsAt: NOW + 60_000, url: "https://meet.google.com/abc-defg-hij", platform: "meet", brief: { state: "ready", lines: BRIEF.slice(0, 2), company: ACME } } }, expect: { width: 420, lines: 3, whens: 3, icons: 3, meeting: { nameCut: false, titleCut: false } }, natural: true },
  // The heads-up as it really comes: a colleague with no brief, starting now / already started, on each app.
  { name: "idle-open-meeting-internal", state: { mode: { kind: "idle" }, expanded: true, meeting: { id: "ev-2", who: "Toni García", title: "test", startsAt: NOW - 60_000, url: "https://meet.google.com/abc-defg-hij", platform: "meet", brief: null } }, expect: { width: 420, height: 88, meeting: { nameCut: false, titleCut: false } } },
  { name: "idle-open-meeting-longest", state: { mode: { kind: "idle" }, expanded: true, meeting: { id: "ev-3", who: "María José Fernández-Villaverde de la Torre y Alcántara +12", title: "Quarterly business review with the whole Acme procurement team", startsAt: NOW - 4 * 60_000, url: "https://teams.microsoft.com/l/meetup-join/x", platform: "teams", brief: null } }, expect: { width: 420, height: 88, meeting: { nameCut: true, titleCut: true } } },
  { name: "idle-open-meeting-email", state: { mode: { kind: "idle" }, expanded: true, meeting: { id: "ev-4", who: "toni@getvocify.com", title: "Weekly sync", startsAt: NOW + 60_000, url: "https://acme.zoom.us/j/1", platform: "zoom", brief: null } }, expect: { width: 420, height: 88, meeting: { nameCut: false, titleCut: false } } },
  { name: "idle-no-phone", state: { onScreen: { ...ana, phone: null, state: "no_phone" } }, expect: { width: 257, height: 32 } },
  { name: "confirm-callable", state: { mode: { kind: "dialConfirm" }, expanded: true, onScreen: ana }, expect: { width: 380, height: 88 } },
  { name: "confirm-no-caller-id", state: { mode: { kind: "dialConfirm" }, expanded: true, onScreen: { ...ana, callerId: null, state: "no_caller_id" } }, expect: { width: 380, height: 88 } },
  { name: "confirm-needs-contact", state: { mode: { kind: "dialConfirm" }, expanded: true, onScreen: { ...ana, name: null, phone: null, state: "needs_contact" } }, expect: { width: 380, height: 88 } },
  { name: "dialing-ringing", state: { mode: { kind: "dialing" }, expanded: true, dial: dial("ringing") }, expect: { width: 380, height: 88 } },
  // the brief stays with the call: under "Calling…"; once answered it is in full until someone speaks, then one line above the conversation
  { name: "dialing-ringing-brief", state: { mode: { kind: "dialing" }, expanded: true, dial: dial("ringing", { brief: BRIEF, companyBrief: ACME }) }, expect: { width: 380, lines: 4, whens: 4, icons: 4 }, natural: true },
  { name: "in-call-brief", state: { ...inCall, dial: dial("active", { answeredAt: NOW - 65_000, brief: BRIEF, companyBrief: ACME }) }, expect: { width: 460, height: 400, briefRows: 4, briefOpen: false, briefMaxHeight: 32 } },
  // just answered: the live view is there before a word is said, with the brief where the conversation will be
  { name: "in-call-just-answered", state: { ...inCall, turns: [], dial: dial("active", { answeredAt: NOW - 2_000, brief: BRIEF, companyBrief: ACME }) }, expect: { width: 460, height: 400, briefRows: 4, briefOpen: true, listening: true } },
  { name: "in-call-first-word", state: { ...inCall, turns: [{ id: "k1", you: true, label: null, text: "", pending: "Hola" }], dial: dial("active", { answeredAt: NOW - 4_000 }) }, expect: { width: 460, height: 400, bubbleText: "Hola" } },
  { name: "in-call", state: inCall, expect: { width: 460, height: 400, copyButtons: 3 } },
  { name: "in-call-muted-keypad", state: { ...inCall, dial: dial("active", { answeredAt: NOW - 65_000, muted: true }), keypadOpen: true }, expect: { width: 460, height: 400, keypad: true } },
  { name: "dial-ended-no-answer", state: { mode: { kind: "dialing" }, expanded: true, dial: dial("ended", { message: "No answer" }) }, expect: { width: 380, height: 88 } },
].map((fixture) => ({ ...fixture, state: { ...base, ...fixture.state } }));

// Interactions: a click must send exactly this action, and a button inside the top bar must not also toggle it.
export const interactions = [
  { name: "stop-button-stops", fixture: "recording-open-conversation", click: ".stop-button", expect: [{ name: "stop" }] },
  { name: "pause-button-pauses", fixture: "recording-open-conversation", click: ".circle-button", expect: [{ name: "togglePause" }] },
  { name: "live-help-toggle", fixture: "recording-open-conversation", click: ".live-help-toggle", expect: [{ name: "toggleLiveHelp" }] },
  { name: "open-vocify", fixture: "recording-open-conversation", click: ".controls [aria-label=\"Open Vocify\"]", expect: [{ name: "openApp" }] },
  { name: "topbar-toggles", fixture: "recording-closed", click: ".topbar", expect: [{ name: "toggle" }] },
  // A mic picked from the list that "Change" opens; the first row follows the system's default again.
  { name: "pick-mic", fixture: "recording-open-mic-notice", before: [".mic-line .type-tag-button"], click: ".float-menu [role=option]:nth-of-type(2)", expect: [{ name: "pickMic", mic: { id: "mac", label: "MacBook Pro Microphone (Built-in)" } }] },
  { name: "pick-system-default-mic", fixture: "recording-open-mic-notice", before: [".mic-line .type-tag-button"], click: ".float-menu [role=option]:nth-of-type(1)", expect: [{ name: "pickMic", mic: null }] },
  { name: "record-dot-records-only", fixture: "call-closed", click: ".record-dot", expect: [{ name: "record" }] },
  { name: "record-button-records-only", fixture: "call-open-contact", click: ".quiet-record", expect: [{ name: "record" }] },
  { name: "skip-call", fixture: "call-open-contact", click: ".menu .icon-button", expect: [{ name: "dismissCall" }] },
  { name: "idle-record", fixture: "idle-open", click: ".quiet-record", expect: [{ name: "record" }] },
  { name: "resume-after-stop", fixture: "stopped-open-manual", click: ".text-action", expect: [{ name: "resume" }] },
  { name: "finish-after-stop", fixture: "stopped-open-manual", click: ".primary-action", expect: [{ name: "finish" }] },
  { name: "open-vocify-after-failed-send", fixture: "finishing-open-failed", click: ".primary-action", expect: [{ name: "openApp" }] },
  // Save writes what is ticked: an unticked change, and one the call wasn't clear on, are left out (as the Mac app sends it).
  { name: "contact-pick-sends-it", fixture: "postcall-open-contact-picker", click: ".float-menu .option-row:nth-of-type(2)", expect: [{ name: "postCall", type: "setContact", details: { contactId: "c-matias" } }] },
  { name: "contact-pick-same-sends-nothing", fixture: "postcall-open-contact-picker", click: ".float-menu .option-row:nth-of-type(1)", expect: [] },
  { name: "no-contact-pick-sends-it", fixture: "postcall-open-no-contact-picker", click: ".float-menu .option-row:nth-of-type(2)", expect: [{ name: "postCall", type: "setContact", details: { contactId: "c-noel" } }] },
  { name: "save-leaves-out-unticked", fixture: "postcall-open-ready", before: [".change-row .change-toggle"], click: ".primary-action", expect: [{ name: "postCall", type: "approve", details: { omit: ["contact:title"], edits: {} } }] },
  { name: "save-sends-a-picked-value", fixture: "postcall-open-ready", before: [".change-row .change-value", ".option-row:nth-child(2)"], click: ".primary-action", expect: [{ name: "postCall", type: "approve", details: { omit: [], edits: { "contact:title": "manager" } } }] },
  { name: "call-glyph-opens-confirm", fixture: "idle-callable", click: ".call-glyph", expect: [{ name: "openDialConfirm" }] },
  { name: "blocked-glyph-opens-the-island", fixture: "idle-crm-blocked", click: ".blocked-glyph", expect: [{ name: "toggle" }] },
  { name: "blocked-fix-opens-vocify", fixture: "idle-open-crm-blocked", click: ".primary-action", expect: [{ name: "fixCrmAccess" }] },
  { name: "open-island-calls", fixture: "idle-open-callable", click: ".primary-action", expect: [{ name: "dial" }] },
  { name: "open-island-records", fixture: "idle-open-callable", click: ".menu .quiet-record", expect: [{ name: "record" }] },
  { name: "open-island-opens-vocify", fixture: "idle-open-callable", click: ".menu .icon-button", expect: [{ name: "openApp" }] },
  { name: "brief-offer-still-calls", fixture: "idle-open-brief", click: ".primary-action", expect: [{ name: "dial" }] },
  { name: "confirm-records", fixture: "confirm-callable", click: ".menu .quiet-record", expect: [{ name: "record" }] },
  { name: "brief-confirm-records", fixture: "confirm-brief", click: ".menu .quiet-record", expect: [{ name: "record" }] },
  { name: "brief-offer-records", fixture: "idle-open-brief", click: ".menu .quiet-record", expect: [{ name: "record" }] },
  { name: "confirm-calls", fixture: "confirm-callable", click: ".primary-action", expect: [{ name: "dial" }] },
  { name: "no-caller-id-opens-settings", fixture: "confirm-no-caller-id", click: ".primary-action", expect: [{ name: "openCalling" }] },
  { name: "ringing-cancels", fixture: "dialing-ringing", click: ".stop-button", expect: [{ name: "hangup" }] },
  { name: "ringing-with-brief-cancels", fixture: "dialing-ringing-brief", click: ".stop-button", expect: [{ name: "hangup" }] },
  { name: "in-call-mutes", fixture: "in-call", click: ".controls .circle-button", expect: [{ name: "toggleMute" }] },
  { name: "in-call-hangs-up", fixture: "in-call", click: ".controls .stop-button", expect: [{ name: "hangup" }] },
  { name: "keypad-sends-digit", fixture: "in-call-muted-keypad", click: ".dial-key", expect: [{ name: "digit", digit: "1" }] },
  // Under the second heading: the type goes with its channel. Interna belongs to no channel and goes alone.
  { name: "pick-type-under-meetings", fixture: "recording-open-type-groups", click: ".option-row:nth-of-type(3)", expect: [{ name: "pickCallType", key: "demo", channel: "meeting" }], after: true },
  { name: "pick-type-general", fixture: "recording-open-type-groups", click: ".float-menu .option-row:last-of-type", expect: [{ name: "pickCallType", key: "internal" }], after: true },
  { name: "pick-type", fixture: "recording-open-type-list", click: ".option-row:nth-child(2)", expect: [{ name: "pickCallType", key: "demo" }], after: true },
];

// The live call assistant's states live in their own file (the island with the live brain flag on).
fixtures.push(...liveFixtures, ...sayFixtures);
interactions.push(...liveInteractions, ...sayInteractions);
