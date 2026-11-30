// What was asked for, rising from the bottom over the tabs, one at a time, never over Qué decir:
// - Resumen: this call only. What you know (each with the prospect's words), what is still missing, and what happened.
// - The contact: who they are before this call, and who the call is with changed here (a search in the CRM, or nobody).
// Pasos is a tab now (Steps.tsx); the question it asks for a step is prepared here (StepQuestion).
import { useEffect, useRef, useState, type ReactNode } from "react";
import { TypingDots } from "../TypingDots.tsx";
import { nowMs, useNow } from "../useNow.ts";
import { CloseSmall } from "../live/icons.tsx";
import { clockLabel, markKey, type Todo } from "../live/model.ts";
import { useSay } from "./context.ts";
import { ContactPicker } from "../ContactPicker.tsx";
import { MenuRow } from "../FloatMenu.tsx";
import { FileText, Plus } from "../icons.tsx";
import { keyboardNow, keyboardOver, releaseKeyboardSoon } from "../keyboard.ts";

/** A question asked for from Pasos is prepared from the call before it shows. When the dashboard has none (or no answer
 * comes in this long), a data item gets the question written from its good answer; a step gets nothing: its playbook
 * example is another prospect's sentence, not something to read out. */
const STEP_FALLBACK_MS = 4000;
const CHAR_MS = 16;

function Panel({ title, action, children }: { title: string; /** At the right of the title (the contact's Change). */ action?: ReactNode; children: ReactNode }) {
  return (
    <div className="say-panel">
      <div className="say-panel-head">
        <span className="live-tag" data-kind="ask">{title}</span>
        {action}
      </div>
      {children}
    </div>
  );
}

function Resumen() {
  const { live, ui, words } = useSay();
  const say = words.say;
  const recap = ui.recap;
  const known = live.progress.data.filter((d) => (markKey("data", d.id) in ui.marks ? ui.marks[markKey("data", d.id)] : d.done) && d.value);
  const unknown = recap?.state === "ready" ? recap.unknown : live.progress.data.filter((d) => !d.done).map((d) => d.label);
  const at = recap?.state === "ready" && recap.upTo !== null ? clockLabel(recap.upTo) : null;
  return (
    <Panel title={at ? say.recapTitle(at) : say.recap.label}>
      <div className="say-resumen">
        <div className="say-section">{say.known}</div>
        {known.length === 0 ? (
          <div className="dim say-line">{say.knownNone}</div>
        ) : (
          known.map((d) => (
            <div key={d.id} className="say-fact" title={d.quote ?? ""}>
              <span className="say-fact-label">{d.label}</span>
              <span className="say-fact-value">{d.value}</span>
            </div>
          ))
        )}
        {unknown.length > 0 && <div className="say-line say-missing">{say.unknown(unknown)}</div>}
        <div className="say-section">{say.happened}</div>
        {!recap || recap.state === "reading" ? (
          <div className="help-drafting"><span className="dim">{say.recapReading}</span><TypingDots /></div>
        ) : recap.lines.length === 0 ? (
          <div className="dim say-line">{say.happenedNone}</div>
        ) : (
          <ul className="live-recap">
            {recap.lines.map((line) => <li key={line}>{line}</li>)}
          </ul>
        )}
      </div>
    </Panel>
  );
}

function Brief() {
  const { state, live, words, act, update } = useSay();
  const say = words.say;
  const contact = live.contact;
  // The dashboard offers to change who the recording is with: a wrong contact (a CRM page left open before a meeting) is
  // fixed here, during the call, and the brain reads the right person from then on (Dani, 2026-11-23).
  const pick = state.recordingContact ?? null;
  const [choosing, setChoosing] = useState(false);
  const [adding, setAdding] = useState(false);
  if (pick && (choosing || !contact)) {
    // Picked, or nobody: the panel closes and the chip at the foot says who it is now.
    const choose = (contactId: string | null) => {
      setChoosing(false);
      update({ peek: null });
      if (contactId !== pick.id) act({ name: "recordingContact", op: "set", contactId });
    };
    return (
      <Panel
        title={say.chooseContact}
      >
        <div className="say-contact-pick">
          <ContactPicker
            chosen={pick.id}
            contacts={pick.contacts}
            search={pick.search}
            words={say.contactPicker}
            takeKeys
            onSearch={(query) => act({ name: "recordingContact", op: "search", query })}
            onPick={(person) => choose(person.id)}
            footer={pick.id ? (
              <>
                <div className="hairline menu-divider" />
                <MenuRow label={say.noContact} selected={false} dim onPick={() => choose(null)} />
              </>
            ) : null}
          />
        </div>
      </Panel>
    );
  }
  if (!contact) return null;
  const fields = contact.fields ?? [];
  // Who it is, then what this call reads about them: the preparation it runs on, the CRM fields the type reads (their
  // current values) and the earlier conversations. Shown, not labelled.
  return (
    <div className="say-panel say-who-panel">
      <div className="say-who">
        <span className="say-who-mark" aria-hidden>{initials(contact.name)}</span>
        <div className="say-who-text">
          <span className="say-who-name">{contact.name}</span>
          {contact.company && <span className="say-who-org">{contact.company}</span>}
        </div>
        {pick ? <button type="button" className="small-action say-panel-action" title={say.addContactHelp} onClick={() => setChoosing(true)}>{say.changeContact}</button> : null}
        {!adding && contact.prepState !== "creating" ? (
          <button type="button" className="say-who-add" title={say.prep.add} aria-label={say.prep.add} onClick={() => setAdding(true)}>
            <Plus size={9} />
          </button>
        ) : null}
      </div>
      {adding ? (
        <PrepComposer onDone={() => setAdding(false)} />
      ) : (
        <>
          {contact.prepState === "creating" ? (
            <div className="say-prep" aria-live="polite"><FileText size={11} /><TypingDots /></div>
          ) : contact.prep ? (
            <div className="say-prep" title={contact.prep.goal ?? ""}><FileText size={11} /><span>{contact.prep.name}</span></div>
          ) : null}
          {contact.prepState === "error" ? <div className="say-line say-prep-failed">{say.prep.failed}</div> : null}
          {fields.length > 0 ? (
            <div className="say-resumen say-who-fields">
              {fields.map((f) => (
                <div key={f.label} className="say-fact">
                  <span className="say-fact-label">{f.label}</span>
                  <span className="say-fact-value">{f.value}</span>
                </div>
              ))}
            </div>
          ) : null}
          <div className="say-resumen say-who-before">
            {contact.first || contact.lines.length === 0 ? (
              <div className="say-line say-missing">{words.say.firstTime}</div>
            ) : (
              contact.lines.map((line) => <div key={line} className="say-line">{line}</div>)
            )}
          </div>
        </>
      )}
    </div>
  );
}

const initials = (name: string) => name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join("");

/** A preparation for this contact, pasted or from a text file: the dashboard reads it and the call runs on it. */
function PrepComposer({ onDone }: { onDone: () => void }) {
  const { act, words } = useSay();
  const say = words.say;
  const [text, setText] = useState("");
  const picker = useRef<HTMLInputElement>(null);
  const addFile = async (file: File | undefined) => {
    if (!file) return;
    const added = await file.text();
    setText((current) => (current ? `${current}\n\n` : "") + added);
  };
  const load = () => {
    act({ name: "liveCreatePrep", text });
    onDone();
  };
  return (
    <div
      className="say-prep-compose"
      onMouseEnter={keyboardOver}
      onMouseDown={keyboardNow}
      onMouseLeave={releaseKeyboardSoon}
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => { e.preventDefault(); void addFile(e.dataTransfer.files[0]); }}
    >
      <textarea className="say-prep-input" value={text} autoFocus aria-label={say.prep.add} onChange={(e) => setText(e.target.value)} />
      <div className="say-prep-actions">
        <button type="button" className="small-action live-action" disabled={!text.trim()} onClick={load}><span>{say.prep.load}</span></button>
        <div className="grow" />
        <input ref={picker} type="file" accept=".txt,.md,.csv,.eml,text/*" hidden onChange={(e) => void addFile(e.target.files?.[0])} />
        <button type="button" className="say-who-add say-prep-file" title={say.prep.file} aria-label={say.prep.file} onClick={() => picker.current?.click()}>
          <FileText size={11} />
        </button>
      </div>
    </div>
  );
}

/** The question for a pending item, under it: prepared from the call (about a second), then written in. */
export function StepQuestion({ todo }: { todo: Todo }) {
  const { live, ui, still } = useSay();
  const ref = useRef<HTMLDivElement>(null);
  const asked = ui.askStep!;
  const answer = live.asks.step;
  const ready = answer && answer.kind === todo.kind && answer.id === todo.id && answer.seq > asked.after && answer.status === "ready" ? answer : null;
  const [readyAt, setReadyAt] = useState<number | null>(null);
  const now = nowMs();
  // The dashboard answered with no question of its own: the playbook's question at once. No answer at all: after a while.
  const giveUp = ready ? ready.question === null : now - asked.at > STEP_FALLBACK_MS;
  const question = ready?.question ?? (giveUp && todo.kind === "data" ? todo.ask : null);
  useEffect(() => {
    if (question && readyAt === null) setReadyAt(nowMs());
  }, [question, readyAt]);
  const since = readyAt === null ? 0 : now - readyAt;
  // Reduced motion (or a pinned clock): it just appears.
  const chars = question ? (still ? question.length : Math.floor(since / CHAR_MS)) : 0;
  useNow(50, question !== null && chars < question.length);
  useNow(250, question === null);
  // Kept in view inside the steps list only (scrolling into view would move the panels around it too).
  useEffect(() => {
    const el = ref.current;
    const list = el?.closest<HTMLElement>(".say-steps-tab");
    if (!el || !list) return;
    const below = el.offsetTop + el.offsetHeight - (list.scrollTop + list.clientHeight);
    if (below > 0) list.scrollTop += below + 2;
  }, [question !== null, chars > 0]);
  const { words } = useSay();
  if (giveUp && !question) return null;
  return (
    <div className="say-step-q" ref={ref}>
      {question === null ? (
        <span className="help-drafting"><span className="dim">{words.say.preparing}</span><TypingDots /></span>
      ) : (
        <>
          {question.slice(0, chars)}
          {chars < question.length && <span className="live-caret" />}
        </>
      )}
    </div>
  );
}

export function SayPeeks() {
  const { ui, update, words, liveHelp } = useSay();
  const peek = ui.peek;
  if (!peek || (!liveHelp && peek !== "brief")) return null;
  const body = peek === "recap" ? <Resumen /> : <Brief />;
  return (
    <div className="live-peek say-peek" key={peek} data-peek={peek}>
      <div className="live-peek-card">
        <button type="button" className="live-close live-peek-close" title={words.close} aria-label={words.close} onClick={() => update({ peek: null, askStep: null })}>
          <CloseSmall />
        </button>
        {body}
      </div>
    </div>
  );
}
