// Shot flight and divot view, shown after each swing: 3D range with the arc, the top-down
// divot crop next to the ball line, the numbers (estimates marked ~), and the slow-mo replay.
import { useState } from 'react';
import type { Flight } from '../core/rk4.ts';
import { YD } from '../core/rk4.ts';
import type { Shot } from '../engine/shotPipeline.ts';
import { DivotView } from './DivotView.tsx';
import { dist, mph, offline, signed } from './format.ts';
import { Range3D } from './Range3D.tsx';
import { ReplayView } from './ReplayView.tsx';

const SOURCE: Record<string, string> = { clubhead: 'clubhead track', wrist: 'wrist speed', default: 'default (no speed seen)' };

export function ShotPanel({ shot, previous, units, onClose, onCalibrate }: {
  shot: Shot;
  previous: Flight[];
  units: 'yards' | 'metres';
  onClose: () => void;
  onCalibrate: (carryM: number) => void;
}) {
  const [tab, setTab] = useState<'flight' | 'replay'>('flight');
  const [cal, setCal] = useState('');
  const m = shot.model;
  const f = m.flight;
  const d = shot.divot;
  return (
    <div data-testid="shot-panel" className="p-3 bg-neutral-900/95 rounded-2xl space-y-2 max-h-[calc(100vh-1.5rem)] overflow-y-auto">
      <div className="flex items-center gap-2 text-sm">
        <span className="font-semibold">Shot {shot.n} · {m.club.name}</span>
        <div className="flex-1" />
        <button className={`px-2 py-0.5 rounded ${tab === 'flight' ? 'bg-white/25' : 'bg-white/10'}`} onClick={() => setTab('flight')}>Flight</button>
        <button className={`px-2 py-0.5 rounded ${tab === 'replay' ? 'bg-white/25' : 'bg-white/10'}`} onClick={() => setTab('replay')}>Replay</button>
        <button className="px-2 py-0.5 rounded bg-white/10" onClick={onClose}>✕</button>
      </div>
      {tab === 'flight' ? (
        <>
          <Range3D flight={f} previous={previous} units={units} />
          <div data-testid="shot-numbers" className="grid grid-cols-4 gap-2 text-sm">
            <Num label="Carry" value={dist(f.carryM, units)} est />
            <Num label="Offline" value={offline(f.offlineM, units)} est />
            <Num label="Apex" value={dist(f.apexM, units)} est />
            <Num label="Tempo" value={`${shot.tempo.toFixed(1)}:1`} />
            <Num label="Club speed" value={mph(m.launch.clubSpeedMps)} est />
            <Num label="Ball speed" value={mph(m.launch.launch.ballSpeedMps)} est />
            <Num label="Launch" value={`${m.launch.launch.vlaDeg.toFixed(1)}°`} est />
            <Num label="Spin" value={`${(m.launch.launch.spinRpm / 1000).toFixed(1)}k`} est />
            <Num label="Strike" value={cap(m.launch.strike)} est />
            <Num label="Shape" value={cap(m.launch.shape)} est />
            <Num label="Low point" value={d?.found ? `${signed(d.lowPointCm!)} cm` : '—'} est />
            <Num label="Path / face" value={d?.found ? `${signed(d.pathDeg!)}° / ${signed(d.faceDeg!)}°` : '—'} est />
          </div>
          {d && <DivotView divot={d} ballLineCm={shot.ballLineCm} />}
          <p className="text-[11px] text-neutral-400">
            ~ = estimate. Speed from the {SOURCE[m.speedSource]}
            {m.calibration !== 1 ? `, × ${m.calibration.toFixed(2)} calibration` : ''}. Face angle is inferred from the brush mark, not measured.
          </p>
          <form
            className="flex items-center gap-2 text-xs"
            onSubmit={(e) => {
              e.preventDefault();
              const v = Number(cal);
              if (v > 0) onCalibrate(units === 'yards' ? v * YD : v);
              setCal('');
            }}
          >
            <span className="text-neutral-400">This carried</span>
            <input value={cal} onChange={(e) => setCal(e.target.value)} inputMode="numeric" placeholder={units === 'yards' ? 'yd' : 'm'} className="w-16 px-2 py-1 rounded bg-white/10" />
            <button className="px-2 py-1 rounded bg-white/15">Calibrate {m.club.name}</button>
          </form>
        </>
      ) : (
        <ReplayView replay={shot.capture.replay} onClose={() => setTab('flight')} />
      )}
    </div>
  );
}

function Num({ label, value, est }: { label: string; value: string; est?: boolean }) {
  return (
    <div className="flex flex-col">
      <span className="text-[10px] uppercase tracking-wider text-neutral-400">
        {label}
        {est && <span title="estimate"> ~</span>}
      </span>
      <span className="font-semibold tabular-nums">{value}</span>
    </div>
  );
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
