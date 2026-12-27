// Settings: handedness, units, height, mat size, ball line, chime, calibration reset.
import type { Settings } from '../store/settings.ts';
import { Sheet } from './v2/Sheet.tsx';

export function SettingsView({ s, set, onClose, onRerunSetup }: { s: Settings; set: (p: Partial<Settings>) => void; onClose: () => void; onRerunSetup?: () => void }) {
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
        <input type="range" min={140} max={210} value={s.heightCm} onChange={(e) => set({ heightCm: Number(e.target.value) })} className="w-full accent-[var(--accent)]" />
      </Row>
      <Row label="Mat size (cm)">
        <div className="flex gap-2 items-center">
          <input aria-label="mat width" type="number" min={30} max={200} value={s.matWidthCm} onChange={(e) => set({ matWidthCm: Number(e.target.value) || 60, ballLineCm: Math.min(s.ballLineCm, Number(e.target.value) || 60) })} className="w-20 h-9 px-2 rounded-lg bg-white/10 border border-line" />
          ×
          <input aria-label="mat depth" type="number" min={15} max={200} value={s.matDepthCm} onChange={(e) => set({ matDepthCm: Number(e.target.value) || 30 })} className="w-20 h-9 px-2 rounded-lg bg-white/10 border border-line" />
          <span className="text-ink-3 text-xs">along × across the target line</span>
        </div>
      </Row>
      <Row label={`Ball line ${s.ballLineCm.toFixed(0)} cm along the mat${s.ballLineCm === s.matWidthCm / 2 ? ' (centre)' : ''}`}>
        <input type="range" min={0} max={s.matWidthCm} step={0.5} value={s.ballLineCm} onChange={(e) => set({ ballLineCm: Number(e.target.value) })} className="w-full accent-[var(--accent)]" />
      </Row>
      <Row label="Address chime">
        <Seg value={s.chime ? 'on' : 'off'} options={[['on', 'On'], ['off', 'Off']]} onChange={(v) => set({ chime: v === 'on' })} />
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
      <p className="text-xs text-ink-3">Everything stays on this device (localStorage and IndexedDB). No account, no server.</p>
      </div>
    </Sheet>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="space-y-1">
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
