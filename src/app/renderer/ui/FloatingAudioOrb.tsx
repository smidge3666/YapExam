import { playSound } from "./sound-effects.js";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { availableChoices, CHOICES, isChoice, type Choice, type ChoiceEvidence } from "@shared/gradable-unit.js";
import { ChoiceGesture, choiceGesturePreview, choiceOrbOffset } from "./choice-gesture.js";
import type { SessionVoiceController } from "../voice/session-voice.js";
import { currentAppLanguage } from "../i18n.js";
import { orbHaptic } from "./orb-haptics.js";
import "./floating-audio-orb.css";

export type OrbUndo = () => Promise<boolean>;
type Direction = "previous" | "next";
type GestureActions = {
  start(admit: () => boolean): Promise<boolean>;
  track(dx: number, dy: number): void;
  navigate(direction: Direction): string | null;
  release(cancel: boolean): void;
  reset(): Promise<OrbUndo | null>;
  canReset(): boolean;
  feedback(kind: "tick" | "warning"): void;
  show(held: boolean, armed: boolean, label: string | null): void;
  offerUndo(undo: OrbUndo): void;
};
type Hold = { id: number; x: number; y: number; navigated: boolean; started: boolean; armed: boolean; label: string | null };
const SWIPE_DISTANCE = 48;
const SWIPE_REARM_RADIUS = 22;
export const RESET_DISTANCE = 96;
export const RESET_VERTICAL_LIMIT = 32;
export const UNDO_MS = 5000;

export function voiceOrbTension(dx: number, dy: number, canReset: boolean) {
  const reset = canReset && Math.abs(dy) <= RESET_VERTICAL_LIMIT && dx < -12
    ? Math.min(1, (-dx - 12) / (RESET_DISTANCE - 12)) : 0;
  const vertical = !reset && Math.abs(dx) < SWIPE_DISTANCE && Math.abs(dy) > 12
    ? Math.min(1, (Math.abs(dy) - 12) / (SWIPE_DISTANCE - 12)) : 0;
  return { up: dy < 0 ? vertical : 0, down: dy > 0 ? vertical : 0, reset };
}

function clearPreview(dock: HTMLElement | null) {
  if (!dock) return;
  for (const name of ["--orb-up", "--orb-down", "--orb-reset", "--choice-approach"]) dock.style.removeProperty(name);
  delete dock.dataset.approaching;
}

/** Pointer ownership and thresholds are independent of React selection renders. */
export class OrbGesture {
  private hold: Hold | null = null;
  constructor(private readonly actions: GestureActions) {}
  down(id: number, x: number, y: number): boolean {
    if (this.hold) return false;
    const hold: Hold = { id, x, y, navigated: false, started: false, armed: false, label: null };
    this.hold = hold;
    this.actions.show(true, false, null);
    void this.actions.start(() => {
      if (this.hold !== hold) return false;
      hold.started = true;
      return true;
    }).then(started => {
      if (this.hold !== hold) return;
      if (!started) { this.hold = null; this.actions.show(false, false, null); }
    }, () => {
      if (this.hold === hold) this.end(id, true);
    });
    return true;
  }
  move(id: number, x: number, y: number): void {
    const hold = this.hold;
    if (!hold || id !== hold.id) return;
    // Follow the original contact even during draft admission and across cuts.
    const dx = x - hold.x, dy = y - hold.y;
    this.actions.track(dx, dy);
    if (!hold.started) return;
    const armed = dx <= -RESET_DISTANCE && Math.abs(dy) <= RESET_VERTICAL_LIMIT && this.actions.canReset();
    if (armed !== hold.armed) {
      hold.armed = armed;
      if (armed) this.actions.feedback("warning");
      this.actions.show(true, armed, hold.label);
    }
    if (armed) return;
    if (Math.abs(dy) < SWIPE_REARM_RADIUS) hold.navigated = false;
    if (hold.navigated || Math.abs(dx) >= SWIPE_DISTANCE || Math.abs(dy) < SWIPE_DISTANCE) return;
    hold.navigated = true;
    const label = this.actions.navigate(dy < 0 ? "next" : "previous");
    if (label !== null) {
      hold.label = label;
      this.actions.feedback("tick");
      this.actions.show(true, false, label);
    }
  }
  end(id: number, cancelled = false): void {
    const hold = this.hold;
    if (!hold || id !== hold.id) return;
    this.hold = null;
    this.actions.show(false, false, null);
    if (!hold.started) return;
    if (hold.armed && !cancelled && this.actions.canReset()) {
      // reset owns cancellation and serializes it with the draft write.
      void this.actions.reset().then(undo => { if (undo) this.actions.offerUndo(undo); }).catch(() => {});
    } else this.actions.release(cancelled);
  }
  get pointerId() { return this.hold?.id; }
  cancel(): void {
    if (this.hold) this.end(this.hold.id, true);
  }
  /** App pause owns the voice commit; invalidate even a not-yet-admitted hold. */
  interrupt(commit = false): void {
    const hold = this.hold;
    if (!hold) return;
    this.hold = null;
    this.actions.show(false, false, null);
    if (commit && hold.started) this.actions.release(false);
  }
}

/** Expiry and single-use semantics shared by UI and offline tests. */
export class OrbUndoWindow {
  private timer?: ReturnType<typeof setTimeout>;
  private undo: OrbUndo | null = null;
  constructor(private readonly changed: (available: boolean) => void) {}
  offer(undo: OrbUndo): void {
    this.clear();
    this.undo = undo;
    this.changed(true);
    this.timer = setTimeout(() => this.clear(), UNDO_MS);
  }
  clear(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
    this.undo = null;
    this.changed(false);
  }
  async restore(): Promise<boolean> {
    const undo = this.undo;
    this.clear();
    return undo ? undo() : false;
  }
}

function ArrowStrip({ navigate }: { navigate?: (direction: Direction) => void }) {
  const ms = currentAppLanguage() === "ms";
  return <div className="orb-arrows" aria-hidden={!navigate}>
    {navigate ? <>
      <button type="button" data-dir="up" aria-label={ms ? "Soalan sebelumnya" : "Previous question"} onClick={() => navigate("previous")}>↑</button>
      <button type="button" data-dir="down" aria-label={ms ? "Soalan seterusnya" : "Next question"} onClick={() => navigate("next")}>↓</button>
    </> : <><span data-dir="up">↑</span><span data-dir="down">↓</span></>}
  </div>;
}

/** Stays mounted at the paper dock across consecutive questions, independent of speech. */
export function ChoiceOrb({ choice, disabled, value, feedback, ready, choose, navigate }: {
  feedback?: "correct" | "incorrect";
  choice: ChoiceEvidence;
  disabled: boolean;
  value: string | null;
  ready(): boolean;
  choose(id: Choice): boolean;
  navigate(direction: Direction): string | null;
}) {
  const ms = currentAppLanguage() === "ms";
  const dock = useRef<HTMLDivElement>(null);
  const choices = availableChoices(choice);
  const contact = useRef<ChoiceGesture | null>(null);
  const [held, setHeld] = useState(false);
  const [pinned, setPinned] = useState(false);
  const open = held || pinned;
  const cancel = useCallback(() => {
    const gesture = contact.current;
    contact.current = null;
    clearPreview(dock.current);
    const button = dock.current?.querySelector("button.audio-orb-button");
    if (gesture && button?.hasPointerCapture(gesture.id)) button.releasePointerCapture(gesture.id);
    setHeld(false);
    setPinned(false);
  }, []);
  useEffect(() => { if (disabled) cancel(); }, [disabled, cancel]);
  useEffect(() => {
    const escape = (event: KeyboardEvent) => { if (event.key === "Escape") cancel(); };
    const other = (event: PointerEvent) => { if (contact.current && contact.current.id !== event.pointerId) cancel(); };
    const back = (event: Event) => { if (contact.current || pinned) { event.preventDefault(); cancel(); } };
    const hidden = () => { if (document.hidden) cancel(); };
    document.addEventListener("pointerdown", other, true);
    document.addEventListener("visibilitychange", hidden);
    window.addEventListener("keydown", escape);
    window.addEventListener("blur", cancel);
    window.addEventListener("yapexam:mobile-pause", cancel);
    window.addEventListener("yapexam:choice-back", back);
    return () => {
      document.removeEventListener("pointerdown", other, true);
      document.removeEventListener("visibilitychange", hidden);
      window.removeEventListener("keydown", escape);
      window.removeEventListener("blur", cancel);
      window.removeEventListener("yapexam:mobile-pause", cancel);
      window.removeEventListener("yapexam:choice-back", back);
    };
  }, [cancel, pinned]);
  const act = (action: Choice | Direction) => {
    if (disabled || !ready() || document.querySelector('[aria-modal="true"], dialog[open], .app-shell[inert]')) return;
    if (isChoice(action)) {
      if (choices.includes(action) && choose(action)) {
        playSound(`choice${action}`);
        orbHaptic("tick");
      }
    } else if (navigate(action) !== null) orbHaptic("tick");
  };
  const move = (event: React.PointerEvent<HTMLButtonElement>) => {
    const gesture = contact.current;
    const host = dock.current;
    if (!host || !gesture || event.pointerId !== gesture.id) return;
    const dx = event.clientX - gesture.x, dy = event.clientY - gesture.y;
    const { x, y } = choiceOrbOffset(dx, dy);
    const action = gesture.move(event.pointerId, event.clientX, event.clientY, event.timeStamp);
    const preview = choiceGesturePreview(dx, dy, gesture.hasChosen);
    host.style.setProperty("--choice-x", x + "px");
    host.style.setProperty("--choice-y", y + "px");
    host.style.setProperty("--orb-up", String(preview.upProgress));
    host.style.setProperty("--orb-down", String(preview.downProgress));
    host.style.setProperty("--choice-approach", String(preview.approachProgress));
    if (preview.approaching) host.dataset.approaching = preview.approaching;
    else delete host.dataset.approaching;
    if (action) act(action);
  };
  return <div ref={dock} className="floating-audio-orb choice-orb" data-result={feedback} data-held={held}>
    {open && <div className="choice-fan">
      <ArrowStrip navigate={act} />
      {choices.map(id => <button type="button" className="choice-target" key={id} data-choice={id}
        aria-pressed={value === id} onClick={() => act(id)}>{id}</button>)}
    </div>}
    <button type="button" className="audio-orb-button" disabled={disabled} aria-expanded={open}
      aria-label={ms ? "Pilih jawapan" : "Choose answer"}
      aria-description={ms ? "Tahan dan seret antara huruf untuk menukar jawapan. Leret ke atas untuk soalan seterusnya, ke bawah untuk soalan sebelumnya." :
        "Tap for choices or hold and slide between letters. Swipe up for the next question or down for the previous question."}
      onContextMenu={e => e.preventDefault()}
      onClick={e => { if (e.detail === 0 && !held) setPinned(p => !p); }}
      onPointerDown={e => {
        if (!e.isPrimary || e.button !== 0 || contact.current || disabled || !ready()) return;
        try { e.currentTarget.setPointerCapture(e.pointerId); } catch { return; }
        e.preventDefault();
        e.stopPropagation();
        contact.current = new ChoiceGesture(e.pointerId, e.clientX, e.clientY, e.timeStamp);
        const pane = dock.current!.parentElement!.getBoundingClientRect();
        const rect = e.currentTarget.getBoundingClientRect();
        dock.current!.style.setProperty("--orb-x", rect.left + rect.width / 2 - pane.left + "px");
        dock.current!.style.setProperty("--orb-y", rect.top + rect.height / 2 - pane.top + "px");
        dock.current!.style.setProperty("--choice-x", "0px");
        dock.current!.style.setProperty("--choice-y", "0px");
        setHeld(true);
      }}
      onPointerMove={move}
      onPointerUp={e => {
        const gesture = contact.current;
        if (gesture?.id !== e.pointerId) return;
        move(e);
        const direction = gesture.end(e.pointerId, e.clientX, e.clientY, e.timeStamp);
        contact.current = null;
        clearPreview(dock.current);
        if (direction) act(direction);
        setPinned(!gesture.moved && !pinned);
        setHeld(false);
      }}
      onPointerCancel={cancel}
      onLostPointerCapture={e => { if (contact.current?.id === e.pointerId) cancel(); }}>
      <svg aria-hidden="true" viewBox="0 0 24 24">
        {CHOICES.map((id, i) => choices.includes(id) && <circle key={id} cx={i % 2 ? 18 : 6} cy={i < 2 ? 6 : 18} r="3.5"
          fill={id === value ? "currentColor" : "none"} />)}
      </svg>
    </button>
  </div>;
}

export function FloatingAudioOrb({ controller, disabled, locked = false, start, navigate, canReset, reset }: {
  controller: SessionVoiceController;
  disabled: boolean;
  locked?: boolean;
  start(admit: () => boolean, mode: "hold" | "toggle"): Promise<boolean>;
  navigate(direction: Direction): string | null;
  canReset(): boolean;
  reset(): Promise<OrbUndo | null>;
}) {
  const voice = useSyncExternalStore(controller.subscribe, controller.getSnapshot, controller.getServerSnapshot);
  const [gesture, setGesture] = useState({ held: false, armed: false, label: null as string | null });
  const [undoAvailable, setUndoAvailable] = useState(false);
  const [undoFailed, setUndoFailed] = useState(false);
  const dock = useRef<HTMLDivElement>(null);
  const undoBusy = useRef(false);
  const live = useRef(false);
  const latest = useRef({ start, navigate, canReset, reset });
  latest.current = { start, navigate, canReset, reset };
  const undoWindow = useRef<OrbUndoWindow | null>(null);
  if (!undoWindow.current) undoWindow.current = new OrbUndoWindow(available => { if (live.current) setUndoAvailable(available); });
  const recognizer = useRef<OrbGesture | null>(null);
  if (!recognizer.current) recognizer.current = new OrbGesture({
    start: current => latest.current.start(current, "hold"),
    track: (dx, dy) => {
      const style = dock.current?.style;
      if (!style) return;
      const tension = voiceOrbTension(dx, dy, controller.isStreaming && latest.current.canReset());
      style.setProperty("--orb-up", String(tension.up));
      style.setProperty("--orb-down", String(tension.down));
      style.setProperty("--orb-reset", String(tension.reset));
      style.setProperty("--orb-drag", `${dx}px ${dy}px`);
      style.setProperty("--orb-drag-y", `${dy}px`);
    },
    navigate: direction => controller.isStreaming ? latest.current.navigate(direction) : null,
    release: cancel => { if (controller.getSnapshot().active?.mode === "hold") void controller.stopStreaming(cancel ? "cancel" : "commit", "release"); },
    canReset: () => controller.isStreaming && latest.current.canReset(),
    reset: () => latest.current.reset(),
    feedback: kind => {
      if (kind === "warning") playSound("resetArm");
      orbHaptic(kind);
    },
    show: (held, armed, label) => {
      if (!held) clearPreview(dock.current);
      if (live.current) setGesture({ held, armed, label });
    },
    offerUndo: undo => { if (live.current) { setUndoFailed(false); undoWindow.current?.offer(undo); } },
  });
  const finish = useCallback(() => {
    recognizer.current?.interrupt(true);
    if (controller.getSnapshot().active?.mode === "toggle") void controller.stopStreaming("commit", "release");
  }, [controller]);
  useEffect(() => {
    live.current = true;
    let hadActive = !!controller.getSnapshot().active;
    const unsubscribe = controller.subscribe(() => {
      const active = !!controller.getSnapshot().active;
      if (hadActive && !active) recognizer.current?.interrupt();
      hadActive = active;
    });
    const other = (event: PointerEvent) => {
      const id = recognizer.current?.pointerId;
      if (id !== undefined && id !== event.pointerId) recognizer.current?.cancel();
    };
    const back = (event: Event) => {
      if (recognizer.current?.pointerId === undefined) return;
      event.preventDefault();
      recognizer.current.cancel();
    };
    document.addEventListener("pointerdown", other, true);
    window.addEventListener("yapexam:choice-back", back);
    const pause = () => recognizer.current?.interrupt();
    const hide = () => { if (document.hidden) finish(); };
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") recognizer.current?.cancel();
    };
    window.addEventListener("keydown", escape);
    window.addEventListener("blur", finish);
    window.addEventListener("pagehide", finish);
    window.addEventListener("yapexam:mobile-pause", pause);
    document.addEventListener("visibilitychange", hide);
    return () => {
      live.current = false;
      unsubscribe();
      document.removeEventListener("pointerdown", other, true);
      window.removeEventListener("yapexam:choice-back", back);
      window.removeEventListener("keydown", escape);
      window.removeEventListener("blur", finish);
      window.removeEventListener("pagehide", finish);
      window.removeEventListener("yapexam:mobile-pause", pause);
      document.removeEventListener("visibilitychange", hide);
      recognizer.current?.cancel();
      undoWindow.current?.clear();
    };
  }, [controller, finish]);
  useEffect(() => {
    if (disabled) finish();
  }, [disabled, finish]);
  const ms = currentAppLanguage() === "ms";
  const active = gesture.held || !!voice.active;
  const recording = !!voice.active && voice.sessionState === "streaming";
  const state = recording ? "recording" : gesture.held || voice.active ? "connecting" :
    voice.sessionState === "warm" ? "warm" : "idle";
  const waveform = voice.active?.waveform.slice(-7) ?? [];
  return <div ref={dock} className="floating-audio-orb" data-held={gesture.held} data-armed={gesture.armed}>
    {gesture.held && !gesture.armed && <ArrowStrip />}
    <button type="button" className="audio-orb-button" disabled={disabled || (locked && !active)}
      aria-label={ms ? "Tahan untuk bercakap" : "Hold to talk"} aria-pressed={recording}
      aria-description={ms ? "Aktifkan untuk mula atau hentikan imlak. Leret ke atas untuk soalan seterusnya, ke bawah untuk soalan sebelumnya, ke kiri untuk set semula draf." :
        "Activate to start or stop dictation. Swipe up for next question, down for previous, left to reset the draft."}
      data-state={state}
      onClick={event => {
        // Native keyboard and assistive activation have no pointer click count.
        if (!event.nativeEvent.isTrusted || event.detail !== 0 || gesture.held || undoBusy.current) return;
        const button = event.currentTarget;
        if (controller.isStreaming) finish();
        else if (!locked) void start(() => live.current && !button.disabled && document.hasFocus(), "toggle");
      }}
      onContextMenu={event => event.preventDefault()}
      onPointerDown={event => {
        const anchor = dock.current;
        if (event.button !== 0 || !event.isPrimary || disabled || undoBusy.current || !anchor?.parentElement) return;
        if (controller.getSnapshot().active?.mode === "toggle") return finish();
        if (locked) return;
        try { event.currentTarget.setPointerCapture(event.pointerId); }
        catch { return; }
        if (!recognizer.current?.down(event.pointerId, event.clientX, event.clientY)) {
          event.currentTarget.releasePointerCapture(event.pointerId);
          return;
        }
        // Pin the origin in the paper pane. The live transcript and each
        // question's composer can change the resting position mid-gesture.
        const pane = anchor.parentElement.getBoundingClientRect();
        anchor.style.setProperty("--orb-x", `${event.clientX - pane.left}px`);
        anchor.style.setProperty("--orb-y", `${event.clientY - pane.top}px`);
        anchor.style.setProperty("--orb-drag", "0px 0px");
        anchor.style.setProperty("--orb-drag-y", "0px");
        event.preventDefault();
        event.stopPropagation();
      }}
      onPointerMove={event => recognizer.current?.move(event.pointerId, event.clientX, event.clientY)}
      onPointerUp={event => {
        recognizer.current?.move(event.pointerId, event.clientX, event.clientY);
        recognizer.current?.end(event.pointerId);
      }}
      onPointerCancel={event => recognizer.current?.end(event.pointerId, true)}
      onLostPointerCapture={event => recognizer.current?.end(event.pointerId, true)}>
      {gesture.armed ? <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 11a9 9 0 1 1 2 6m-2-6V4m0 7h7"/></svg>
        : recording ? <span className="audio-orb-waveform" aria-hidden="true">{waveform.map((level, i) =>
          <span key={i} style={{ transform: `scaleY(${0.18 + level * 0.82})` }} />)}</span>
        : <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="2" width="6" height="13" rx="3"/><path d="M5 10v2a7 7 0 0 0 14 0v-2M12 19v3m-3 0h6"/></svg>}
    </button>
    <div className="audio-orb-feedback">
    {gesture.held && (gesture.armed || gesture.label) && <div key={gesture.armed ? "armed" : gesture.label} className="audio-orb-hud" role="status">
      {gesture.armed ? ms ? "Lepaskan untuk set semula draf" : "Release to reset draft" : gesture.label}
    </div>}
    {undoAvailable && <div className="audio-orb-undo" role="status">
      {ms ? "Draf dikosongkan" : "Question draft reset"}{" "}
      <button type="button" onClick={() => {
        if (undoBusy.current || !undoWindow.current) return;
        undoBusy.current = true;
        void undoWindow.current.restore().then(ok => { if (live.current) setUndoFailed(!ok); },
          () => { if (live.current) setUndoFailed(true); }).finally(() => { undoBusy.current = false; });
      }}>{ms ? "Buat asal" : "Undo"}</button>
    </div>}
    {undoFailed && <div className="audio-orb-undo" role="status">{ms ? "Draf telah berubah atau gagal dipulihkan" : "Draft changed or could not be restored"} <button type="button" onClick={() => setUndoFailed(false)} aria-label={ms ? "Tutup" : "Dismiss"}>×</button></div>}
    </div>
  </div>;
}
