// Settings: handedness, units, height, mat size, ball line, chime, calibration reset.
import type { Settings } from '../store/settings.ts';

export function SettingsView({ s, set, onClose, onSaveSession }: { s: Settings; set: (p: Partial<Settings>) => void; onClose: () => void; onSaveSession?: () => void }) {
  return (
    <div data-testid="settings" className="p-4 bg-neutral-900/95 rounded-2xl space-y-3 text-sm max-h-[calc(100vh-1.5rem)] overflow-y-auto">
      <div className="flex items-center">
        <span className="font-semibold">Settings</span>
        <div className="flex-1" />
        <button className="px-2 py-0.5 rounded bg-white/10" onClick={onClose}>✕</button>
      </div>
      <Row label="Golfer">
        <Seg value={s.handedness} options={[['right', 'Right-handed'], ['left', 'Left-handed']]} onChange={(v) => set({ handedness: v })} />
      </Row>
      <Row label="Units">
        <Seg value={s.units} options={[['yards', 'Yards'], ['metres', 'Metres']]} onChange={(v) => set({ units: v })} />
      </Row>
      <Row label={`Height ${s.heightCm} cm`}>
        <input type="range" min={140} max={210} value={s.heightCm} onChange={(e) => set({ heightCm: Number(e.target.value) })} className="w-full" />
      </Row>
      <Row label="Mat size (cm)">
        <div className="flex gap-2 items-center">
          <input aria-label="mat width" type="number" min={30} max={200} value={s.matWidthCm} onChange={(e) => set({ matWidthCm: Number(e.target.value) || 60, ballLineCm: Math.min(s.ballLineCm, Number(e.target.value) || 60) })} className="w-20 px-2 py-1 rounded bg-white/10" />
          ×
          <input aria-label="mat depth" type="number" min={15} max={200} value={s.matDepthCm} onChange={(e) => set({ matDepthCm: Number(e.target.value) || 30 })} className="w-20 px-2 py-1 rounded bg-white/10" />
          <span className="text-neutral-400 text-xs">along × across the target line</span>
        </div>
      </Row>
      <Row label={`Ball line ${s.ballLineCm.toFixed(0)} cm along the mat${s.ballLineCm === s.matWidthCm / 2 ? ' (centre)' : ''}`}>
        <input type="range" min={0} max={s.matWidthCm} step={0.5} value={s.ballLineCm} onChange={(e) => set({ ballLineCm: Number(e.target.value) })} className="w-full" />
      </Row>
      <Row label="Mat">
        <Seg value={s.matMode} options={[['mat', 'Divot mat'], ['noMat', 'No mat']]} onChange={(v) => set({ matMode: v })} />
        {s.matMode === 'noMat' && <p className="text-xs text-neutral-400 mt-1">Tempo, sway, hand and club speed from the wrists and a modelled flight; low point and path need the mat.</p>}
      </Row>
      <Row label="Mat colour">
        <div className="flex gap-2 items-center text-xs">
          <span className="text-neutral-400">{s.customMat ? 'Custom (learned from a tap)' : 'Green-and-white (default). Tap the mat in the Mat editor to learn another colour.'}</span>
          {s.customMat && <button className="px-2 py-0.5 rounded bg-white/15" onClick={() => set({ customMat: null })}>Use default</button>}
        </div>
      </Row>
      <Row label="Camera shutter (streak speed)">
        <Seg value={s.exposureS === null ? 'auto' : String(Math.round(1 / s.exposureS))} options={[['auto', 'Frame time'], ['120', '1/120 s'], ['250', '1/250 s']]} onChange={(v) => set({ exposureS: v === 'auto' ? null : 1 / Number(v) })} />
      </Row>
      <Row label="Address chime">
        <Seg value={s.chime ? 'on' : 'off'} options={[['on', 'On'], ['off', 'Off']]} onChange={(v) => set({ chime: v === 'on' })} />
      </Row>
      <Row label="Carry calibration">
        <div className="flex flex-wrap gap-1 text-xs">
          {Object.entries(s.calibration).length === 0 && <span className="text-neutral-400">none yet (use “This carried …” after a shot)</span>}
          {Object.entries(s.calibration).map(([club, k]) => (
            <span key={club} className="px-2 py-0.5 rounded bg-white/10">{club} × {k!.toFixed(2)}</span>
          ))}
          {Object.entries(s.calibration).length > 0 && (
            <button className="px-2 py-0.5 rounded bg-white/15" onClick={() => set({ calibration: {} })}>Reset</button>
          )}
        </div>
      </Row>
      {onSaveSession && (
        <Row label="Session file">
          <button data-testid="save-session" className="px-2 py-1 rounded bg-white/15 text-xs" onClick={onSaveSession}>Save the last swing (frames + analysis)</button>
        </Row>
      )}
      <p className="text-xs text-neutral-400">Everything stays on this iPad (localStorage and IndexedDB). No account, no server.</p>
    </div>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="space-y-1">
      <div className="text-xs uppercase tracking-wider text-neutral-400">{label}</div>
      {children}
    </div>
  );
}

function Seg<T extends string>({ value, options, onChange }: { value: T; options: [T, string][]; onChange: (v: T) => void }) {
  return (
    <div className="inline-flex rounded-lg overflow-hidden border border-white/15">
      {options.map(([v, l]) => (
        <button key={v} className={`px-3 py-1 ${value === v ? 'bg-emerald-500 text-black font-semibold' : 'bg-white/5'}`} onClick={() => onChange(v)}>
          {l}
        </button>
      ))}
    </div>
  );
}
