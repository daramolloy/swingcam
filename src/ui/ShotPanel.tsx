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
import { badgeFor, type Badge, type Confidence, type MetricKey } from '../core/quality.ts';
import { ConfidenceBar, MetricBadge } from './v2/Badges.tsx';
import { Sheet } from './v2/Sheet.tsx';
import { shotReadout, type Labelled } from '../core/provenance.ts';

const SOURCE: Record<string, string> = { clubhead: 'clubhead track', wrist: 'wrist speed', default: 'default (no speed seen)' };

export function ShotPanel({ shot, previous, units, onClose, onCalibrate, confidence, onNotASwing }: {
  shot: Shot;
  confidence?: Confidence;
  previous: Flight[];
  units: 'yards' | 'metres';
  onClose: () => void;
  onCalibrate: (carryM: number) => void;
  /** drop this shot from history and wait for the next address */
  onNotASwing?: () => void;
}) {
  const [tab, setTab] = useState<'flight' | 'replay'>('flight');
  const [cal, setCal] = useState('');
  const m = shot.model;
  const f = m.flight;
  const d = shot.divot;
  const ctx = { divotFound: !!d?.found, speedSource: m.speedSource };
  const b = (k: MetricKey) => badgeFor(k, ctx);
  // ticket C's provenance for the roll-out and launch numbers it adds (total, roll, attack)
  const r = shotReadout(m, d);
  return (
    <Sheet
      testid="shot-panel"
      title={<>Shot {shot.n} · {m.club.name}</>}
      onClose={onClose}
      wide
      actions={
        <div className="inline-flex rounded-xl p-0.5 bg-white/5" role="group" aria-label="View">
          <button className="chip min-h-8" aria-pressed={tab === 'flight'} onClick={() => setTab('flight')}>Flight</button>
          <button className="chip min-h-8" aria-pressed={tab === 'replay'} onClick={() => setTab('replay')}>Replay</button>
          {onNotASwing && <button data-testid="not-a-swing-panel" className="chip min-h-8" onClick={onNotASwing}>Not a swing</button>}
        </div>
      }
    >
      <div className="space-y-3">
      {tab === 'flight' ? (
        <>
          <Range3D flight={f} previous={previous} units={units} roll={m.roll} />
          {confidence && <ConfidenceBar c={confidence} />}
          <div data-testid="shot-numbers" className="grid grid-cols-3 sm:grid-cols-4 gap-x-3 gap-y-2.5 text-sm">
            <Num label="Carry" value={dist(f.carryM, units)} badge={b('carry')} />
            <Num label="Total" value={dist(m.roll.totalM, units)} badge={r.total.source} l={r.total} />
            <Num label="Roll" value={dist(m.roll.rollM, units)} badge={r.roll.source} l={r.roll} />
            <Num label="Offline" value={offline(f.offlineM, units)} badge={b('offline')} />
            <Num label="Apex" value={dist(f.apexM, units)} badge={b('apex')} />
            <Num label="Tempo" value={`${shot.tempo.toFixed(1)}:1`} badge={b('tempo')} />
            <Num label="Club speed" value={mph(m.launch.clubSpeedMps)} badge={b('clubSpeed')} />
            <Num label="Ball speed" value={mph(m.launch.launch.ballSpeedMps)} badge={b('ballSpeed')} />
            <Num label="Launch" value={`${m.launch.launch.vlaDeg.toFixed(1)}°`} badge={b('launch')} />
            <Num label="Attack" value={`${signed(m.launch.attackDeg)}°`} badge={r.attack.source} l={r.attack} />
            <Num label="Spin" value={`${(m.launch.launch.spinRpm / 1000).toFixed(1)}k`} badge={b('spin')} />
            <Num label="Strike" value={cap(m.launch.strike)} badge={b('strike')} />
            <Num label="Shape" value={cap(m.launch.shape)} badge={b('shape')} />
            <Num label="Low point" value={d?.found ? `${signed(d.lowPointCm!)} cm` : '—'} badge={b('lowPoint')} />
            <Num label="Path" value={d?.found ? `${signed(d.pathDeg!)}°` : '—'} badge={b('path')} />
            <Num label="Face" value={d?.found ? `${signed(d.faceDeg!)}°` : '—'} badge={b('face')} />
            <Num label="Sway" value={`${Math.abs(shot.swayHeadCm).toFixed(1)} cm`} badge={b('sway')} />
          </div>
          {d && <DivotView divot={d} ballLineCm={shot.ballLineCm} />}
          <p className="text-xs text-ink-3">
            Badges: measured (read from the camera), estimated (inferred), modelled (launch and flight model). Speed from the {SOURCE[m.speedSource]}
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
            <label className="text-ink-2" htmlFor="cal-carry">This carried</label>
            <input id="cal-carry" value={cal} onChange={(e) => setCal(e.target.value)} inputMode="numeric" placeholder={units === 'yards' ? 'yd' : 'm'} className="w-16 h-9 px-2 rounded-lg bg-white/10 border border-line" />
            <button className="btn h-9 min-h-9 text-xs">Calibrate {m.club.name}</button>
          </form>
        </>
      ) : (
        <ReplayView replay={shot.capture.replay} onClose={() => setTab('flight')} />
      )}
      </div>
    </Sheet>
  );
}

function Num({ label, value, badge, l }: { label: string; value: string; badge: Badge; l?: Labelled }) {
  return (
    <div className="flex flex-col min-w-0 gap-0.5" data-source={l?.source} title={l ? `${l.source}, ${Math.round(l.confidence * 100)}% confidence: ${l.note}` : undefined}>
      <span className="label flex items-center gap-1 whitespace-nowrap">
        {label} <MetricBadge badge={badge} />
      </span>
      <span className="font-mono font-semibold tabular-nums truncate">{value}</span>
    </div>
  );
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
