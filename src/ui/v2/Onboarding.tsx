// Guided first-run setup: place the device (face-on, mat visible), frame check, mat lock, test
// swing. Step 1 is a centred card with "Start camera"; once the camera runs, the guide docks at
// the bottom so the preview stays visible. The frame check reads a ref the frame loop writes
// (polled every 400 ms here, so the hot loop never re-renders React).
//
// Steps that need the golfer in position (frame check, mat lock) do not wait for a tap: once
// green for about a second they latch and move on after a visible 3-2-1 countdown, with a chime
// and a spoken cue (StepGate). Next stays tappable; it asks to confirm if the step was never green.
import { useEffect, useRef, useState, type RefObject } from 'react';
import { StepGate, type GateView } from '../../core/stepGate.ts';
import type { MatStatus } from '../../engine/matController.ts';
import { PLACEMENT_SENTENCE } from '../../core/placement.ts';
import { PlacementDiagram } from './PlacementDiagram.tsx';

/** mat: the mat is in the picture (or no-mat mode); placement: face-on or down the target line */
export type FrameCheck = { person: boolean; fullBody: boolean; fps: number; mat?: boolean; placement?: 'face-on' | 'down-the-line' | 'unknown'; placementReason?: string };
export type OnboardStep = 'place' | 'frame' | 'mat' | 'swing' | 'done';

export const ONBOARDED_KEY = 'swingcam.onboarded.v1';
export const isOnboarded = () => {
  try { return localStorage.getItem(ONBOARDED_KEY) === '1'; } catch { return false; }
};
export const setOnboarded = (v: boolean) => {
  try { if (v) localStorage.setItem(ONBOARDED_KEY, '1'); else localStorage.removeItem(ONBOARDED_KEY); } catch { /* private mode */ }
};

const STEPS: { id: Exclude<OnboardStep, 'done'>; name: string }[] = [
  { id: 'place', name: 'Place' },
  { id: 'frame', name: 'Frame' },
  { id: 'mat', name: 'Mat' },
  { id: 'swing', name: 'Swing' },
];

/** Drive a StepGate every 100 ms while `active`: green() is read each tick (refs, no re-render per
 *  frame); onAdvance runs once when the countdown ends; onCue when it starts. */
function useGate(active: boolean, green: () => boolean, onAdvance: () => void, onCue: () => void) {
  const gate = useRef(new StepGate());
  const [view, setView] = useState<GateView>({ latched: false, everGreen: false, count: null, advance: false, cue: false });
  const fns = useRef({ green, onAdvance, onCue });
  fns.current = { green, onAdvance, onCue };
  useEffect(() => {
    if (!active) return;
    gate.current = new StepGate();
    const t = setInterval(() => {
      const v = gate.current.update(performance.now() / 1000, fns.current.green());
      if (v.cue) fns.current.onCue();
      setView((p) => (p.latched === v.latched && p.everGreen === v.everGreen && p.count === v.count ? p : v));
      if (v.advance) fns.current.onAdvance();
    }, 100);
    return () => clearInterval(t);
  }, [active]);
  return { view, needsConfirm: () => gate.current.needsConfirm(), hold: () => { gate.current.hold(); setView((p) => ({ ...p, count: null })); } };
}

export function Onboarding({ status, error, onStart, frame, mat, shots, onLockMat, onAdjustMat, onFinish, guided, hidden, footer, beforeStart, canStart = true, cue }: {
  status: 'off' | 'starting' | 'live' | 'error';
  error: string;
  onStart: () => void;
  frame: RefObject<FrameCheck>;
  mat: MatStatus | null;
  shots: number;
  onLockMat: () => void;
  onAdjustMat: () => void;
  onFinish: () => void;
  /** false: a returning user, show only the start card */
  guided: boolean;
  /** hidden (kept mounted) while the mat tools need the bottom of the picture */
  hidden?: boolean;
  footer?: React.ReactNode;
  /** above the Start button on the Place card (camera choice) */
  beforeStart?: React.ReactNode;
  /** false: no camera here, so no Start button (the footer offers the demo) */
  canStart?: boolean;
  /** chime and (if speech is on) say this: a step is about to move on by itself */
  cue?: (text: string) => void;
}) {
  const [step, setStep] = useState<OnboardStep>('place');
  const [check, setCheck] = useState<FrameCheck>({ person: false, fullBody: false, fps: 0 });
  // Next asks to confirm only if you were never seen head to feet
  const everBody = useRef(false);
  const [confirm, setConfirm] = useState(false);
  const shots0 = useRef(shots);
  const matRef = useRef(mat);
  matRef.current = mat;
  const go = (s: OnboardStep) => {
    setConfirm(false);
    setStep(s);
  };
  // frame check: in view head to feet, the mat in the picture, not down the line (the frame rate
  // is advice, not a gate)
  const frameGate = useGate(
    step === 'frame',
    () => { const f = frame.current; return !!f?.person && !!f.fullBody && f.mat !== false && f.placement !== 'down-the-line'; },
    () => go('mat'),
    () => cue?.('Frame looks good. Next, the mat.'),
  );
  const matGate = useGate(step === 'mat', () => !!matRef.current?.fit, () => { onLockMat(); go('swing'); }, () => cue?.('Mat found. Locking it.'));

  // camera live: on to the frame check
  useEffect(() => {
    if (status === 'live' && step === 'place') {
      if (!guided) onFinish();
      else setStep('frame');
    }
  }, [status, step, guided, onFinish]);

  // frame check: poll the ref the frame loop writes
  useEffect(() => {
    if (step !== 'frame') return;
    const t = setInterval(() => {
      const f = frame.current;
      if (!f) return;
      if (f.person && f.fullBody) everBody.current = true;
      setCheck((c) => (c.person === f.person && c.fullBody === f.fullBody && c.mat === f.mat && c.placement === f.placement && Math.round(c.fps) === Math.round(f.fps) ? c : { ...f }));
    }, 400);
    return () => clearInterval(t);
  }, [step, frame]);

  // a recorded swing completes the setup, whatever step it is on
  useEffect(() => {
    if (status === 'live' && shots > shots0.current && step !== 'done' && step !== 'place') setStep('done');
  }, [shots, status, step]);

  useEffect(() => {
    if (step !== 'done') return;
    const t = setTimeout(onFinish, 3500);
    return () => clearTimeout(t);
  }, [step, onFinish]);

  const idx = step === 'done' ? STEPS.length : STEPS.findIndex((s) => s.id === step);

  if (step === 'place') {
    return (
      <div className="absolute inset-0 z-10 flex items-center justify-center p-3 pt-[7rem] landscape:pt-[6.5rem] overflow-y-auto">
        <section data-testid="onboarding" data-step="place" aria-labelledby="ob-title" className="enter panel w-full max-w-xl p-5 sm:p-6 max-h-full overflow-y-auto scroll-thin">
          {guided && <Progress idx={0} />}
          <div className="flex gap-5 items-center mt-3">
            <div className="min-w-0 space-y-2">
              <h1 id="ob-title" className="text-2xl sm:text-3xl font-bold tracking-tight">
                {guided ? <>Set up <span className="glow-text">swingcam</span></> : <>Welcome back to <span className="glow-text">swingcam</span></>}
              </h1>
              <p className="text-ink-2 text-sm leading-relaxed">
                Place your phone, tablet or laptop so the camera sees you <strong className="text-ink">face-on</strong>, head to feet, with the{' '}
                <strong className="text-ink">mat on the ground</strong> in view. Any height or distance that fits works.
              </p>
            </div>
          </div>
          <PlacementDiagram className="mt-3 mx-auto w-full max-w-[18rem] sm:max-w-[22rem]" />
          <p className="mt-2 text-sm text-ink-2 sm:hidden">Hold the phone or tablet upright (portrait).</p>
          {guided && (
            // phone: the diagram says it; the tips would push Start camera off the screen
            <ul className="mt-4 hidden sm:grid sm:grid-cols-2 gap-2 text-sm text-ink-2">
              <Tip>Stand side-on to the target, facing the camera.</Tip>
              <Tip>Phone or tablet upright (portrait): you fit head to feet.</Tip>
              <Tip>Bright light lets the camera run at 60 fps.</Tip>
              <Tip>The whole mat visible, not cut off at the edge.</Tip>
              <Tip>Everything stays on this device. No account.</Tip>
            </ul>
          )}
          {beforeStart}
          {canStart && (
            <button className="btn btn-primary w-full mt-5 h-12 text-base" disabled={status === 'starting'} onClick={onStart}>
              {status === 'starting' ? 'Starting…' : 'Start camera'}
            </button>
          )}
          {status === 'error' && <p role="alert" className="mt-3 text-danger text-sm">{error}</p>}
          {footer}
        </section>
      </div>
    );
  }

  return (
    <section
      data-testid="onboarding"
      data-step={step}
      aria-labelledby="ob-step"
      aria-live="polite"
      hidden={hidden}
      className="enter panel absolute z-10 left-2 right-2 bottom-2 p-4
        landscape:right-auto landscape:left-3 landscape:bottom-3 landscape:w-[min(26rem,calc(54vw))]
        md:right-auto md:left-3 md:bottom-3 md:w-[26rem]"
    >
      <Progress idx={idx} />
      {step === 'frame' && (
        <>
          <h2 id="ob-step" className="mt-3 font-semibold text-lg">Frame check</h2>
          <p className="text-sm text-ink-2 mt-1">Stand where you will swing. The skeleton should follow you.</p>
          {check.placement === 'down-the-line' && (
            <div data-testid="placement-warning" role="alert" className="mt-2 rounded-xl bg-danger/15 p-2">
              <PlacementDiagram compact className="max-w-[16rem]" />
              <p className="text-sm font-semibold">{PLACEMENT_SENTENCE}</p>
            </div>
          )}
          <ul className="mt-3 space-y-1.5 text-sm">
            <Check testid="check-person" ok={check.person}>You are in view</Check>
            <Check testid="check-body" ok={check.fullBody}>Head to feet in the picture</Check>
            {check.mat !== undefined && <Check testid="check-mat-in-view" ok={check.mat}>The mat in the picture</Check>}
            <Check testid="check-face-on" ok={check.placement === 'face-on'}>{check.placement === 'down-the-line' ? <span className="text-danger font-medium">Not face-on: {check.placementReason}</span> : 'Face-on'}</Check>
            <Check testid="check-fps" ok={check.fps >= 24}>Camera {check.fps > 0 ? `${check.fps.toFixed(0)} fps` : 'frame rate'}</Check>
          </ul>
          <AutoNext view={frameGate.view} what="the mat" onWait={frameGate.hold} />
          {confirm ? (
            <Confirm text="You have not been seen head to feet yet. Continue anyway?" onStay={() => setConfirm(false)} onGo={() => go('mat')} />
          ) : (
            <Buttons>
              <button className="btn" onClick={() => go('mat')}>Skip</button>
              <button className="btn btn-primary" onClick={() => (frameGate.needsConfirm() && !everBody.current ? setConfirm(true) : go('mat'))}>Next</button>
            </Buttons>
          )}
        </>
      )}
      {step === 'mat' && (
        <>
          <h2 id="ob-step" className="mt-3 font-semibold text-lg">Mat lock</h2>
          <p className="text-sm text-ink-2 mt-1">
            {mat?.fit ? 'The mat outline is drawn in white. Lock it if it matches; drag the corners if not.' : 'Looking for the green mat…'}
          </p>
          <ul className="mt-3 space-y-1.5 text-sm">
            <Check testid="check-mat" ok={!!mat?.fit}>{mat?.fit ? `Mat found (${mat.source})` : 'Mat not found yet'}</Check>
          </ul>
          <AutoNext view={matGate.view} what="locking the mat" onWait={matGate.hold} />
          {confirm ? (
            <Confirm text="No mat found yet: shots will be measured without it. Continue anyway?" onStay={() => setConfirm(false)} onGo={() => go('swing')} />
          ) : (
            <Buttons>
              <button className="btn" onClick={onAdjustMat}>Adjust corners</button>
              <button className="btn" onClick={() => (matGate.needsConfirm() ? setConfirm(true) : go('swing'))}>Skip</button>
              <button className="btn btn-primary" disabled={!mat?.fit} onClick={() => { onLockMat(); go('swing'); }}>Lock mat</button>
            </Buttons>
          )}
        </>
      )}
      {step === 'swing' && (
        <>
          <h2 id="ob-step" className="mt-3 font-semibold text-lg">Test swing</h2>
          <p className="text-sm text-ink-2 mt-1">
            Address the ball line and hold still for a second (the badge turns <strong className="text-ink">ADDRESS</strong>), then swing.
          </p>
          <Buttons>
            <button className="btn" onClick={onFinish}>Finish without a swing</button>
          </Buttons>
        </>
      )}
      {step === 'done' && (
        <>
          <h2 id="ob-step" className="mt-3 font-semibold text-lg"><span className="glow-text">You are set.</span></h2>
          <p className="text-sm text-ink-2 mt-1">Every number is badged measured, estimated or modelled, with a confidence bar per shot.</p>
          <Buttons>
            <button className="btn btn-primary" onClick={onFinish}>Start practising</button>
          </Buttons>
        </>
      )}
    </section>
  );
}

function Progress({ idx }: { idx: number }) {
  return (
    <ol className="flex gap-1.5" aria-label={`Setup step ${Math.min(idx + 1, STEPS.length)} of ${STEPS.length}`}>
      {STEPS.map((s, i) => (
        <li key={s.id} className="flex-1 min-w-0">
          <div className={`h-1 rounded-full transition-colors duration-300 ${i < idx ? 'bg-accent' : i === idx ? 'bg-accent/60' : 'bg-white/10'}`} />
          <span className={`label block mt-1 truncate ${i <= idx ? 'text-ink-2' : ''}`}>{s.name}</span>
        </li>
      ))}
    </ol>
  );
}

/** "Next in 3" with a ring, while a latched step counts down; Wait stops it. */
function AutoNext({ view, what, onWait }: { view: GateView; what: string; onWait: () => void }) {
  if (view.count === null) return null;
  return (
    <div data-testid="auto-advance" data-count={view.count} role="status" className="mt-3 flex items-center gap-3 rounded-xl bg-accent/15 px-3 py-2">
      <span key={view.count} className="pop grid place-items-center w-9 h-9 rounded-full bg-accent text-[#042f2e] text-lg font-bold tabular-nums">{view.count}</span>
      <span className="flex-1 text-sm">Looks good. On to {what} in {view.count}…</span>
      <button className="btn h-9 min-h-9 text-sm" onClick={onWait}>Wait</button>
    </div>
  );
}

function Confirm({ text, onStay, onGo }: { text: string; onStay: () => void; onGo: () => void }) {
  return (
    <div data-testid="confirm-next" role="alertdialog" aria-label="Continue anyway?" className="mt-3 rounded-xl bg-amber/15 px-3 py-2">
      <p className="text-sm">{text}</p>
      <Buttons>
        <button className="btn" onClick={onStay}>Stay</button>
        <button className="btn btn-primary" onClick={onGo}>Continue</button>
      </Buttons>
    </div>
  );
}

function Buttons({ children }: { children: React.ReactNode }) {
  return <div className="mt-4 flex flex-wrap justify-end gap-2">{children}</div>;
}

function Tip({ children }: { children: React.ReactNode }) {
  return (
    <li className="flex gap-2 items-start">
      <span aria-hidden="true" className="mt-1.5 w-1.5 h-1.5 rounded-full bg-accent shrink-0" />
      <span>{children}</span>
    </li>
  );
}

function Check({ ok, testid, children }: { ok: boolean; testid: string; children: React.ReactNode }) {
  return (
    <li data-testid={testid} data-ok={ok ? '1' : '0'} className="flex items-center gap-2">
      <span aria-hidden="true" className={`grid place-items-center w-5 h-5 rounded-full text-[11px] font-bold ${ok ? 'bg-accent text-[#042f2e]' : 'bg-white/10 text-ink-3'}`}>
        {ok ? '✓' : '·'}
      </span>
      <span className={ok ? 'text-ink' : 'text-ink-2'}>{children}</span>
      <span className="sr-only">{ok ? 'ok' : 'waiting'}</span>
    </li>
  );
}
