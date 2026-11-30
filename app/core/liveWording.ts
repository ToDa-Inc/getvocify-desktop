// Live call assistant wording: every word the island writes itself for the tabs, the bar, the peek, Ayuda and
// Conversación, in both languages. What the brain writes (what to say, their words, step names) comes from the dashboard
// and is in the call's language, whatever the island's.
import type { Language } from "./typeProposal.ts";

export type LiveOutcomeKey = "open" | "answered" | "promised" | "unanswered" | "gone" | "dismissed";

type Strings = {
  tabs: { transcript: string; help: string; conversation: string };
  /** The tab's tooltip when it carries a count. */
  tabCount: { help: (n: number) => string; conversation: (n: number) => string };
  respond: { label: string; help: string };
  ask: { label: string; help: string };
  recap: { label: string; help: string };
  waiting: (n: number) => string;
  missingLead: string;
  close: string;
  open: string;
  readingMinute: string;
  nothingFound: string;
  nothingPending: string;
  recapTitle: (at: string) => string;
  recapReading: string;
  recapEmpty: string;
  recapUnknown: (names: string[]) => string;
  reading: string;
  gap: string;
  sayMeanwhile: string;
  question: string;
  objection: string;
  /** An objection's type in words, when the playbook gave it no name of its own. */
  kinds: Record<string, string>;
  repeats: string;
  dismiss: { help: string; label: string };
  before: string;
  unanswered: (n: number) => string;
  outcome: Record<LiveOutcomeKey, string>;
  helpEmpty: string;
  helpOff: string;
  now: string;
  find: (label: string) => string;
  tick: string;
  untick: string;
  missing: string;
  done: string;
  markedByYou: string;
  whatToAsk: string;
  more: (n: number) => string;
  less: string;
  progress: (done: number, all: number) => string;
  noPlaybook: (name: string) => string;
  knowledgeOnly: string;
  goalHint: string;
  goal: string;
  reread: string;
  offlineTitle: string;
  offlineBody: (seconds: number) => string;
  views: string;
  /** The Qué decir view (spec revised 2026-10-19). */
  say: SayStrings;
};

type SayStrings = {
  kinds: { answer: string; unknown: string; explore: string; next: string };
  ended: { answered: string; asked: string; promised: string };
  again: string;
  otherWay: string;
  repeats: string;
  done: string;
  /** The view's name, small at the top left while nothing is there. */
  label: string;
  /** Said when the view is empty (as the label's tooltip): what will show here. */
  quiet: string;
  /** A question spotted but not answered yet. */
  question: string;
  /** A point spotted, its answer not written yet. */
  spotted: string;
  /** The brain is reading (a reading is in flight). */
  thinking: string;
  /** The answers before the one on screen. */
  older: string;
  /** The step the call is on. */
  now: string;
  fresh: string;
  freshHelp: string;
  readingMinute: string;
  readingTurn: string;
  nothing: (from: string) => string;
  lastMinute: string;
  thatTurn: string;
  respond: { label: string; help: string };
  recap: { label: string; help: string };
  steps: { label: string; help: string };
  contactHelp: string;
  /** Who the recording is with, changed from the island: the button with nobody chosen, the one beside a name, "nobody". */
  addContact: string;
  addContactHelp: string;
  changeContact: string;
  noContact: string;
  /** The panel's title while choosing. */
  chooseContact: string;
  contactPicker: { placeholder: string; searching: string; none: string; typeToSearch: string };
  recapTitle: (at: string) => string;
  recapReading: string;
  known: string;
  knownNone: string;
  unknown: (names: string[]) => string;
  happened: string;
  happenedNone: string;
  briefTitle: (name: string, company: string | null) => string;
  /** The contact panel's preparation: the «+» that opens the paste field, its Load, the text file button, the failure. */
  prep: { add: string; load: string; file: string; failed: string };
  before: string;
  firstTime: string;
  stepsTitle: (done: number, all: number) => string;
  stepHint: string;
  toFind: string;
  enough: (need: number, all: number) => string;
  suggestionHelp: string;
  stillUnknown: (parts: string[], need: number, all: number) => string;
  preparing: string;
  askThis: string;
  markedByYou: string;
  tapBubble: string;
  newHelp: string;
};

const ES: Strings = {
  tabs: { transcript: "Transcripción", help: "Ayuda", conversation: "Conversación" },
  tabCount: { help: (n) => `${n} por responder`, conversation: (n) => `${n} por hacer` },
  respond: { label: "Responder", help: "Responde a lo que ha dicho en el último minuto: una pregunta o una objeción" },
  ask: { label: "Preguntar", help: "Qué decir ahora para avanzar: lo que más pesa del playbook" },
  recap: { label: "Resumen", help: "Su situación, resumida hasta ahora" },
  waiting: (n) => (n === 1 ? "1 por responder" : `${n} por responder`),
  missingLead: "Falta",
  close: "Cerrar",
  open: "Abrir",
  readingMinute: "Leyendo el último minuto",
  nothingFound: "No encuentro una pregunta ni una objeción en el último minuto.",
  nothingPending: "No queda nada pendiente en el playbook.",
  recapTitle: (at) => `Resumen · hasta el ${at}`,
  recapReading: "Resumiendo",
  recapEmpty: "Aún no hay nada que resumir.",
  recapUnknown: (names) => `Aún no sabes: ${names.slice(0, 3).join(", ")}${names.length > 3 ? "…" : "."}`,
  reading: "Leyendo…",
  gap: "No está en tu conocimiento",
  sayMeanwhile: "Puedes decir esto mientras lo confirmas.",
  question: "Pregunta",
  objection: "Objeción",
  kinds: { price: "Precio", timing: "Momento", authority: "Quién decide", competitor: "Competidor", status_quo: "Ya tienen algo", trust: "Confianza", other: "Objeción" },
  repeats: "Lo repite",
  dismiss: { help: "No es una pregunta ni una objeción", label: "Descartar" },
  before: "Antes",
  unanswered: (n) => `${n} sin responder`,
  outcome: { open: "Abierto", answered: "Respondido", promised: "Prometido", unanswered: "Sin responder", gone: "Ya no aplica", dismissed: "Descartado" },
  helpEmpty: "Aquí aparecen las respuestas a sus preguntas y objeciones.",
  helpOff: "La ayuda en vivo está apagada en esta llamada.",
  now: "Ahora",
  find: (label) => `Averiguar · ${label}`,
  tick: "Marcar como hecho",
  untick: "Desmarcar",
  missing: "Falta",
  done: "Hecho",
  markedByYou: "Marcado por ti",
  whatToAsk: "Qué preguntar",
  more: (n) => `+${n} más`,
  less: "Ver menos",
  progress: (done, all) => `${done} de ${all}`,
  noPlaybook: (name) => `${name} no tiene playbook`,
  knowledgeOnly: "La ayuda solo usa tu conocimiento.",
  goalHint: "El objetivo de este tipo de llamada",
  goal: "Objetivo de la llamada",
  reread: "leído de nuevo para este tipo",
  offlineTitle: "Sin conexión con Vocify",
  offlineBody: (seconds) => `Lo que ves es de hace ${seconds} s. Reintentando.`,
  views: "Vistas de la llamada",
  say: {
    kinds: { answer: "Respuesta", unknown: "No está en tu conocimiento", explore: "Puedes preguntar", next: "Te falta saber" },
    ended: { answered: "Respondido", asked: "Preguntado", promised: "Apuntado para el seguimiento" },
    again: "otra forma",
    otherWay: "Otra forma…",
    repeats: "Lo repite",
    done: "Ya está",
    label: "Qué decir",
    quiet: "Aquí sale qué decir cuando el cliente pregunta, objeta o cuenta algo importante.",
    question: "Pregunta",
    spotted: "Preparando…",
    thinking: "Pensando",
    older: "Respuestas anteriores",
    now: "Ahora",
    fresh: "Nuevo ↓",
    freshHelp: "Hay algo nuevo abajo",
    readingMinute: "Leyendo el último minuto",
    readingTurn: "Leyendo esa frase",
    nothing: (from) => `No hay una pregunta ni una objeción en ${from}.`,
    lastMinute: "el último minuto",
    thatTurn: "esa frase",
    respond: { label: "Responder", help: "Qué digo ahora" },
    recap: { label: "Resumen", help: "Lo que sabes y lo que ha pasado" },
    steps: { label: "Pasos", help: "Los pasos del playbook" },
    contactHelp: "Quién es, antes de esta llamada",
    addContact: "Contacto",
    addContactHelp: "Elige con quién es la llamada",
    changeContact: "Cambiar",
    noContact: "Sin contacto",
    chooseContact: "¿Con quién es?",
    contactPicker: { placeholder: "Busca nombre, email o teléfono", searching: "Buscando…", none: "No hay nadie con eso", typeToSearch: "Escribe para buscar en el CRM" },
    recapTitle: (at) => `Resumen · hasta el ${at}`,
    recapReading: "Resumiendo",
    known: "Lo que sabes",
    knownNone: "Todavía nada de lo que pide tu playbook.",
    unknown: (names) => `Aún no sabes: ${names.slice(0, 4).join(", ")}${names.length > 4 ? "…" : "."}`,
    happened: "Lo que ha pasado",
    happenedNone: "Aún no hay nada que resumir.",
    briefTitle: (name, company) => (company ? `${name} · ${company}` : name),
    prep: { add: "Preparación", load: "Cargar", file: "Documento de texto", failed: "No se pudo cargar" },
    before: "Antes de esta llamada",
    firstTime: "Es la primera vez que habláis.",
    stepsTitle: (done, all) => `Pasos · ${done} de ${all}`,
    stepHint: "Toca un paso pendiente y te preparo una pregunta con lo que ha dicho.",
    toFind: "Por averiguar",
    enough: (need, all) => `Bastan ${need} de ${all}`,
    suggestionHelp: "Una pregunta a partir de lo que ha dicho. Dila con tus palabras.",
    stillUnknown: (parts, need, all) => `Aún no sabes: ${parts.join(", ")} · bastan ${need} de ${all}`,
    preparing: "Preparando una pregunta con lo que ha dicho",
    askThis: "Dame una pregunta para esto",
    markedByYou: "Marcado por ti",
    tapBubble: "Toca para que Vocify responda a esta frase",
    newHelp: "Hay algo nuevo",
  },
};

const EN: Strings = {
  tabs: { transcript: "Transcript", help: "Help", conversation: "Conversation" },
  tabCount: { help: (n) => `${n} to answer`, conversation: (n) => `${n} to do` },
  respond: { label: "Respond", help: "Answers what they said in the last minute: a question or an objection" },
  ask: { label: "Ask", help: "What to say now to move forward: what matters most in the playbook" },
  recap: { label: "Recap", help: "Their situation, summed up so far" },
  waiting: (n) => (n === 1 ? "1 to answer" : `${n} to answer`),
  missingLead: "Missing",
  close: "Close",
  open: "Open",
  readingMinute: "Reading the last minute",
  nothingFound: "I can't find a question or an objection in the last minute.",
  nothingPending: "Nothing is left to do in the playbook.",
  recapTitle: (at) => `Recap · up to ${at}`,
  recapReading: "Summing up",
  recapEmpty: "Nothing to sum up yet.",
  recapUnknown: (names) => `You don't know yet: ${names.slice(0, 3).join(", ")}${names.length > 3 ? "…" : "."}`,
  reading: "Reading…",
  gap: "It's not in your knowledge",
  sayMeanwhile: "You can say this while you confirm it.",
  question: "Question",
  objection: "Objection",
  kinds: { price: "Price", timing: "Timing", authority: "Decision maker", competitor: "Competitor", status_quo: "Already have one", trust: "Trust", other: "Objection" },
  repeats: "Said again",
  dismiss: { help: "Not a question or an objection", label: "Dismiss" },
  before: "Earlier",
  unanswered: (n) => `${n} unanswered`,
  outcome: { open: "Open", answered: "Answered", promised: "Promised", unanswered: "Unanswered", gone: "No longer applies", dismissed: "Dismissed" },
  helpEmpty: "Answers to their questions and objections show up here.",
  helpOff: "Live help is off for this call.",
  now: "Now",
  find: (label) => `Find out · ${label}`,
  tick: "Mark as done",
  untick: "Unmark",
  missing: "Missing",
  done: "Done",
  markedByYou: "Marked by you",
  whatToAsk: "What to ask",
  more: (n) => `+${n} more`,
  less: "Show less",
  progress: (done, all) => `${done} of ${all}`,
  noPlaybook: (name) => `${name} has no playbook`,
  knowledgeOnly: "Help only uses your knowledge.",
  goalHint: "The goal of this kind of call",
  goal: "The call's goal",
  reread: "read again for this type",
  offlineTitle: "No connection to Vocify",
  offlineBody: (seconds) => `What you see is from ${seconds} s ago. Retrying.`,
  views: "Call views",
  say: {
    kinds: { answer: "Answer", unknown: "Not in your knowledge", explore: "You could ask", next: "Still to find out" },
    ended: { answered: "Answered", asked: "Asked", promised: "Noted for the follow-up" },
    again: "another way",
    otherWay: "Another way…",
    repeats: "Said again",
    done: "Done",
    label: "What to say",
    quiet: "What to say shows up here when they ask, object or say something important.",
    question: "Question",
    spotted: "Preparing…",
    thinking: "Thinking",
    older: "Earlier answers",
    now: "Now",
    fresh: "New ↓",
    freshHelp: "Something new below",
    readingMinute: "Reading the last minute",
    readingTurn: "Reading that line",
    nothing: (from) => `No question or objection in ${from}.`,
    lastMinute: "the last minute",
    thatTurn: "that line",
    respond: { label: "Respond", help: "What do I say now" },
    recap: { label: "Recap", help: "What you know and what happened" },
    steps: { label: "Steps", help: "The playbook's steps" },
    contactHelp: "Who they are, before this call",
    addContact: "Contact",
    addContactHelp: "Choose who the call is with",
    changeContact: "Change",
    noContact: "No contact",
    chooseContact: "Who is it with?",
    contactPicker: { placeholder: "Search name, email or phone", searching: "Searching…", none: "No one found", typeToSearch: "Type to search the CRM" },
    recapTitle: (at) => `Recap · up to ${at}`,
    recapReading: "Summing up",
    known: "What you know",
    knownNone: "Nothing your playbook asks for yet.",
    unknown: (names) => `You don't know yet: ${names.slice(0, 4).join(", ")}${names.length > 4 ? "…" : "."}`,
    happened: "What happened",
    happenedNone: "Nothing to sum up yet.",
    briefTitle: (name, company) => (company ? `${name} · ${company}` : name),
    prep: { add: "Preparation", load: "Load", file: "Text file", failed: "Couldn't load it" },
    before: "Before this call",
    firstTime: "It's the first time you talk.",
    stepsTitle: (done, all) => `Steps · ${done} of ${all}`,
    stepHint: "Tap a pending step and I'll prepare a question from what they said.",
    toFind: "To find out",
    enough: (need, all) => `${need} of ${all} are enough`,
    suggestionHelp: "A question from what they said. Say it in your own words.",
    stillUnknown: (parts, need, all) => `You don't know yet: ${parts.join(", ")} · ${need} of ${all} is enough`,
    preparing: "Preparing a question from what they said",
    askThis: "Give me a question for this",
    markedByYou: "Marked by you",
    tapBubble: "Tap and Vocify answers this line",
    newHelp: "Something new",
  },
};

export const LiveWording = {
  strings(language: Language): Strings {
    return language === "es" ? ES : EN;
  },
};

export type LiveStrings = Strings;
