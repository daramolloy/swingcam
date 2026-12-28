import { useState } from 'react';
// Settings: handedness, units, height, mat size, ball line, mat colour, chime, calibration reset,
// setup guide, build version, diagnostics.
import type { Settings } from '../store/settings.ts';
import { DEFAULT_MAT_COLOR, type MatColor } from '../vision/matColor.ts';
import { versionLabel } from '../version.ts';
import { Sheet } from './v2/Sheet.tsx';

export function SettingsView({ s, set, onClose, onMatDebug, onSaveDiagnostics, updateStatus, onSaveSession, onRerunSetup, onDeleteAll }: {
  s: Settings;
  set: (p: Partial<Settings>) => void;
  onClose: () => void;
  onMatDebug?: () => void;
  onSaveDiagnostics?: () => void;
  updateStatus?: string;
  onSaveSession?: () => void;
  onRerunSetup?: () => void;
  onDeleteAll?: () => void;
}) {
  const mc = s.matColor;
  const setMc = (p: Partial<MatColor>) => set({ matColor: { ...mc, ...p } });
  return (
    <Sheet testid="settings" title="Settings" onClose={onClose}>
      <div className="space-y-4 text-sm">
      <Row label="Golfer">
        <Seg value={s.handedness} options={[['right', 'Right-handed'], ['left', 'Left-handed']]} onChange={(v) => set({ handedness: v })} />
      </Row>
      <Row label="Units">
        <Seg value={s.units} options={[['yards', 'Yards'], ['metres', 'Metres']]} onChange={(v) => set({ units: v })} />
      </Row>
      <Row label={`Height ${s.heightCm} cm`}>
        <input aria-label="Height" type="range" min={140} max={210} value={s.heightCm} onChange={(e) => set({ heightCm: Number(e.target.value) })} className="w-full accent-[var(--accent)]" />
      </Row>
      <Row label="Camera (applies at the next start)">
        <Seg value={s.camera} options={[['front', 'Front'], ['rear', 'Rear (best accuracy)']]} onChange={(v) => set({ camera: v })} />
      </Row>
      <Row label="Spoken results (rear camera)">
        <Seg value={s.callouts ? 'on' : 'off'} options={[['on', 'On'], ['off', 'Off']]} onChange={(v) => set({ callouts: v === 'on' })} />
      </Row>
      <Row label="Address chime">
        <Seg value={s.chime ? 'on' : 'off'} options={[['on', 'On'], ['off', 'Off']]} onChange={(v) => set({ chime: v === 'on' })} />
      </Row>
      <Row label="Swing detection">
        <Seg value={s.swingSensitivity} options={[['strict', 'Strict'], ['normal', 'Normal'], ['relaxed', 'Relaxed']]} onChange={(v) => set({ swingSensitivity: v })} />
        <p className="text-xs text-ink-3 mt-1">Relaxed if real swings are missed; strict if walking about counts as swings.</p>
      </Row>
      <Row label="Mat">
        <Seg value={s.matMode} options={[['mat', 'Divot mat'], ['noMat', 'No mat']]} onChange={(v) => set({ matMode: v })} />
        {s.matMode === 'noMat' && <p className="text-xs text-neutral-400 mt-1">Tempo, sway, hand and club speed from the wrists and a modelled flight; low point and path need the mat.</p>}
      </Row>
      <Row label="Mat size (cm)">
        <div className="flex flex-wrap gap-2 items-center">
          <input aria-label="mat width" type="number" min={30} max={200} value={s.matWidthCm} onChange={(e) => set({ matWidthCm: Number(e.target.value) || 60, ballLineCm: Math.min(s.ballLineCm, Number(e.target.value) || 60) })} className="w-20 h-9 px-2 rounded-lg bg-white/10 border border-line" />
          ×
          <input aria-label="mat depth" type="number" min={15} max={200} value={s.matDepthCm} onChange={(e) => set({ matDepthCm: Number(e.target.value) || 30 })} className="w-20 h-9 px-2 rounded-lg bg-white/10 border border-line" />
          <span className="text-ink-3 text-xs">along × across the target line</span>
        </div>
      </Row>
      <Row label={`Ball line ${s.ballLineCm.toFixed(0)} cm along the mat${s.ballLineCm === s.matWidthCm / 2 ? ' (centre)' : ''}`}>
        <input aria-label="Ball line" type="range" min={0} max={s.matWidthCm} step={0.5} value={s.ballLineCm} onChange={(e) => set({ ballLineCm: Number(e.target.value) })} className="w-full accent-[var(--accent)]" />
      </Row>
      <Row label="Carry calibration">
        <div className="flex flex-wrap gap-1 text-xs">
          {Object.entries(s.calibration).length === 0 && <span className="text-ink-3">none yet (use “This carried …” after a shot)</span>}
          {Object.entries(s.calibration).map(([club, k]) => (
            <span key={club} className="chip min-h-7 font-mono">{club} × {k!.toFixed(2)}</span>
          ))}
          {Object.entries(s.calibration).length > 0 && (
            <button className="btn h-7 min-h-7 text-xs" onClick={() => set({ calibration: {} })}>Reset</button>
          )}
        </div>
      </Row>
      {onRerunSetup && (
        <Row label="Setup guide">
          <button className="btn" onClick={onRerunSetup}>Run the setup guide again</button>
        </Row>
      )}
      <h3 data-testid="settings-advanced" className="pt-3 border-t border-line text-xs font-semibold uppercase tracking-wider text-ink-3">Advanced (troubleshooting)</h3>
      <Row label="Custom mat colour">
        <div className="flex gap-2 items-center text-xs">
          <span className="text-neutral-400">{s.customMat ? 'Custom (learned from a tap)' : 'Green-and-white (default). Tap the mat in the live mat tools (Pipeline › Mat) to learn another colour.'}</span>
          {s.customMat && <button className="px-2 py-0.5 rounded bg-white/15" onClick={() => set({ customMat: null })}>Use default</button>}
        </div>
      </Row>
      <Row label="Camera shutter (streak speed)">
        <Seg value={s.exposureS === null ? 'auto' : String(Math.round(1 / s.exposureS))} options={[['auto', 'Frame time'], ['120', '1/120 s'], ['250', '1/250 s']]} onChange={(v) => set({ exposureS: v === 'auto' ? null : 1 / Number(v) })} />
      </Row>
      <Row label={`Mat colour: hue ${mc.hueMin}–${mc.hueMax}°`}>
        <div data-testid="mat-color" className="grid grid-cols-[6.5rem_1fr_2.8rem] gap-x-2 gap-y-1 items-center text-xs">
          <Slider label="Hue from" value={mc.hueMin} min={0} max={359} step={1} onChange={(v) => setMc({ hueMin: v })} />
          <Slider label="Hue to" value={mc.hueMax} min={0} max={359} step={1} onChange={(v) => setMc({ hueMax: v })} />
          <Slider label="Saturation ≥" value={mc.satMin} min={0} max={1} step={0.01} onChange={(v) => setMc({ satMin: v })} />
          <Slider label="Brightness ≥" value={mc.valMin} min={0} max={1} step={0.01} onChange={(v) => setMc({ valMin: v })} />
          <Slider label="Min area %" value={mc.minAreaPct} min={0.1} max={20} step={0.1} onChange={(v) => setMc({ minAreaPct: v })} />
        </div>
        <div className="flex flex-wrap gap-2 pt-1">
          <button className="btn h-8 min-h-8 text-xs" onClick={() => set({ matColor: DEFAULT_MAT_COLOR })}>Defaults (green mat)</button>
          {onMatDebug && <button className="btn h-8 min-h-8 text-xs" onClick={onMatDebug}>Live mat tools (learn from a tap)</button>}
        </div>
      </Row>
      {onSaveSession && (
        <Row label="Session file">
          <button data-testid="save-session" className="btn" onClick={onSaveSession}>Save the last swing (frames + analysis)</button>
        </Row>
      )}
      <Row label="Version">
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span data-testid="settings-version" className="font-mono">{versionLabel()}</span>
          {updateStatus && <span className="text-ink-3">{updateStatus}</span>}
          {onSaveDiagnostics && (
            <button data-testid="save-diagnostics" className="btn h-8 min-h-8 text-xs" onClick={onSaveDiagnostics}>Save diagnostics</button>
          )}
        </div>
      </Row>
      <p data-testid="privacy-note" className="text-xs text-ink-3">
        Privacy: everything runs on this device and nothing is uploaded. Your data stays in this browser until you delete it.
        Diagnostics and session files are only shared when you tap Save and choose where.
      </p>
      {onDeleteAll && <DeleteAll onDelete={onDeleteAll} />}
      </div>
    </Sheet>
  );
}

/** Two taps: the first asks, the second deletes (no browser confirm dialog, which iOS can suppress). */
function DeleteAll({ onDelete }: { onDelete: () => void }) {
  const [ask, setAsk] = useState(false);
  return (
    <Row label="Your data">
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <button data-testid="delete-all-data" className={`btn h-8 min-h-8 text-xs ${ask ? 'bg-danger text-white' : ''}`} onClick={() => (ask ? onDelete() : setAsk(true))}>
          {ask ? 'Tap again to delete everything' : 'Delete all my data'}
        </button>
        {ask && <button className="btn h-8 min-h-8 text-xs" onClick={() => setAsk(false)}>Keep it</button>}
        <span className="text-ink-3">Settings, shot history, drills and the offline copy of the app.</span>
      </div>
    </Row>
  );
}

function Slider({ label, value, min, max, step, onChange }: { label: string; value: number; min: number; max: number; step: number; onChange: (v: number) => void }) {
  return (
    <>
      <span className="text-ink-2">{label}</span>
      <input aria-label={label} type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} className="w-full accent-[var(--accent)]" />
      <span className="tabular-nums text-right font-mono">{step < 1 ? value.toFixed(2) : value}</span>
    </>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="space-y-1.5">
      <div className="label">{label}</div>
      {children}
    </div>
  );
}

function Seg<T extends string>({ value, options, onChange }: { value: T; options: [T, string][]; onChange: (v: T) => void }) {
  return (
    <div className="inline-flex flex-wrap gap-1 rounded-xl p-1 bg-white/5" role="group">
      {options.map(([v, l]) => (
        <button key={v} className="chip" aria-pressed={value === v} onClick={() => onChange(v)}>
          {l}
        </button>
      ))}
    </div>
  );
}
