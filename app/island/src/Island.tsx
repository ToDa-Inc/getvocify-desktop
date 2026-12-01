import { Fragment, memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent, type ReactNode, type RefObject } from "react";
import { backgroundLine, cornerRadius, earWidth, islandSize, offerBriefLines, showsConversation, showsMeeting, RECORDING_HEIGHT, sizesItself } from "./geometry.ts";
import { JobsBadge, JobsLine, jobsIndicator } from "./Background.tsx";
import { levelsStore } from "./levels.ts";
import { elapsedSeconds, fadedLevel, finishLine, formatElapsed, helpText, transcriptText, turnParts, turnPlainText } from "./helpers.ts";
import { Target, AlertCircle, ArrowDown, ArrowUpRight, Building, Calendar, Check, CheckCircle, ChevronDown, Close, Copy, ExclamationCircle, FileText, Keypad, Mail, Mic, MicSlash, Pause, Phone, PhoneDown, PhoneOutline, Play, Sparkle, Trash, UserRound, Video, Waveform } from "./icons.tsx";
import { briefWhen, CallWording, PhoneFormat, type BriefKind, type BriefLine, type CompanyBrief, type DialIslandState, type OnScreenBrief, type OnScreenCall } from "../../core/callIsland.ts";
import { MeetingWording, type IslandMeeting } from "../../core/meetingHeadsUp.ts";
import { ProposalWording, type Language } from "../../core/typeProposal.ts";
import { anchorOf, FloatMenu, MenuRow, type Anchor } from "./FloatMenu.tsx";
import { LiveBody } from "./live/LiveBody.tsx";
import { SayBody, type TranscriptMarks } from "./say/SayBody.tsx";
import { HelpMarker, useHelpMarker } from "./say/Marker.tsx";
import { SideDock } from "./side/SideDock.tsx";
import { MicNoticeLine, micSilentBody, MicWave, waveTitle } from "./MicCard.tsx";
import { VoiceLabel, type VoiceMenu } from "./VoiceLabel.tsx";
import { PostCallCard } from "./PostCallCard.tsx";
import { TypingDots } from "./TypingDots.tsx";
import { nowMs, useNow } from "./useNow.ts";
import { postCallCrmName, postCallPending, type Assist, type IslandAction, type IslandState, type Turn, type TypeMenuView, type TypeNoteView } from "./types.ts";

type Act = (action: IslandAction) => void;

export function Island({ state, act }: { state: IslandState; act: Act }) {
  // As a pill (the rep's setting) the island rests on an edge of the screen and opens out of it, whatever it is doing.
  if (state.placement === "side") return <SideDock state={state} act={act} />;
  return <NotchIsland state={state} act={act} />;
}

export function NotchIsland({ state, act }: { state: IslandState; act: Act }) {
  const kind = state.mode.kind;
  const open = state.expanded && kind !== "starting";
  // The after-call card is as tall as its content, which only the page can measure (fonts differ by OS).
  const [cardHeight, setCardHeight] = useState<number | null>(null);
  // A dropdown over the card reaches past it: the window must be as tall as the dropdown, the island's shape is not.
  const [popupBottom, setPopupBottom] = useState<number | null>(null);
  const column = useRef<HTMLDivElement>(null);
  // As tall as its content: the after-call card, and a call offer or call carrying the contact's brief (it wraps).
  // Qué decir under the notch too: as tall as its card, the tabs and the bar, plus what the rep opens (2026-11-16).
  const selfSized = open && sizesItself(state);
  const natural = open && (kind === "postCall" || offerBriefLines(state) > 0 || selfSized);
  const shape = islandSize(state.geometry, kind, open, undefined, offerBriefLines(state), showsMeeting(state), showsConversation(state), state.placement === "side");
  const jobsLine = open ? backgroundLine(state) : 0;
  const size = natural && cardHeight !== null ? { width: shape.width, height: cardHeight } : { ...shape, height: shape.height + jobsLine };
  const radius = cornerRadius(kind, open);
  const [hovered, setHovered] = useState(false);
  const lifted = hovered && !open && kind !== "starting";
  const ear = earWidth(kind, open);
  const bar = state.geometry.barHeight;
  const isCall = kind === "call" || kind === "postCall";

  // Its column has no fixed height while the card is open, so what is measured is the content itself.
  useLayoutEffect(() => {
    const el = column.current;
    if (!natural || !el) return;
    const measure = () => setCardHeight(el.offsetHeight); // layout height: a bounding box is scaled while the side panel's open animation runs
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [natural]);

  // The window follows the island: reported here, because only the page knows the height. At the side the window is the
  // screen and the pill places the panel by its own measure, so there is nothing to report.
  const side = state.placement === "side";
  useEffect(() => {
    if (!natural || cardHeight === null || side) return;
    const reported = { width: size.width, height: Math.max(cardHeight, popupBottom ?? 0) };
    if (window.vocifyIsland) window.vocifyIsland.resize(reported);
    else (window.__islandSizes ??= []).push(reported);
  }, [natural, cardHeight, popupBottom, size.width, side]);

  const style = {
    width: size.width,
    height: size.height,
    "--bar": `${bar}px`,
    "--radius": `${radius}px`,
    // The most the island that sizes itself may take: what the open recording used to measure.
    "--cap": `${Math.min(RECORDING_HEIGHT, Math.round(state.geometry.screenHeight * 0.5))}px`,
  } as CSSProperties;

  return (
    <div
      className="island"
      style={style}
      data-open={open}
      data-mode={kind}
      data-material={state.material}
      data-reduce-motion={state.reduceMotion}
      data-drawn={state.softwareDrawn ? "software" : undefined}
      data-natural={natural}
      data-self-sized={selfSized}
      onMouseEnter={() => {
        setHovered(true);
        act({ name: "pointer", inside: true });
      }}
      onMouseLeave={() => {
        setHovered(false);
        act({ name: "pointer", inside: false });
      }}
    >
      <Background open={open} />
      <div className="column" ref={column}>
        <div
          className="topbar"
          style={{ height: bar, padding: open ? "0 6px" : 0 }}
          title={helpText({ kind, open, stage: state.postCall?.stage ?? null, crmName: state.postCall ? postCallCrmName(state.postCall) : null, pending: state.postCall ? postCallPending(state.postCall) : 0, finishLine: finishLine(state.finish), dialLine: state.mode.kind === "phoneCall" ? CallWording.onPhone(state.mode.name, state.mode.failed).title : dialLine(state.dial) })}
          onClick={() => act({ name: "toggle" })}
        >
          {kind === "starting" && state.geometry.notchWidth === 0 ? (
            // No notch to sit beside: the one spinner is the middle of the pill, not stuck to one end of it.
            <div className="ear" style={{ flex: 1, justifyContent: "center" }} title="Starting the recording" aria-label="Starting the recording">
              <Spinner />
            </div>
          ) : (
            <>
              <div className="ear ear-left" style={{ width: ear, paddingLeft: !open && kind !== "recording" ? 12 : 14 }}>
                <LeftEar state={state} open={open} lifted={lifted} />
              </div>
              <div style={{ minWidth: state.geometry.notchWidth, flex: 1 }} />
              <div className="ear ear-right" style={{ width: ear, paddingRight: !open && isCall ? 10 : 12 }}>
                <RightEar state={state} open={open} lifted={lifted} act={act} />
              </div>
            </>
          )}
        </div>
        {open && <Body state={state} act={act} onPopupExtent={setPopupBottom} compact={selfSized} />}
        {jobsLine > 0 && <JobsLine state={state} act={act} />}
      </div>
      {open && state.countdown && <CountdownLine countdown={state.countdown} />}
      <Rim lifted={lifted} open={open} />
    </div>
  );
}

function Background({ open }: { open: boolean }) {
  return (
    <div className="bg" aria-hidden>
      <div className="bg-tint" />
      <div className="bg-sheen" />
      <div className="bg-strip" />
      <div className="bg-strip-fade" style={{ height: open ? 16 : 0 }} />
    </div>
  );
}

function Rim({ lifted, open }: { lifted: boolean; open: boolean }) {
  return (
    <div className="rim" style={{ opacity: open ? 1 : lifted ? 0.35 : 0 }} aria-hidden>
      <div className="rim-glow" />
      <div className="rim-line" />
    </div>
  );
}

function CountdownLine({ countdown }: { countdown: NonNullable<IslandState["countdown"]> }) {
  const bar = useRef<HTMLDivElement>(null);
  const running = countdown.runningSince !== null;
  const secondsLeft = countdown.remaining - (running ? (Date.now() - (countdown.runningSince as number)) / 1000 : 0);
  const fraction = Math.max(0, Math.min(1, secondsLeft / countdown.total));
  // The line runs out on its own, on the compositor: set where it is now, then let it shrink to nothing.
  useEffect(() => {
    const el = bar.current;
    if (!el) return;
    el.style.transition = "none";
    el.style.transform = `scaleX(${fraction})`;
    if (!running) return;
    void el.offsetWidth;
    el.style.transition = `transform ${Math.max(0, secondsLeft)}s linear`;
    el.style.transform = "scaleX(0)";
  }, [countdown]);
  return (
    <div className="countdown" data-held={!running} aria-hidden>
      <div className="countdown-bar" ref={bar} />
    </div>
  );
}

export function LeftEar({ state, open, lifted }: { state: IslandState; open: boolean; lifted: boolean }) {
  const mode = state.mode;
  switch (mode.kind) {
    case "recording":
      return (
        <div className="row gap6">
          <RecordingDot paused={state.paused} reduceMotion={state.reduceMotion} />
          <Elapsed state={state} />
          <JobsBadge state={state} />
        </div>
      );
    case "stopped":
      return (
        <div className="row gap6">
          <RecordingDot paused reduceMotion={state.reduceMotion} />
          <Elapsed state={state} />
        </div>
      );
    case "call":
      return <CallerIcon caller={mode.caller} />;
    case "finishing":
      return state.finish?.step === "failed" ? <AlertCircle size={12} style={{ color: "var(--warning)" }} /> : <Spinner />;
    case "starting":
      return <Spinner />;
    case "idle": {
      // Calls the dashboard is still finishing: the closed island says so where the mark is (a spinner, or what needs the rep).
      const jobs = open ? null : jobsIndicator(state);
      if (jobs) return jobs.need > 0 ? <PendingBadge count={jobs.need} /> : <Spinner />;
      return <VocifyMark style={{ opacity: lifted || open ? 1 : 0.85 }} />;
    }
    case "dialConfirm":
    case "dialing":
      return <Phone size={11} style={{ color: state.dial?.phase === "ended" ? "var(--secondary)" : "var(--beige)" }} />;
    case "phoneCall":
      return <Phone size={11} style={{ color: mode.failed ? "var(--secondary)" : "var(--beige)" }} />;
    case "postCall": {
      if (open) return <VocifyMark />;
      const stage = state.postCall?.stage;
      if (stage === "writing" || stage === "applying") return <Spinner />;
      if (stage === "done") return <Check size={11} stroke={3.4} style={{ color: "var(--beige)" }} />;
      return <VocifyMark />;
    }
  }
}

/** A page read when Record was pressed may still name the contact or deal: a recording on nothing is said only after this. */
const UNLINKED_AFTER_S = 4;

/** The recording is saved on nothing: no contact, and no deal or company from the page (the dashboard offers to pick one). */
function useUnlinked(state: IslandState): boolean {
  const pick = state.recordingContact;
  const unlinked = state.mode.kind === "recording" && Boolean(pick) && pick!.id === null && !pick!.record;
  const now = useNow(1000, unlinked && elapsedSeconds(state.clock, nowMs()) < UNLINKED_AFTER_S);
  return unlinked && elapsedSeconds(state.clock, now) >= UNLINKED_AFTER_S;
}

/** What a recording warns of on the closed island, the notch's and the pill's: its audio first, then saved on nothing. */
export function RecordingWarning({ state }: { state: IslandState }) {
  const unlinked = useUnlinked(state);
  const es = state.language === "es";
  const warning = state.micSilent
    ? { title: "Your mic isn't sending audio", label: "Your mic isn't sending audio", icon: <AlertCircle size={12} /> }
    : state.callAudioLost
      ? { title: "Not hearing the call: only your mic is recording", label: "Can't hear the call", icon: <AlertCircle size={12} /> }
      : state.transcriptPaused
        ? { title: "Transcript paused: your call is still being recorded", label: "Transcript paused", icon: <AlertCircle size={12} /> }
        : unlinked
          ? { title: es ? "Sin contacto ni deal" : "No contact or deal", label: es ? "Sin contacto ni deal" : "No contact or deal", icon: <UserRound size={12} /> }
          : null;
  if (!warning) return null;
  return (
    <span title={warning.title} aria-label={warning.label} className="warn-icon">
      {warning.icon}
    </span>
  );
}

/** The closed island's "help is ready" mark: today's card, or with the live assistant any point still waiting in Ayuda. */
function liveHelpReady(state: IslandState): boolean {
  return state.live ? state.liveHelp !== false && state.live.points.some((point) => point.outcome === "open") : state.assist !== null;
}

function RightEar({ state, open, lifted, act }: { state: IslandState; open: boolean; lifted: boolean; act: Act }) {
  const mode = state.mode;
  // The Qué decir view's marker: something new the rep has not seen (the sparkle's place, and a line around the island).
  const marker = useHelpMarker(state, open, act);
  switch (mode.kind) {
    case "recording":
      return (
        <div className="row gap7">
          {state.paused ? (
            <span className="paused">Paused</span>
          ) : (
            <>
              <RecordingWarning state={state} />
              {state.live?.view === "say" ? (
                marker && <span className="help-dot-slot"><HelpMarker key={marker} language={state.language} /></span>
              ) : liveHelpReady(state) && !open && (
                <span title="Live help is ready" className="help-ready">
                  <Sparkle size={10} />
                </span>
              )}
              <MicWave state={state} open={open} act={act}>
                <VoiceWave state={state} title={waveTitle(state, open)} />
              </MicWave>
            </>
          )}
          <OpenArrow open={open} />
        </div>
      );
    case "call":
      return open ? (
        <OpenArrow open />
      ) : (
        <RecordDot
          ready={state.recorderReady}
          title={state.recorderReady ? (mode.caller.name ? `Record this ${mode.caller.name} call` : "Record this call") : "Sign in to record"}
          onClick={() => act({ name: "record" })}
        />
      );
    case "stopped":
      return null;
    case "finishing":
      return open ? <OpenArrow open /> : null;
    case "starting":
      return null;
    case "idle":
      return state.onScreen && !open ? (
        <CallGlyph onScreen={state.onScreen} onClick={() => act({ name: "openDialConfirm" })} />
      ) : state.crmBlocked && !open ? (
        <BlockedGlyph browser={state.crmBlocked.browser} onClick={() => act({ name: "toggle" })} />
      ) : (
        <OpenArrow open={open} style={{ opacity: lifted || open ? 1 : 0.8 }} />
      );
    case "dialConfirm":
      return <OpenArrow open />;
    case "dialing":
      if (open) return <OpenArrow open />;
      return state.dial?.phase !== "ended" ? <HangUpDot onClick={() => act({ name: "hangup" })} /> : null;
    case "phoneCall":
      return open ? <OpenArrow open /> : null;
    case "postCall":
      if (open) return <OpenArrow open />;
      return state.postCall && postCallPending(state.postCall) > 0 ? <PendingBadge count={postCallPending(state.postCall)} /> : null;
  }
}

function Body({ state, act, onPopupExtent, compact = false }: { state: IslandState; act: Act; onPopupExtent: (bottom: number | null) => void; compact?: boolean }) {
  const mode = state.mode;
  switch (mode.kind) {
    case "recording":
      // At the side the window is the screen and cannot grow: a dropdown from the foot opens upward where there is no room below.
      return <OpenIsland state={state} act={act} compact={compact} onPopupExtent={compact && state.placement !== "side" ? onPopupExtent : undefined} />;
    case "call":
      return <CallMenu state={state} caller={mode.caller} act={act} />;
    case "stopped":
      return <StoppedMenu title={mode.title} act={act} />;
    case "finishing":
      return <FinishingMenu finish={state.finish} act={act} />;
    case "postCall":
      return state.postCall ? <PostCallCard postCall={state.postCall} act={act} onPopupExtent={onPopupExtent} /> : null;
    case "dialConfirm":
      // The rep left the record while the row was open: the island goes back to rest, not blank.
      return state.onScreen ? <DialConfirmMenu onScreen={state.onScreen} ready={state.recorderReady} act={act} /> : <IdleMenu ready={state.recorderReady} onScreen={null} act={act} />;
    case "dialing":
      return state.dial ? <DialingMenu dial={state.dial} act={act} /> : null;
    case "phoneCall":
      return <PhoneCallMenu name={mode.name} failed={mode.failed} act={act} />;
    default:
      return <IdleMenu ready={state.recorderReady} onScreen={state.onScreen} meeting={state.meeting} crmBlocked={state.crmBlocked} act={act} />;
  }
}

/* ---------- menus ---------- */

/** An offer's row (a call, or a meeting about to start) and, under a hairline, what happened with them lately. */
function Offer({ brief, children }: { brief: OnScreenBrief | null | undefined; children: ReactNode }) {
  if (!brief) return <div className="menu">{children}</div>;
  return (
    <div className="offer">
      <div className="menu offer-row">{children}</div>
      <div className="offer-brief">
        {brief.state === "loading" ? (
          <>
            <div className="recent-label">Recent activity</div>
            <RecentLoading />
          </>
        ) : (
          <BriefBody lines={brief.lines} company={brief.company ?? null} />
        )}
      </div>
    </div>
  );
}

/** Two quiet bars while the summary is read (the words are for screen readers). */
function RecentLoading() {
  return (
    <div className="recent-loading" aria-live="polite">
      <span className="sr-only">Reading recent activity</span>
      <span className="recent-bar" />
      <span className="recent-bar" style={{ width: "62%" }} />
    </div>
  );
}

/** The contact's recent activity, then what others at its company said; either can be missing. */
function BriefBody({ lines, company, labelled = true }: { lines: BriefLine[]; company: CompanyBrief | null; labelled?: boolean }) {
  return (
    <>
      {lines.length > 0 && (
        <>
          {labelled && <div className="recent-label">Recent activity</div>}
          <RecentLines lines={lines} />
        </>
      )}
      {company && <CompanySection company={company} />}
    </>
  );
}

/** Every line in full: what it is about, the line (after who it was with, for the company's), and when; a line
 * without a kind or date shows the text alone. */
function RecentLines({ lines }: { lines: BriefLine[] }) {
  return (
    <div className="recent-lines" aria-live="polite">
      {lines.map((line) => (
        <RecentRow key={`${line.who ?? ""}${line.text}`} type={line.type} at={line.at} who={line.who ?? null} text={line.text} />
      ))}
    </div>
  );
}

function RecentRow({ type, at, who, text, className }: { type: BriefKind | null; at: string | null; who: string | null; text: string | null; className?: string }) {
  const now = new Date(useNow(60_000, true));
  const when = briefWhen({ type, at }, now);
  return (
    <div className={className ? `recent-line ${className}` : "recent-line"}>
      <span className="recent-icon" title={type ? BRIEF_KIND_LABEL[type] : undefined}>
        {type && <BriefKindIcon kind={type} />}
      </span>
      <span className="recent-text">
        {who && <span className="recent-who">{who}</span>}
        {who && text && <span className="recent-sep"> · </span>}
        {text}
      </span>
      {when && <span className="recent-when">{when}</span>}
    </div>
  );
}

/**
 * What was already said with other people at the contact's company, so the rep does not pitch from scratch. At rest
 * one row says who was last in touch and when (always visible: that is the warning); the summary's lines on what
 * they discussed open on request.
 */
function CompanySection({ company }: { company: CompanyBrief }) {
  const [open, setOpen] = useState(false);
  const key = `${company.name}|${company.latest?.who}|${company.latest?.at}|${company.lines.map((line) => line.text).join("|")}`;
  // Another contact's company starts folded.
  useEffect(() => setOpen(false), [key]);
  const canOpen = company.lines.length > 0;
  const others = company.people - (company.latest?.who ? 1 : 0);
  const latestWho = company.latest?.who ?? "Filed on the company";
  const label = company.name ? `Others at ${company.name}` : "Others at the company";
  return (
    <div className="company-brief">
      {canOpen ? (
        <button
          type="button"
          className="recent-label company-toggle"
          aria-expanded={open}
          title={open ? "Show less" : "What they discussed"}
          onClick={(event) => {
            event.stopPropagation();
            setOpen((was) => !was);
          }}
        >
          <span>{label}</span>
          <ChevronDown size={8} style={{ transform: open ? "none" : "rotate(-90deg)", transition: "transform 150ms" }} />
        </button>
      ) : (
        <div className="recent-label">{label}</div>
      )}
      {open ? (
        <RecentLines lines={company.lines} />
      ) : (
        <RecentRow
          className="company-latest"
          type={company.latest?.type ?? null}
          at={company.latest?.at ?? null}
          who={null}
          text={others > 0 ? `${latestWho} and ${others} ${others === 1 ? "other" : "others"}` : latestWho}
        />
      )}
    </div>
  );
}

const BRIEF_KIND_LABEL: Record<BriefKind, string> = {
  call: "Call",
  email: "Email",
  note: "Note",
  meeting: "Meeting",
  task: "Task",
  vocify_conversation: "Vocify conversation",
  company: "Company",
};

function BriefKindIcon({ kind }: { kind: BriefKind }) {
  switch (kind) {
    case "call":
      return <PhoneOutline size={11} />;
    case "email":
      return <Mail size={11} />;
    case "note":
      return <FileText size={11} />;
    case "meeting":
      return <Calendar size={11} />;
    case "task":
      return <CheckCircle size={11} />;
    case "vocify_conversation":
      return <Waveform size={11} />;
    case "company":
      return <Building size={11} />;
  }
}

/**
 * During the call: what happened with the contact before. In full while nobody has spoken yet (there is nothing else
 * to read); once the conversation starts it folds to one line above it, so the call has the space, and opens on request.
 */
function BeforeThisCall({ lines, company, talking }: { lines: BriefLine[]; company: CompanyBrief | null; talking: boolean }) {
  // The rep's own choice wins over the automatic fold, for the rest of the call.
  const [picked, setPicked] = useState<boolean | null>(null);
  const open = picked ?? !talking;
  const latest = lines[0]?.text ?? company?.latest?.who ?? null;
  const more = lines.length + (company ? 1 : 0) - 1;
  return (
    <div className="before-call" data-open={open}>
      <button
        type="button"
        className="recent-label before-call-toggle"
        aria-expanded={open}
        title={open ? "Show less" : "What happened before this call"}
        onClick={(event) => {
          event.stopPropagation();
          setPicked(!open);
        }}
      >
        <ChevronDown size={8} style={{ transform: open ? "none" : "rotate(-90deg)", transition: "transform 150ms" }} />
        <span>Before this call</span>
        {!open && latest && <span className="before-call-latest">{latest}</span>}
        {!open && more > 0 && <span className="before-call-more">+{more}</span>}
      </button>
      <div className="before-call-fold" aria-hidden={!open}>
        <div className="before-call-body">
          <BriefBody lines={lines} company={company} labelled={false} />
        </div>
      </div>
    </div>
  );
}

function IdleMenu({
  ready,
  onScreen,
  meeting,
  crmBlocked,
  act,
}: {
  ready: boolean;
  onScreen: OnScreenCall | null;
  meeting?: IslandMeeting | null;
  crmBlocked?: IslandState["crmBlocked"];
  act: Act;
}) {
  if (meeting) return <MeetingSoonMenu meeting={meeting} ready={ready} act={act} />;
  if (!onScreen && crmBlocked) return <CrmBlockedMenu browser={crmBlocked.browser} act={act} />;
  return (
    <Offer brief={onScreen?.brief}>
      {onScreen ? (
        <>
          <OnScreenOffer onScreen={onScreen} act={act} />
          <QuietRecordButton title="Record" ready={ready} besideCall onClick={() => act({ name: "record" })} />
        </>
      ) : (
        <>
          <QuietRecordButton title="Record" ready={ready} onClick={() => act({ name: "record" })} />
          <div className="grow" />
        </>
      )}
      <IconButton help="Open Vocify" onClick={() => act({ name: "openApp" })}>
        <ArrowUpRight size={12} />
      </IconButton>
    </Offer>
  );
}

/** A meeting about to start (from the calendar): who it is with, its title, when and where, and what
 * happened with them lately; Join opens the call, Record starts the recording. Same as MeetingSoonMenu in MeetingPill.swift. */
function MeetingSoonMenu({ meeting, ready, act }: { meeting: IslandMeeting; ready: boolean; act: Act }) {
  const now = useNow(15_000, true);
  return (
    <Offer brief={meeting.brief}>
      <div className="menu-stack">
        <MeetingWho who={meeting.who} />
        {/* A long title gives way ("…", in full on hover); when and where always show in full. */}
        <span className="menu-line meeting-line">
          {meeting.title && (
            <span className="meeting-title" title={meeting.title}>
              {meeting.title}
            </span>
          )}
          <span className="meeting-place">{MeetingWording.place(meeting, now)}</span>
        </span>
      </div>
      <div className="grow" />
      {meeting.url && (
        <PrimaryActionButton title="Join" help="Open the meeting" onClick={() => act({ name: "joinMeeting" })}>
          <Video size={10} />
        </PrimaryActionButton>
      )}
      <QuietRecordButton title="Record" ready={ready} besideCall onClick={() => act({ name: "record" })} />
      <IconButton help="Dismiss" onClick={() => act({ name: "dismissMeeting" })}>
        <Close size={11} />
      </IconButton>
    </Offer>
  );
}

/** "Marta García +2": a long name gives way ("…", in full on hover), the "+2" always shows. */
function MeetingWho({ who }: { who: string }) {
  const [, name, more] = /^(.*?)(\s\+\d+)?$/.exec(who) ?? [who, who, undefined];
  return (
    <span className="menu-title meeting-who" title={who}>
      <span className="meeting-who-name">{name}</span>
      {more && <span className="meeting-who-more">{more}</span>}
    </span>
  );
}

function CallMenu({ state, caller, act }: { state: IslandState; caller: { name: string | null }; act: Act }) {
  const label = state.callContact ?? (caller.name ? `${caller.name} call` : "Call in progress");
  return (
    <div className="menu">
      <span className="menu-title" data-dim={state.callContact === null}>{label}</span>
      <div className="grow" />
      <QuietRecordButton title="Record" ready={state.recorderReady} onClick={() => act({ name: "record" })} />
      {state.onScreen && (
        <IconButton help={CallWording.glyphHelp(state.onScreen)} onClick={() => act({ name: "openDialConfirm" })}>
          <Phone size={11} />
        </IconButton>
      )}
      <IconButton help="Skip this call" onClick={() => act({ name: "dismissCall" })}>
        <Close size={11} />
      </IconButton>
    </div>
  );
}

function StoppedMenu({ title, act }: { title: string; act: Act }) {
  return (
    <div className="menu">
      <span className="menu-title">{title}</span>
      <div className="grow" />
      <IconButton help="Discard this recording" onClick={() => act({ name: "discard" })}>
        <Trash size={11} />
      </IconButton>
      <button type="button" className="text-action" title="Keep recording this call" onClick={() => act({ name: "resume" })}>
        <Play size={10} />
        <span>Resume</span>
      </button>
      <PrimaryActionButton title="Finish" help="End the call and write its update" onClick={() => act({ name: "finish" })}>
        <Check size={9} />
      </PrimaryActionButton>
    </div>
  );
}

/** The recording ended and its memo isn't being written yet: where the call is, and when it couldn't be sent, a way to Vocify, where the meeting is kept. */
function FinishingMenu({ finish, act }: { finish: IslandState["finish"]; act: Act }) {
  return (
    <div className="menu">
      <span className="menu-title menu-title-wrap">{finishLine(finish)}</span>
      <div className="grow" />
      {finish?.step === "failed" && (
        <>
          <PrimaryActionButton title="Open Vocify" help="See the meeting in Vocify" onClick={() => act({ name: "openApp" })}>
            <ArrowUpRight size={9} />
          </PrimaryActionButton>
          <IconButton help="Dismiss" onClick={() => act({ name: "dismissFinish" })}>
            <Close size={11} />
          </IconButton>
        </>
      )}
    </div>
  );
}

/* ---------- calling the CRM contact on screen ---------- */

function dialLine(dial: DialIslandState | null): string | undefined {
  if (!dial) return undefined;
  return dial.phase === "ended" ? CallWording.ended(dial) : CallWording.dialing(dial);
}

/** The phone beside the mark: the CRM contact on screen can be called. Dimmed when it can't; the confirm row says why. */
/** Where the call icon would be: macOS won't let Vocify read the browser in front, so it can't offer a call. */
export function BlockedGlyph({ browser, onClick }: { browser: string; onClick: () => void }) {
  const help = `Vocify can't see your ${browser} tabs`;
  return (
    <button
      type="button"
      className="call-glyph blocked-glyph"
      title={help}
      aria-label={help}
      onClick={(event) => {
        event.stopPropagation();
        onClick();
      }}
    >
      <ExclamationCircle size={11} />
    </button>
  );
}

/** Why there is no call offer, and Fix: the dashboard shows how to allow it (one click to the right Settings page). */
function CrmBlockedMenu({ browser, act }: { browser: string; act: Act }) {
  return (
    <div className="menu">
      <div className="menu-stack">
        <span className="menu-title">Vocify can't see your {browser} tabs</span>
        <span className="menu-line">Allow it to call the contact you have open</span>
      </div>
      <div className="grow" />
      <PrimaryActionButton title="Fix" help="Open Vocify to allow it" onClick={() => act({ name: "fixCrmAccess" })}>
        <ArrowUpRight size={9} />
      </PrimaryActionButton>
    </div>
  );
}

export function CallGlyph({ onScreen, onClick }: { onScreen: OnScreenCall; onClick: () => void }) {
  const help = CallWording.glyphHelp(onScreen);
  return (
    <button
      type="button"
      className="call-glyph"
      data-callable={onScreen.state === "callable"}
      title={help}
      aria-label={help}
      onClick={(event) => {
        event.stopPropagation();
        onClick();
      }}
    >
      <Phone size={10} />
    </button>
  );
}

/** Who would be called and from which number, and Call (or what is missing). */
function OnScreenOffer({ onScreen, act }: { onScreen: OnScreenCall; act: Act }) {
  const copy = CallWording.confirm(onScreen);
  return (
    <>
      <div className="menu-stack">
        <span className="menu-title">{copy.title}</span>
        <span className="menu-line">{copy.line}</span>
      </div>
      <div className="grow" />
      {copy.button &&
        (onScreen.state === "no_caller_id" ? (
          <PrimaryActionButton title={copy.button} help="Verify a number in Vocify" onClick={() => act({ name: "openCalling" })}>
            <ArrowUpRight size={9} />
          </PrimaryActionButton>
        ) : (
          <PrimaryActionButton title={copy.button} help={CallWording.callHelp(onScreen)} onClick={() => act({ name: "dial" })}>
            <Phone size={9} />
          </PrimaryActionButton>
        ))}
    </>
  );
}

/** Who would be called and from which number; one click calls. */
function DialConfirmMenu({ onScreen, ready, act }: { onScreen: OnScreenCall; ready: boolean; act: Act }) {
  // Closing is the bar's chevron, as everywhere else on the island.
  return (
    <Offer brief={onScreen.brief}>
      <OnScreenOffer onScreen={onScreen} act={act} />
      <QuietRecordButton title="Record" ready={ready} besideCall onClick={() => act({ name: "record" })} />
    </Offer>
  );
}

/** Connecting or ringing: who, and Cancel. Missed: why it ended. Answered, the island is the recording's (see `OpenIsland`). */
function DialingMenu({ dial, act }: { dial: DialIslandState; act: Act }) {
  const ended = dial.phase === "ended";
  const row = (
    <>
      <span className="menu-title" data-dim={ended}>{ended ? CallWording.ended(dial) : CallWording.dialing(dial)}</span>
      <div className="grow" />
      {!ended && <HangUpButton title="Cancel" onClick={() => act({ name: "hangup" })} />}
    </>
  );
  // While it connects or rings, what happened with the contact lately stays under "Calling…".
  if (ended || (!dial.brief && !dial.companyBrief)) return <div className="menu">{row}</div>;
  return (
    <div className="offer">
      <div className="menu offer-row">{row}</div>
      <div className="offer-brief">
        <BriefBody lines={dial.brief ?? []} company={dial.companyBrief} />
      </div>
    </div>
  );
}

/** A call opened on the rep's phone: who, until it connects (Cancel stops waiting); never connected, how to set it up. */
function PhoneCallMenu({ name, failed, act }: { name: string | null; failed: boolean; act: Act }) {
  const copy = CallWording.onPhone(name, failed);
  return (
    <div className="menu">
      <div className="menu-stack">
        <span className="menu-title" data-dim={failed}>{copy.title}</span>
        <span className="menu-line">{copy.line}</span>
      </div>
      <div className="grow" />
      {failed ? (
        <PrimaryActionButton title="Set up" help="How to call from your phone" onClick={() => act({ name: "setUpPhone" })}>
          <ArrowUpRight size={9} />
        </PrimaryActionButton>
      ) : (
        <IconButton help="Stop waiting for the call" onClick={() => act({ name: "cancelPhoneCall" })}>
          <Close size={11} />
        </IconButton>
      )}
    </div>
  );
}

/** An answered Vocify call: mute, keypad, hang up (in place of Pause and Stop). */
function CallBar({ dial, keypadOpen, keypadButton, act }: { dial: DialIslandState; keypadOpen: boolean; keypadButton: RefObject<HTMLButtonElement | null>; act: Act }) {
  return (
    <>
      <CircleButton help={dial.muted ? "Unmute" : "Mute"} onClick={() => act({ name: "toggleMute" })}>
        {dial.muted ? <MicSlash size={11} /> : <Mic size={11} />}
      </CircleButton>
      <CircleButton
        help={keypadOpen ? "Hide keypad" : "Keypad"}
        active={keypadOpen}
        buttonRef={keypadButton}
        onClick={(event) => {
          event.stopPropagation();
          act({ name: "keypad", open: !keypadOpen });
        }}
      >
        <Keypad size={10} />
      </CircleButton>
      <HangUpButton title="Hang up" onClick={() => act({ name: "hangup" })} />
    </>
  );
}

function HangUpButton({ title, onClick }: { title: string; onClick: () => void }) {
  return (
    <button
      type="button"
      className="stop-button"
      title={title}
      aria-label={title}
      onClick={(event) => {
        event.stopPropagation();
        onClick();
      }}
    >
      <PhoneDown size={11} />
      <span>{title}</span>
    </button>
  );
}

/** The closed island while it rings: hang up without opening it. */
export function HangUpDot({ onClick }: { onClick: () => void }) {
  return (
    <button
      type="button"
      className="hangup-dot"
      title="Cancel the call"
      aria-label="Cancel the call"
      onClick={(event) => {
        event.stopPropagation();
        onClick();
      }}
    >
      <PhoneDown size={10} />
    </button>
  );
}

const KEYPAD_ROWS = [["1", "2", "3"], ["4", "5", "6"], ["7", "8", "9"], ["*", "0", "#"]];
/** How many tapped keys the display keeps (the newest). */
const KEYPAD_SHOWN = 12;

/** Digits for phone menus (press 1 for sales…), sent as the call's tones. It floats over the call under its button,
 * so the conversation keeps its place; the display shows what was tapped, since the tones themselves are silent here. */
function KeypadPopover({ anchor, onDigit, onClose, onExtent, align = "start" }: { anchor: Anchor; onDigit: (digit: string) => void; onClose: () => void; onExtent?: (bottom: number | null) => void; /** "end": opened from the right of the bar at the foot. */ align?: "start" | "end" }) {
  const [tapped, setTapped] = useState("");
  return (
    <FloatMenu anchor={anchor} width={160} maxHeight={240} role="group" align={align} onClose={onClose} onExtent={onExtent} label="Keypad">
      <div className="dial-display" aria-live="polite">{tapped}</div>
      <div className="dial-pad">
        {KEYPAD_ROWS.flat().map((digit) => (
          <button
            key={digit}
            type="button"
            className="dial-key"
            aria-label={digit}
            onClick={() => {
              setTapped((so) => (so + digit).slice(-KEYPAD_SHOWN));
              onDigit(digit);
            }}
          >
            {digit}
          </button>
        ))}
      </div>
    </FloatMenu>
  );
}

/* ---------- open recording ---------- */

/**
 * `compact`: the island sizes itself (Qué decir under the notch, 2026-11-16; at the side too, 2026-11-19). There is no controls row: what controls the
 * call sits at the right of the bar at the foot, always in the same place (pause and stop on a recording; mute, keypad
 * and hang up on a call dialled from the island), with one menu for the rest (copy the transcript, live help, open
 * Vocify); the call type is at the top of Pasos. A dropdown opened from the foot reaches past the island, so the window
 * grows to include it (`onPopupExtent`).
 */
export function OpenIsland({ state, act, compact = false, onPopupExtent }: { state: IslandState; act: Act; compact?: boolean; onPopupExtent?: (bottom: number | null) => void }) {
  const [typeAnchor, setTypeAnchor] = useState<Anchor | null>(null);
  const [moreAnchor, setMoreAnchor] = useState<Anchor | null>(null);
  const closeMore = useCallback(() => setMoreAnchor(null), []);
  const closeType = useCallback(() => setTypeAnchor(null), []);
  const keypadButton = useRef<HTMLButtonElement>(null);
  const [keypadAnchor, setKeypadAnchor] = useState<Anchor | null>(null);
  // The keypad opens under its own button, wherever the open state came from.
  useLayoutEffect(() => {
    setKeypadAnchor(state.keypadOpen && keypadButton.current ? anchorOf(keypadButton.current) : null);
  }, [state.keypadOpen]);
  const closeKeypad = useCallback(() => act({ name: "keypad", open: false }), [act]);
  const menu = state.typeMenu;
  const hasBrief = Boolean(state.dial?.brief?.length || state.dial?.companyBrief);
  // The other side's voices, when the dashboard tells them apart: a name above a line then opens the list to fix it.
  const voiceMenu = useMemo<VoiceMenu | undefined>(
    () => (state.voices?.length ? { voices: state.voices, people: state.people ?? [], team: state.team ?? [], act, language: state.language } : undefined),
    [state.voices, state.people, state.team, state.language, act],
  );
  const callControls = state.dial ? (
    <CallBar dial={state.dial} keypadOpen={state.keypadOpen} keypadButton={keypadButton} act={act} />
  ) : (
    <>
      <CircleButton help={state.paused ? "Resume recording" : "Pause recording"} onClick={() => act({ name: "togglePause" })}>
        {state.paused ? <Play size={10} /> : <Pause size={10} />}
      </CircleButton>
      <StopButton onClick={() => act({ name: "stop" })} />
    </>
  );
  const typeControl = menu ? (
    <TypeControl
      menu={menu}
      language={state.language}
      reduceMotion={state.reduceMotion}
      listOpen={typeAnchor !== null}
      onOpenList={(target) => setTypeAnchor((open) => (open ? null : anchorOf(target)))}
      onUndo={() => act({ name: "undoCallType" })}
    />
  ) : null;
  const es = state.language === "es";
  const more = (
    <button
      type="button"
      className="icon-button more-button"
      title={es ? "Más" : "More"}
      aria-label={es ? "Más" : "More"}
      aria-expanded={moreAnchor !== null}
      onClick={(event) => {
        event.stopPropagation();
        const target = event.currentTarget;
        setMoreAnchor((open) => (open ? null : anchorOf(target)));
      }}
    >
      <svg width={12} height={12} viewBox="0 0 24 24" fill="currentColor" aria-hidden>
        <circle cx="5" cy="12" r="1.9" />
        <circle cx="12" cy="12" r="1.9" />
        <circle cx="19" cy="12" r="1.9" />
      </svg>
    </button>
  );
  return (
    <div className={state.live ? "open-island live" : "open-island"} data-compact={compact}>
      {!compact && <div className="controls">
        {callControls}
        {typeControl}
        <div className="grow" />
        {state.turns.length > 0 && <CopyButton text={() => transcriptText(state.turns)} help="Copy the transcript" />}
        {state.liveHelp !== null && <LiveHelpToggle on={state.liveHelp} onClick={() => act({ name: "toggleLiveHelp" })} />}
        <IconButton help="Open Vocify" onClick={() => act({ name: "openApp" })}>
          <ArrowUpRight size={12} />
        </IconButton>
      </div>}
      {typeAnchor && menu && (
        <FloatMenu anchor={typeAnchor} width={190} maxHeight={groupedMenuHeight(menu)} onClose={closeType} onExtent={onPopupExtent} label="Call type">
          {menu.prep ? (
            // The contact's preparation first: the call runs on it, its milestones are the steps.
            <>
              <MenuRow
                icon={<Target size={11} />}
                label={menu.prep.label}
                selected={menu.prep.checked}
                onPick={() => {
                  act({ name: "pickCallType", key: menu.prep!.key });
                  setTypeAnchor(null);
                }}
              />
              <div className="hairline menu-divider" />
            </>
          ) : null}
          {menu.channel?.groups ? (
            // One list: each channel's types under its heading (a type of both is under both), then the ones of no channel.
            <>
              {menu.channel.groups.filter((group) => group.rows.length > 0).map((group, index) => (
                <Fragment key={group.key}>
                  {index > 0 && <div className="hairline menu-divider" />}
                  <div className="menu-heading">
                    {group.key === "call" ? <Phone size={10} /> : <Video size={10} />}
                    <span>{group.label}</span>
                  </div>
                  {group.rows.map((row) => (
                    <MenuRow
                      key={row.key}
                      label={row.label}
                      selected={row.checked}
                      onPick={() => {
                        act({ name: "pickCallType", key: row.key, channel: group.key });
                        setTypeAnchor(null);
                      }}
                    />
                  ))}
                </Fragment>
              ))}
              {(menu.channel.general ?? []).length > 0 && <div className="hairline menu-divider" />}
              {(menu.channel.general ?? []).map((row) => (
                <MenuRow
                  key={row.key}
                  label={row.label}
                  selected={row.checked}
                  onPick={() => {
                    act({ name: "pickCallType", key: row.key });
                    setTypeAnchor(null);
                  }}
                />
              ))}
            </>
          ) : (
            <>
              {menu.channel && (
                <>
                  {menu.channel.rows.map((row) => (
                    <MenuRow
                      key={row.key}
                      icon={row.key === "call" ? <Phone size={11} /> : <Video size={11} />}
                      label={row.label}
                      selected={row.checked}
                      onPick={() => {
                        // The menu stays open: switching the channel changes the types listed under it.
                        if (!row.checked) act({ name: "pickChannel", kind: row.key });
                      }}
                    />
                  ))}
                  <div className="hairline menu-divider" />
                </>
              )}
              {menu.rows.map((row) => (
                <MenuRow
                  key={row.key}
                  label={row.label}
                  selected={row.checked}
                  onPick={() => {
                    act({ name: "pickCallType", key: row.key });
                    setTypeAnchor(null);
                  }}
                />
              ))}
            </>
          )}
          {menu.profiles && (
            // Whose live help the call gets: the company's own, or a demo buyer switched on for demos.
            <>
              <div className="hairline menu-divider" />
              <div className="menu-heading">
                <Building size={10} />
                <span>{es ? "Ayuda como" : "Help as"}</span>
              </div>
              {menu.profiles.rows.map((row) => (
                <MenuRow
                  key={row.key ?? "own"}
                  label={row.label}
                  selected={row.checked}
                  onPick={() => {
                    act({ name: "pickProfile", key: row.key });
                    setTypeAnchor(null);
                  }}
                />
              ))}
            </>
          )}
        </FloatMenu>
      )}
      {state.keypadOpen && state.dial?.phase === "active" && keypadAnchor && (
        <KeypadPopover anchor={keypadAnchor} onDigit={(digit) => act({ name: "digit", digit })} onClose={closeKeypad} onExtent={onPopupExtent} align={compact ? "end" : "start"} />
      )}
      {compact && moreAnchor && (
        <FloatMenu anchor={moreAnchor} width={212} align="end" role="group" onClose={closeMore} onExtent={onPopupExtent} label={es ? "Más" : "More"}>
          {state.turns.length > 0 && (
            <MenuRow icon={<Copy size={11} />} label={es ? "Copiar la transcripción" : "Copy the transcript"} selected={false} onPick={() => { void copyText(transcriptText(state.turns)); setMoreAnchor(null); }} />
          )}
          {state.liveHelp !== null && <MenuRow icon={<Sparkle size={11} />} label={es ? "Ayuda en vivo" : "Live help"} selected={state.liveHelp} onPick={() => act({ name: "toggleLiveHelp" })} />}
          <MenuRow icon={<ArrowUpRight size={11} />} label={es ? "Abrir Vocify" : "Open Vocify"} selected={false} onPick={() => { act({ name: "openApp" }); setMoreAnchor(null); }} />
        </FloatMenu>
      )}
      {state.micSilent && !state.paused ? <MicSilentLine state={state} /> : state.callAudioLost && !state.paused ? <CallAudioLostLine /> : state.transcriptPaused && !state.paused ? <TranscriptPausedLine /> : <MicNoticeLine state={state} />}
      {state.live?.view === "say" ? (
        // The live assistant, "Qué decir": what to say on top, the transcript, and the asks at the foot.
        <SayBody
          state={state}
          act={act}
          compact={compact}
          typeControl={compact ? typeControl : null}
          controls={compact ? <>{callControls}{more}</> : null}
          transcript={(marks) => (
            <>
              {hasBrief && state.dial && <BeforeThisCall lines={state.dial.brief ?? []} company={state.dial.companyBrief ?? null} talking={state.turns.length > 0} />}
              <TranscriptScroll turns={state.turns} reduceMotion={state.reduceMotion} marks={marks} voices={voiceMenu} />
            </>
          )}
        />
      ) : state.live ? (
        // The live assistant: tabs, views and the bar. The transcript is its first view, as it was.
        <LiveBody
          state={state}
          act={act}
          transcript={
            <>
              {hasBrief && state.dial && <BeforeThisCall lines={state.dial.brief ?? []} company={state.dial.companyBrief ?? null} talking={state.turns.length > 0} />}
              <TranscriptScroll turns={state.turns} reduceMotion={state.reduceMotion} voices={voiceMenu} />
            </>
          }
        />
      ) : (
        <>
          {state.liveHelp !== false && <HelpSection current={state.assist} earlier={state.lastHelp} />}
          <div className="hairline" />
          {hasBrief && state.dial && <BeforeThisCall lines={state.dial.brief ?? []} company={state.dial.companyBrief ?? null} talking={state.turns.length > 0} />}
          <TranscriptScroll turns={state.turns} reduceMotion={state.reduceMotion} voices={voiceMenu} />
        </>
      )}
    </div>
  );
}

function MicSilentLine({ state }: { state: IslandState }) {
  return (
    <div className="lost-line">
      <AlertCircle size={11} style={{ color: "var(--warning)", marginTop: 2 }} />
      <div>
        <div className="lost-title">Your mic isn't sending audio</div>
        <div className="lost-body">{micSilentBody(state) ?? "Check it isn't muted and that the right input is selected."}</div>
      </div>
    </div>
  );
}

function TranscriptPausedLine() {
  return (
    <div className="lost-line">
      <AlertCircle size={11} style={{ color: "var(--warning)", marginTop: 2 }} />
      <div>
        <div className="lost-title">Transcript paused</div>
        <div className="lost-body">We may be updating our servers. Your call is still being recorded.</div>
      </div>
    </div>
  );
}

function CallAudioLostLine() {
  return (
    <div className="lost-line">
      <AlertCircle size={11} style={{ color: "var(--warning)", marginTop: 2 }} />
      <div>
        <div className="lost-title">Not hearing the call</div>
        <div className="lost-body">Only your mic is recording. Check the call's sound plays on this computer.</div>
      </div>
    </div>
  );
}

function HelpSection({ current, earlier }: { current: Assist | null; earlier: Assist | null }) {
  const shown = current ?? earlier;
  const retired = current === null;
  const heading = !shown ? "Live help" : retired ? "Earlier" : shown.label || "Live help";
  return (
    <div className="help" style={{ opacity: retired && shown ? 0.55 : 1 }}>
      <div className="help-heading" data-retired={retired}>
        <Sparkle size={9} style={{ opacity: retired ? 0.5 : 1 }} />
        <span>{heading}</span>
      </div>
      {shown ? (
        <>
          {shown.bridge !== "" && <div className="help-bridge">“{shown.bridge}”</div>}
          {shown.drafting ? (
            <div className="help-drafting">
              {shown.bridge === "" && <span className="dim">Preparing a reply</span>}
              <TypingDots />
            </div>
          ) : (
            shown.sayThis !== "" && <div className="help-say">{shown.sayThis}</div>
          )}
        </>
      ) : (
        <div className="help-empty">Answers show up here when they ask or push back.</div>
      )}
    </div>
  );
}

const FOLLOW_SLACK = 120;
/**
 * Lines the island draws during a call: the latest ones. A call that drew every line grew the island with every minute
 * (a rep's Windows PC, 2026-11-17). Earlier lines stay in the transcript (copy takes them all) and show on demand.
 */
const ISLAND_WINDOW = 40;
/** The glide covers what is left to the latest line on this time constant (ms): it lands in about a fifth of a second. */
const GLIDE_MS = 60;
/** A glide that got no frames (a window the system stopped painting) still ends at the latest line by then. */
const GLIDE_LIMIT_MS = 400;

/**
 * The conversation, kept at its latest line while the rep is reading there. New words make the view glide down
 * instead of snapping a line at a time, and only the rep's own scrolling (wheel, scrollbar) lets go of the latest line:
 * the view's own movement never does.
 */
function TranscriptScroll({ turns, reduceMotion, marks, voices }: { turns: Turn[]; reduceMotion: boolean; marks?: TranscriptMarks; voices?: VoiceMenu }) {
  const ref = useRef<HTMLDivElement>(null);
  // The tap is the same function for the life of the list: a row is not drawn again for a new closure.
  const tapFor = useRef(marks?.onTap ?? null);
  tapFor.current = marks?.onTap ?? null;
  const tap = useCallback((turnId: string) => tapFor.current?.(turnId), []);
  const followingRef = useRef(true);
  const [following, setFollowing] = useState(true);
  const glide = useRef<{ frame: number; limit: ReturnType<typeof setTimeout> } | null>(null);
  // Turns already there when the transcript opens just show; the ones that arrive after it come in.
  const opened = useRef(false);
  const [showEarlier, setShowEarlier] = useState(false);
  // A new call (an empty transcript) draws its latest lines again.
  if (showEarlier && turns.length === 0) setShowEarlier(false);
  const hidden = showEarlier ? 0 : Math.max(0, turns.length - ISLAND_WINDOW);
  useEffect(() => {
    opened.current = true;
  }, []);

  const stopGlide = useCallback(() => {
    if (!glide.current) return;
    cancelAnimationFrame(glide.current.frame);
    clearTimeout(glide.current.limit);
    glide.current = null;
  }, []);

  const jump = useCallback(() => {
    stopGlide();
    const el = ref.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [stopGlide]);

  /** To the latest line: gliding when it is near and frames are running, at once otherwise (tests pin the clock). */
  const follow = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    const left = () => el.scrollHeight - el.clientHeight - el.scrollTop;
    const still = reduceMotion || window.__fixedNow !== undefined || document.visibilityState !== "visible";
    if (still || left() > el.clientHeight) return jump();
    // A glide already under way just has further to go: its limit starts again with the new words.
    if (glide.current) {
      clearTimeout(glide.current.limit);
      glide.current.limit = setTimeout(jump, GLIDE_LIMIT_MS);
      return;
    }
    if (left() < 1) return;
    let last = performance.now();
    // The position is kept here: the element rounds what it is given, and a glide that read it back would stall.
    let at = el.scrollTop;
    const step = (now: number) => {
      const current = glide.current;
      if (!current) return;
      const rest = el.scrollHeight - el.clientHeight - at;
      if (rest < 0.5) return jump();
      at += rest * (1 - Math.exp(-(now - last) / GLIDE_MS));
      last = now;
      // Whole pixels only: text drawn between two pixels is redrawn blurred on every step.
      el.scrollTop = Math.round(at);
      current.frame = requestAnimationFrame(step);
    };
    glide.current = { frame: requestAnimationFrame(step), limit: setTimeout(jump, GLIDE_LIMIT_MS) };
  }, [jump, reduceMotion]);

  const onScroll = () => {
    const el = ref.current;
    // The glide's own movement says nothing about where the rep wants to read.
    if (!el || glide.current) return;
    const next = el.scrollHeight - el.scrollTop - el.clientHeight <= FOLLOW_SLACK;
    if (next !== followingRef.current) {
      followingRef.current = next;
      setFollowing(next);
    }
  };

  /** The rep took the scroll (wheel up, or the scrollbar): the view stops moving under them. */
  const letGo = () => {
    stopGlide();
    onScroll();
  };

  useLayoutEffect(() => {
    if (followingRef.current) follow();
  }, [turns, follow]);

  // The viewport shrinks when the type list opens and the content grows as words stream in:
  // either way, a reader who is at the latest line stays there (the Swift view anchors to the bottom).
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const observer = new ResizeObserver(() => {
      if (followingRef.current) follow();
    });
    observer.observe(el);
    if (el.firstElementChild) observer.observe(el.firstElementChild);
    return () => {
      observer.disconnect();
      stopGlide();
    };
  }, [follow, stopGlide]);

  return (
    <div className="transcript-wrap">
      <div
        className="transcript"
        ref={ref}
        onScroll={onScroll}
        onWheel={(event) => {
          if (event.deltaY < 0) letGo();
        }}
        onPointerDown={(event) => {
          if (event.target === ref.current) letGo();
        }}
      >
        <div>
          {turns.length === 0 && <div className="listening">Listening…</div>}
          <div className="bubbles">
            {hidden > 0 && (
              <button type="button" className="earlier" onClick={() => setShowEarlier(true)}>
                {hidden} earlier
              </button>
            )}
            {(hidden ? turns.slice(hidden) : turns).map((turn) => (
              <MemoTurnBubble
                key={turn.id}
                turn={turn}
                arrives={opened.current && !reduceMotion}
                source={marks?.sources.has(turn.id) ?? false}
                onTap={marks?.onTap && !turn.you && !turn.team ? tap : null}
                tapHelp={marks?.tapHelp ?? null}
                voices={voices}
              />
            ))}
          </div>
          <div style={{ height: 12 }} />
        </div>
      </div>
      {!following && (
        <button
          type="button"
          className="latest"
          title="Jump to the latest line"
          onClick={() => {
            followingRef.current = true;
            setFollowing(true);
            jump();
          }}
        >
          <ArrowDown size={10} />
          <span>Latest</span>
        </button>
      )}
    </div>
  );
}

/** The island never takes the keyboard, so the shortcut cannot copy from it: text goes to the clipboard on request. */
async function copyText(text: string): Promise<boolean> {
  try {
    if (window.vocifyIsland?.copy) return await window.vocifyIsland.copy(text);
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

/** A button that copies `text` and says so for a moment (a check, and its help text). */
function CopyButton({ text, help, className }: { text: string | (() => string); help: string; className?: string }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 1300);
    return () => clearTimeout(timer);
  }, [copied]);
  return (
    <IconButton
      help={copied ? "Copied" : help}
      className={className ? `copy-button ${className}` : "copy-button"}
      onClick={() => void copyText(typeof text === "function" ? text() : text).then((ok) => ok && setCopied(true))}
    >
      {copied ? <Check size={11} stroke={2.6} /> : <Copy size={11} />}
    </IconButton>
  );
}

/**
 * One turn. While its words are still arriving the bubble only ever grows: the live transcription rewrites its last
 * words several times a second, and a bubble that followed every rewrite would shrink and stretch under the reader.
 * It takes its real size again once the turn has settled.
 */
function TurnBubble({ turn, arrives, source = false, onTap = null, tapHelp = null, voices }: { turn: Turn; arrives: boolean; source?: boolean; onTap?: ((turnId: string) => void) | null; tapHelp?: string | null; voices?: VoiceMenu }) {
  const parts = turnParts(turn);
  const bubble = useRef<HTMLDivElement>(null);
  const floor = useRef({ width: 0, height: 0 });
  // Decided once, when the bubble is first drawn: a later update never plays the entrance again.
  const [entering] = useState(arrives);
  useLayoutEffect(() => {
    const el = bubble.current;
    if (!el) return;
    el.style.minWidth = "";
    el.style.minHeight = "";
    if (!parts.dots) {
      floor.current = { width: 0, height: 0 };
      return;
    }
    const box = el.getBoundingClientRect();
    floor.current = { width: Math.max(floor.current.width, box.width), height: Math.max(floor.current.height, box.height) };
    el.style.minWidth = `${floor.current.width}px`;
    el.style.minHeight = `${floor.current.height}px`;
  }, [parts.text, parts.tail, parts.dots]);
  // A colleague in the meeting is heard with the other side but is the rep's own side: drawn there, with their name (a tap
  // on it still names the voice, e.g. to put someone back on the other side).
  const ours = turn.you || turn.team === true;
  return (
    <div className="turn" data-you={ours} data-team={turn.team || undefined} data-entering={entering} data-turn-id={turn.id}>
      {(!turn.you || turn.team) && turn.label && (voices && turn.voice !== undefined ? <VoiceLabel turn={turn} menu={voices} /> : <div className="turn-label">{turn.label}</div>)}
      <div className="bubble-row" data-you={ours}>
        {/* Live help: the line a card came from carries a thin beige outline; a tap on one of theirs asks about it. */}
        <div
          className="bubble"
          ref={bubble}
          data-you={ours}
          data-source={source || undefined}
          data-tappable={onTap ? true : undefined}
          title={onTap ? tapHelp ?? undefined : undefined}
          onClick={onTap ? (event) => {
            // Selecting words to copy is not a tap.
            if (window.getSelection()?.toString()) return;
            event.stopPropagation();
            onTap(turn.id);
          } : undefined}
        >
          <span className="words">{parts.text}</span>
          {parts.tail !== "" && <span className="dim">{(parts.joined ? "" : " ") + parts.tail}</span>}
          {/* Held to the last word (no-break space), so the dots never drop to a line of their own. */}
          {parts.dots && (
            <span className="live-dots" aria-hidden>
              {"\u00a0"}
              <i />
              <i />
              <i />
            </span>
          )}
        </div>
        {turnPlainText(turn) !== "" && <CopyButton text={turnPlainText(turn)} help="Copy" className="turn-copy" />}
      </div>
    </div>
  );
}

/** A row is drawn again only when its turn or what it shows changed: the others keep their last drawing. */
const MemoTurnBubble = memo(TurnBubble);

/* ---------- small pieces ---------- */

export function Elapsed({ state }: { state: IslandState }) {
  const clock = state.clock;
  const running = clock !== null && clock.pausedAt === null;
  const fixed = (window as unknown as { __fixedNow?: number }).__fixedNow;
  const [now, setNow] = useState(() => fixed ?? Date.now());
  // One tick per whole second of meeting time, scheduled for the boundary: no second is skipped or shown twice.
  useEffect(() => {
    if (!running || fixed !== undefined || !clock) return;
    const origin = clock.startedAt + clock.pausedMs;
    let timer: ReturnType<typeof setTimeout>;
    const schedule = () => {
      const t = Date.now();
      setNow(t);
      timer = setTimeout(schedule, 1000 - (((t - origin) % 1000) + 1000) % 1000 + 5);
    };
    schedule();
    return () => clearTimeout(timer);
  }, [running, clock?.startedAt, clock?.pausedMs, fixed]);
  return <span className="elapsed">{formatElapsed(elapsedSeconds(clock, fixed ?? now))}</span>;
}

const REST = [3, 4.5, 6, 4.5, 3];
const WAVE_FRAME_MS = 42;
/** Drawn by the processor (Windows), the wave moves nine times a second instead of twenty-four: it runs for as long as
 * anyone speaks, which is the whole call (two reps' PCs: drawing the island was over half of a recording's CPU, 2026-11-24). */
const WAVE_FRAME_SOFTWARE_MS = 110;
const SILENT = 0.002;

export function VoiceWave({ state, title = "Beige is you speaking, white is them" }: { state: IslandState; title?: string }) {
  const root = useRef<HTMLDivElement>(null);
  const { reduceMotion } = state;
  const frameMs = state.softwareDrawn ? WAVE_FRAME_SOFTWARE_MS : WAVE_FRAME_MS;

  // Redraw on each new level, then keep going only while the fade-out has something left to show.
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    const fixed = (window as unknown as { __fixedNow?: number }).__fixedNow;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const draw = () => {
      clearTimeout(timer);
      const levels = levelsStore.get();
      const now = fixed ?? Date.now();
      const you = fadedLevel(levels, "you", now);
      const them = fadedLevel(levels, "them", now);
      const level = Math.min(1, Math.max(you, them) * 1.4);
      const t = now / 1000;
      el.style.opacity = String(0.45 + 0.55 * Math.min(1, level / 0.15));
      el.dataset.side = levels.side;
      const bars = el.children;
      for (let index = 0; index < bars.length; index += 1) {
        const wave = reduceMotion ? 1 : 0.55 + 0.45 * Math.sin(t * 9 + index * 1.2);
        (bars[index] as HTMLElement).style.height = `${REST[index] + 10 * level * wave}px`;
      }
      if (level > SILENT && !reduceMotion && fixed === undefined) timer = setTimeout(draw, frameMs);
    };
    draw();
    const unsubscribe = levelsStore.subscribe(draw);
    return () => {
      unsubscribe();
      clearTimeout(timer);
    };
  }, [reduceMotion, frameMs]);

  return (
    <div className="wave" ref={root} title={title} aria-label="Voice activity">
      {REST.map((_, index) => (
        <span key={index} />
      ))}
    </div>
  );
}

export function RecordingDot({ paused, reduceMotion }: { paused: boolean; reduceMotion: boolean }) {
  return (
    <span
      className="rec-dot"
      data-paused={paused}
      data-pulse={!paused && !reduceMotion}
      aria-label={paused ? "Paused" : "Recording"}
    />
  );
}

function CallerIcon({ caller }: { caller: { name: string | null; icon?: string | null } }) {
  return (
    <span title={caller.name ? `${caller.name} is using the mic` : "A call is using the mic"} className="row">
      {caller.icon ? <img src={caller.icon} width={18} height={18} alt="" /> : <Waveform size={12} style={{ color: "var(--text)" }} />}
    </span>
  );
}

function VocifyMark({ style }: { style?: CSSProperties }) {
  return <img className="mark" src="./icon.png" width={16} height={16} alt="Vocify" draggable={false} style={style} />;
}

function Spinner() {
  return <span className="spinner" aria-label="Working" />;
}

function OpenArrow({ open, style }: { open: boolean; style?: CSSProperties }) {
  return (
    <span className="open-arrow" style={style} aria-label={open ? "Close" : "Open"}>
      <ChevronDown size={9} stroke={3.4} style={{ transform: `rotate(${open ? 180 : 0}deg)` }} />
    </span>
  );
}

function PendingBadge({ count }: { count: number }) {
  return <span className="badge">{count}</span>;
}

/** `besideCall`: next to Call, as tall as it and quieter, so Call stays the main action. */
function QuietRecordButton({ title, ready, besideCall = false, onClick }: { title: string; ready: boolean; besideCall?: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      className="quiet-record"
      data-beside-call={besideCall}
      title={ready ? "Records your mic as You and the call as Them" : "Opens Vocify to sign in"}
      onClick={(event) => {
        event.stopPropagation();
        onClick();
      }}
    >
      {ready && <span className="red-dot" />}
      <span>{ready ? title : "Sign in to record"}</span>
    </button>
  );
}

export function RecordDot({ ready, title, onClick }: { ready: boolean; title: string; onClick: () => void }) {
  return (
    <button
      type="button"
      className="record-dot"
      title={title}
      aria-label="Record"
      onClick={(event) => {
        event.stopPropagation();
        onClick();
      }}
    >
      <span style={{ background: ready ? "var(--danger)" : "var(--secondary)" }} />
    </button>
  );
}

export function IconButton({ help, onClick, children, className }: { help: string; onClick: () => void; children: ReactNode; className?: string }) {
  return (
    <button type="button" className={className ? `icon-button ${className}` : "icon-button"} title={help} aria-label={help} onClick={(event) => { event.stopPropagation(); onClick(); }}>
      {children}
    </button>
  );
}

function CircleButton({ help, active, buttonRef, onClick, children }: { help: string; active?: boolean; buttonRef?: RefObject<HTMLButtonElement | null>; onClick: (event: MouseEvent<HTMLButtonElement>) => void; children: ReactNode }) {
  return (
    <button type="button" ref={buttonRef} className="circle-button" data-active={active} title={help} aria-label={help} aria-pressed={active} onClick={onClick}>
      {children}
    </button>
  );
}

function StopButton({ onClick }: { onClick: () => void }) {
  return (
    <button type="button" className="stop-button" title="Stop recording" aria-label="Stop recording" onClick={onClick}>
      <span className="stop-square" />
      <span>Stop</span>
    </button>
  );
}

function PrimaryActionButton({ title, help, onClick, children }: { title: string; help: string; onClick: () => void; children?: ReactNode }) {
  return (
    <button type="button" className="primary-action" title={help} onClick={onClick}>
      {children}
      <span>{title}</span>
    </button>
  );
}

function LiveHelpToggle({ on, onClick }: { on: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      className="live-help-toggle"
      data-on={on}
      role="switch"
      aria-checked={on}
      aria-label="Live help"
      title={on ? "Live help is on for this call" : "Live help is off for this call"}
      onClick={onClick}
    >
      <Sparkle size={9.5} />
      <span className="switch"><span className="knob" /></span>
    </button>
  );
}

/** How long the grown tag takes to fold back, in ms (the CSS `type-note-fold`). */
const TYPE_NOTE_FOLD_MS = 180;

/** The call type in the controls row. A type Vocify just set or changed grows the tag into a line that says so
 * (`Propone: Demo · Cambiar`, `Cambia a Demo · Deshacer`) for a few seconds, then it folds back. The list is open
 * under the tag means the rep is choosing: no line then, the tick already moves. */
/** The list under two headings is taller than the plain one: the rows, two headings and the dividers, so Interna is not
 * left to scroll. Undefined keeps the plain list's height. */
function groupedMenuHeight(menu: TypeMenuView | null): number | undefined {
  const groups = menu?.channel?.groups?.filter((group) => group.rows.length > 0);
  if (!groups) {
    // The flat menu sizes itself, unless it carries the "whose help" section: then count it all.
    const profiles = menu?.profiles?.rows.length ?? 0;
    if (!menu || profiles === 0) return undefined;
    const channelRows = menu.channel?.rows.length ?? 0;
    const prepRow = menu.prep ? 1 : 0;
    const rows = channelRows + prepRow + menu.rows.length + profiles;
    const dividers = (channelRows > 0 ? 1 : 0) + prepRow + 1;
    return Math.min(440, rows * 26 + 22 + dividers * 9 + 8 + 2);
  }
  const general = menu?.channel?.general?.length ?? 0;
  const prep = menu?.prep ? 1 : 0;
  // The "whose help" section: a divider, its heading and a row each.
  const profiles = menu?.profiles?.rows.length ?? 0;
  const rows = groups.reduce((sum, group) => sum + group.rows.length, 0) + general + prep + profiles;
  const dividers = groups.length - 1 + (general > 0 ? 1 : 0) + prep + (profiles > 0 ? 1 : 0);
  return Math.min(440, rows * 26 + (groups.length + (profiles > 0 ? 1 : 0)) * 22 + dividers * 9 + 8 + 2);
}

function TypeControl({ menu, language, reduceMotion, listOpen, onOpenList, onUndo }: {
  menu: TypeMenuView;
  language: Language;
  reduceMotion: boolean;
  listOpen: boolean;
  onOpenList: (target: HTMLElement) => void;
  onUndo: () => void;
}) {
  const note = listOpen ? null : menu.note ?? null;
  const [held, setHeld] = useState<TypeNoteView | null>(note);
  const [folding, setFolding] = useState(false);
  const noteId = note?.id ?? null;
  useEffect(() => {
    if (note) {
      setHeld(note);
      setFolding(false);
      return;
    }
    if (reduceMotion) {
      setHeld(null);
      setFolding(false);
      return;
    }
    setFolding(true);
    const timer = setTimeout(() => {
      setHeld(null);
      setFolding(false);
    }, TYPE_NOTE_FOLD_MS);
    return () => clearTimeout(timer);
    // The note's content is fixed by its id.
  }, [noteId, reduceMotion]);

  const title = menu.proposed
    ? "Vocify chose this from the conversation. Pick another if it's wrong."
    : menu.channel
      ? "The call or meeting, and its type: live help uses its playbook"
      : "The call type: live help uses its playbook";
  const open = (event: MouseEvent<HTMLElement>) => {
    event.stopPropagation();
    onOpenList(event.currentTarget);
  };
  if (!held) {
    return (
      <button type="button" className="type-tag-button" title={`${menu.title}\n${title}`} onClick={open}>
        <TypeTag menu={menu} />
      </button>
    );
  }
  const undoable = held.kind === "change";
  return (
    <span className="type-note" role="status" data-folding={folding}>
      <span key={held.id} className="type-note-pulse" aria-hidden />
      <span className="type-note-line">
        <button type="button" className="type-tag-button type-note-lead" title={title} onClick={open}>
          <span className="type-note-text">{ProposalWording.lead(language, held.kind, held.label)}</span>
          {!undoable && <span className="type-note-action">{ProposalWording.action(language, held.kind)}</span>}
        </button>
        {undoable && (
          <button
            type="button"
            className="type-tag-button"
            onClick={(event) => {
              event.stopPropagation();
              onUndo();
            }}
          >
            <span className="type-note-action">{ProposalWording.action(language, held.kind)}</span>
          </button>
        )}
      </span>
    </span>
  );
}

function TypeTag({ menu }: { menu: TypeMenuView }) {
  // A demo buyer picked for the call: the tag says whose help it is, so a demo never passes for the company's own call.
  const buyer = menu.profiles?.selected ? menu.profiles.rows.find((row) => row.key === menu.profiles?.selected)?.label : null;
  return (
    <span className="type-tag" data-placeholder={menu.placeholder} data-prep={menu.prep?.checked ? "true" : undefined}>
      {buyer ? <Building size={8} /> : menu.prep?.checked ? <Target size={10} /> : null}
      <span className="type-tag-label">{buyer ?? menu.title}</span>
      <ChevronDown size={7} stroke={3.6} />
    </span>
  );
}

