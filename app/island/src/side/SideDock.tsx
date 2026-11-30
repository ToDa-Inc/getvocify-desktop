// The island as a pill (the rep's setting): a small capsule resting on an edge of any screen, standing on the left and
// right edges and lying on the top and bottom ones. It says what the closed notch says (the Vocify mark at rest, the caller
// on a detected call, the recording's dot, time and voice wave, the marker when something new waits, else what the
// recording warns of). A tap opens the island
// out of it, away from its edge and kept whole on the screen; the same tap closes it. Dragged, it follows the pointer
// anywhere, onto any screen; let go, it glides to the nearest edge and is remembered there. Geometry: core/pill.ts.
//
// The window covers the pill's screen and lets clicks through to the apps under it: the page tells it when the pointer is
// over the pill or the open island.
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { DEFAULT_SPOT, dragCentre, lying, nearestEdge, panelBox, pillCentre, snap, type PillEdge, type PillSpot, type Point, type Size } from "../../../core/pill.ts";
import { waveTitle } from "../MicCard.tsx";
import { BlockedGlyph, CallGlyph, Elapsed, HangUpDot, IconButton, LeftEar, NotchIsland, RecordDot, RecordingDot, RecordingWarning, VoiceWave } from "../Island.tsx";
import { ArrowUpRight, Close } from "../icons.tsx";
import type { IslandAction, IslandState } from "../types.ts";
import { HelpMarker, useHelpMarker } from "../say/Marker.tsx";

type Act = (action: IslandAction) => void;

/** A press that moves less than this is a tap (open or close), more is a drag. */
// How far a press may wander and still be a click: a remote or virtual-machine mouse moves a few pixels on a click.
const DRAG_SLOP = 8;

export function SideDock({ state, act }: { state: IslandState; act: Act }) {
  const kind = state.mode.kind;
  const expanded = state.expanded && kind !== "starting";
  // Starting a recording needs no card: the pill itself grows to hold Record, so it stays one object. (Anything with
  // more to say, a meeting, a contact on screen, a recording, a finished call, opens the island out of it.)
  const inline = expanded && ((kind === "idle" && !state.meeting && !state.onScreen && !state.crmBlocked) || (kind === "call" && !state.onScreen));
  const open = expanded && !inline;
  const marker = useHelpMarker(state, open, act);
  const stage = useRef<HTMLDivElement>(null);
  const pill = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const [area, setArea] = useState<Size | null>(null);
  // Where it rests: the app's (remembered) spot, or the one it was just let go at until the app says it back.
  const remembered = state.pill ?? DEFAULT_SPOT;
  const [spot, setSpot] = useState<PillSpot>(remembered);
  useEffect(() => setSpot(remembered), [remembered.edge, remembered.at]);
  const [drag, setDrag] = useState<{ centre: Point; edge: PillEdge } | null>(null);
  const press = useRef<{ x: number; y: number; grabX: number; grabY: number; moved: boolean } | null>(null);
  const suppressClick = useRef(false);
  const [panelSize, setPanelSize] = useState<Size | null>(null);

  // The screen's size, now and whenever it changes (another screen, a resolution, the Dock).
  useLayoutEffect(() => {
    const measure = () => {
      const el = stage.current;
      if (el) setArea({ width: el.clientWidth, height: el.clientHeight });
    };
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, []);

  // The open island's own size (it changes with what it shows): where it goes depends on it.
  useLayoutEffect(() => {
    const el = panel.current?.firstElementChild as HTMLElement | null | undefined;
    if (!open || !el) {
      setPanelSize(null);
      return;
    }
    const measure = () => setPanelSize({ width: el.offsetWidth, height: el.offsetHeight });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [open, kind]);

  // Windows: the app reads the cursor and lets clicks through except over these boxes (a forwarded pointer move does not
  // reach a click-through window there), so they are reported after every change, and while a press is under way.
  const reported = useRef("");
  const reportHits = useCallback(() => {
    if (window.vocifyIsland?.platform !== "win32") return;
    const boxes = [pill.current, panel.current, document.querySelector<HTMLElement>(".float-menu")].flatMap((el) => {
      const box = el?.getBoundingClientRect();
      return box && box.width > 0 && box.height > 0 ? [{ x: box.left, y: box.top, width: box.width, height: box.height }] : [];
    });
    const hits = { boxes, hold: press.current !== null };
    const key = JSON.stringify(hits);
    if (key === reported.current) return;
    reported.current = key;
    window.vocifyIsland?.sideHits?.(hits);
  }, []);
  useLayoutEffect(() => reportHits());
  // A menu opened from the island (the call type) is added to the page's top level, after the render that opened it.
  useEffect(() => {
    const observer = new MutationObserver(reportHits);
    observer.observe(document.body, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [reportHits]);

  // Clicks pass through the window except over the pill and the open island (and all through a drag).
  const interactive = useRef<boolean | null>(null);
  const setInteractive = useCallback((on: boolean) => {
    if (interactive.current === on) return;
    interactive.current = on;
    window.vocifyIsland?.interactive?.(on);
  }, []);
  useEffect(() => {
    const over = (x: number, y: number) => {
      const inside = (el: HTMLElement | null) => {
        const box = el?.getBoundingClientRect();
        return Boolean(box && x >= box.left && x <= box.right && y >= box.top && y <= box.bottom);
      };
      return inside(pill.current) || (open && inside(panel.current));
    };
    // A menu opened from the island (the call type) reaches past it: while one is up, the window takes the clicks.
    const onMove = (event: globalThis.PointerEvent) => setInteractive(press.current !== null || over(event.clientX, event.clientY) || document.querySelector(".float-menu") !== null);
    const onLeave = () => press.current === null && setInteractive(false);
    window.addEventListener("pointermove", onMove);
    document.documentElement.addEventListener("pointerleave", onLeave);
    return () => {
      window.removeEventListener("pointermove", onMove);
      document.documentElement.removeEventListener("pointerleave", onLeave);
    };
  }, [open, setInteractive]);
  // Leaving the pill gives the window its clicks back.
  useEffect(() => () => window.vocifyIsland?.interactive?.(true), []);
  // Windows: once the window is click-through the pointer's leave never arrives, so the app says when the cursor has left
  // (the card closes on its normal schedule instead of staying open and the pill's hover lit).
  useEffect(
    () => window.vocifyIsland?.onCursorLeft?.(() => press.current === null && act({ name: "pointer", inside: false })),
    [act],
  );

  const rest = area ? pillCentre(spot, area) : null;
  // In the window's own coordinates: when a drag takes the window onto another screen they are that screen's at once.
  const local = (event: PointerEvent<HTMLDivElement>, grabX: number, grabY: number): Point => ({ x: event.clientX - grabX, y: event.clientY - grabY });

  const onPointerDown = useCallback((event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || !rest) return;
    // A press on one of the pill's own buttons (record, call, hang up) is that button's.
    if ((event.target as HTMLElement).closest("button")) return;
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // A pointer that cannot be captured (a synthetic one) still drags while it stays over the window.
    }
    // A new press is a new click, whatever the last drag left (a drag the system cancels sends no click to clear it).
    suppressClick.current = false;
    press.current = { x: event.clientX, y: event.clientY, grabX: event.clientX - rest.x, grabY: event.clientY - rest.y, moved: false };
    reportHits();
  }, [rest, reportHits]);
  const onPointerMove = useCallback((event: PointerEvent<HTMLDivElement>) => {
    const p = press.current;
    if (!p || !area) return;
    if (!p.moved && Math.hypot(event.clientX - p.x, event.clientY - p.y) < DRAG_SLOP) return;
    p.moved = true;
    // Where the pointer is on the whole desktop: the app moves the window onto the screen under it.
    window.vocifyIsland?.pillDrag?.(event.screenX, event.screenY);
    const point = local(event, p.grabX, p.grabY);
    const edge = nearestEdge(point, area);
    setDrag({ centre: dragCentre(point, edge, area), edge });
  }, [area]);
  const endPress = useCallback((event: PointerEvent<HTMLDivElement>) => {
    const p = press.current;
    press.current = null;
    reportHits();
    if (!p) return;
    if (!p.moved) {
      // A press let go where it began opens or closes it here, not on the click event: on a rep's Windows PC that event
      // never came (2026-11-17), so the pill took no clicks. The click that may still follow is not counted again.
      if (event.type !== "pointerup") return;
      suppressClick.current = true;
      act({ name: "toggle" });
      return;
    }
    if (!area) return;
    suppressClick.current = true;
    const point = local(event, p.grabX, p.grabY);
    const next = snap(dragCentre(point, nearestEdge(point, area), area), area);
    setSpot(next);
    setDrag(null);
    window.vocifyIsland?.pillDrop?.(next);
  }, [area, reportHits, act]);
  // A press already opened or closed it, or a drag ended on it: that click does not count again. A click with no press
  // before it (the keyboard, an assistive tool) opens or closes it.
  const onClick = () => {
    if (suppressClick.current) {
      suppressClick.current = false;
      return;
    }
    act({ name: "toggle" });
  };
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "Enter" && event.key !== " ") return;
    event.preventDefault();
    act({ name: "toggle" });
  };

  const edge = drag?.edge ?? spot.edge;
  const centre = drag?.centre ?? rest;
  const box = area && panelSize && !drag ? panelBox(spot, area, panelSize) : null;
  // The most the screen leaves it: not its own measured height, or a card that grows after it was measured (the after-call one) would stay cut.
  const maxHeight = area && panelSize ? panelBox(spot, area, { width: panelSize.width, height: Infinity }).height : null;
  // The open island is the notch's own, with no notch to sit around and rounded on every corner.
  const panelState: IslandState = { ...state, geometry: { ...state.geometry, notchWidth: 0 } };
  return (
    <div ref={stage} className="side-stage island" data-open={open} data-mode={kind} data-reduce-motion={state.reduceMotion} data-drawn={state.softwareDrawn ? "software" : undefined}>
      {area && centre && (
        <div className="side-dock" data-open={open} data-dragging={drag !== null} data-edge={edge} style={{ left: `${centre.x}px`, top: `${centre.y}px` }}>
          <div
            ref={pill}
            role="button"
            tabIndex={0}
            className="side-strip"
            data-axis={lying(edge) ? "h" : "v"}
            data-inline={inline}
            title={open || inline ? "Close · drag to move it" : "Open Vocify · drag to move it"}
            aria-label={open || inline ? "Close" : "Open Vocify"}
            aria-expanded={open || inline}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={endPress}
            onPointerCancel={endPress}
            onLostPointerCapture={endPress}
            onPointerEnter={() => act({ name: "pointer", inside: true })}
            onPointerLeave={() => press.current === null && act({ name: "pointer", inside: false })}
            onClick={onClick}
            onKeyDown={onKeyDown}
          >
            {/* Dark glass with a thin metal rim: light travels slowly around it. */}
            <span className="strip-metal" aria-hidden />
            <span className="rim-light" aria-hidden />
            <span className="strip-sheen" aria-hidden />
            <PillFace state={state} act={act} open={open} inline={inline} marker={marker} />
          </div>
        </div>
      )}
      {open && (
        <div
          ref={panel}
          className="side-panel"
          data-edge={spot.edge}
          data-placed={box !== null}
          style={box ? { left: `${box.x}px`, top: `${box.y}px`, ["--panel-max-h" as string]: `${maxHeight ?? box.height}px` } : undefined}
        >
          <NotchIsland state={panelState} act={act} />
        </div>
      )}
    </div>
  );
}

/** What the closed pill shows: the recording's dot, time and voice; else the notch's icon for what the island is doing,
 * and its one quick action (record a detected call, call the contact on screen, hang up). */
function PillFace({ state, act, open, inline, marker }: { state: IslandState; act: Act; open: boolean; inline: boolean; marker: string | null }) {
  const mode = state.mode;
  if (inline) {
    // Grown in place: the mark, Record, and one small button (skip a detected call, or open Vocify).
    const caller = mode.kind === "call" ? mode.caller.name : null;
    return (
      <>
        <span className="pill-glyph"><LeftEar state={state} open={false} lifted /></span>
        <span className="pill-action pill-record" data-tip={state.recorderReady ? (state.language === "es" ? "Empezar a grabar" : "Start recording") : (state.language === "es" ? "Inicia sesión para grabar" : "Sign in to record")}>
          <RecordDot ready={state.recorderReady} title={state.recorderReady ? (caller ? `Record this ${caller} call` : "Record") : "Sign in to record"} onClick={() => act({ name: "record" })} />
        </span>
        <span className="pill-action">
          {mode.kind === "call" ? (
            <IconButton help="Skip this call" onClick={() => act({ name: "dismissCall" })}><Close size={11} /></IconButton>
          ) : (
            <IconButton help="Open Vocify" onClick={() => act({ name: "openApp" })}><ArrowUpRight size={12} /></IconButton>
          )}
        </span>
      </>
    );
  }
  if (mode.kind === "recording") {
    return (
      <>
        <RecordingDot paused={state.paused} reduceMotion={state.reduceMotion} />
        <span className="side-time"><Elapsed state={state} /></span>
        {state.paused ? <span className="side-paused">Paused</span> : <VoiceWave state={state} title={waveTitle(state, false)} />}
        {/* Its place is kept when nothing is there, so the pill never changes size: new help, else what the recording warns of. */}
        <span className="help-dot-slot">
          {open || state.paused ? null : marker ? <HelpMarker key={marker} language={state.language} /> : <RecordingWarning state={state} />}
        </span>
      </>
    );
  }
  const action = (() => {
    if (open) return null;
    if (mode.kind === "call") {
      return (
        <RecordDot
          ready={state.recorderReady}
          title={state.recorderReady ? (mode.caller.name ? `Record this ${mode.caller.name} call` : "Record this call") : "Sign in to record"}
          onClick={() => act({ name: "record" })}
        />
      );
    }
    if (mode.kind === "idle" && state.onScreen) return <CallGlyph onScreen={state.onScreen} onClick={() => act({ name: "openDialConfirm" })} />;
    if (mode.kind === "idle" && state.crmBlocked) return <BlockedGlyph browser={state.crmBlocked.browser} onClick={() => act({ name: "toggle" })} />;
    if (mode.kind === "dialing" && state.dial?.phase !== "ended") return <HangUpDot onClick={() => act({ name: "hangup" })} />;
    return null;
  })();
  return (
    <>
      <span className="pill-glyph"><LeftEar state={state} open={false} lifted /></span>
      {action && <span className="pill-action">{action}</span>}
    </>
  );
}
