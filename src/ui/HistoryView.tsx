// Session stats from IndexedDB: dispersion plot (carry vs offline, coloured by club) and
// per-club averages.
import { useEffect, useState } from 'react';
import { CLUBS } from '../core/clubs.ts';
import { allShots, clearShots, statsByClub, type ShotRecord } from '../store/history.ts';
import { distNum } from './format.ts';
import { Sheet } from './v2/Sheet.tsx';

const COLOURS = ['#f97316', '#eab308', '#84cc16', '#22c55e', '#14b8a6', '#06b6d4', '#3b82f6', '#8b5cf6', '#ec4899'];
const colourOf = (club: string) => COLOURS[Math.max(0, CLUBS.findIndex((c) => c.id === club))];

export function HistoryView({ units, refresh, onClose }: { units: 'yards' | 'metres'; refresh: number; onClose: () => void }) {
  const [shots, setShots] = useState<ShotRecord[]>([]);
  useEffect(() => {
    allShots().then(setShots).catch(() => setShots([]));
  }, [refresh]);
  const u = units === 'yards' ? 'yd' : 'm';
  const maxCarry = Math.max(50, ...shots.map((s) => distNum(s.carryM, units))) * 1.1;
  const maxOff = Math.max(10, ...shots.map((s) => Math.abs(distNum(s.offlineM, units)))) * 1.2;
  const W = 320, H = 360;
  const x = (off: number) => W / 2 + (off / maxOff) * (W / 2 - 10);
  const y = (carry: number) => H - 20 - (carry / maxCarry) * (H - 40);
  const stats = statsByClub(shots);
  return (
    <Sheet
      testid="history"
      title={<>History · {shots.length} shots</>}
      onClose={onClose}
      actions={
        <button className="btn h-9 min-h-9 text-xs" onClick={() => { if (confirm('Delete all saved shots on this device?')) void clearShots().then(() => setShots([])); }}>
          Clear
        </button>
      }
    >
      <div className="space-y-3 text-sm">
      {shots.length === 0 && (
        <p data-testid="history-empty" className="rounded-xl bg-sunk border border-line p-4 text-ink-2">
          No shots yet. Swing on the mat: every shot lands here, kept on this device only.
        </p>
      )}
      <svg data-testid="dispersion" style={shots.length === 0 ? { display: 'none' } : undefined} viewBox={`0 0 ${W} ${H}`} className="w-full rounded-xl bg-sunk border border-line" role="img" aria-label="Dispersion: carry against offline, one dot per shot">
        <line x1={W / 2} x2={W / 2} y1={10} y2={H - 20} stroke="var(--accent)" strokeOpacity={0.45} strokeDasharray="4 4" />
        {[0.25, 0.5, 0.75, 1].map((k) => (
          <g key={k}>
            <line x1={0} x2={W} y1={y(maxCarry * k)} y2={y(maxCarry * k)} stroke="white" strokeOpacity={0.12} />
            <text x={4} y={y(maxCarry * k) - 3} fill="var(--ink-3)" fontSize={10}>{(maxCarry * k).toFixed(0)} {u}</text>
          </g>
        ))}
        {shots.map((s) => (
          <circle key={s.id} cx={x(distNum(s.offlineM, units))} cy={y(distNum(s.carryM, units))} r={4} fill={colourOf(s.club)} fillOpacity={0.85} />
        ))}
        <text x={W / 2} y={H - 6} fill="var(--ink-3)" fontSize={10} textAnchor="middle">offline (L / R)</text>
      </svg>
      <table className="w-full text-xs tabular-nums" style={shots.length === 0 ? { display: 'none' } : undefined}>
        <thead className="text-ink-3">
          <tr><th className="text-left">Club</th><th>n</th><th>Carry ~</th><th>Offline ~</th><th>Spread</th><th>Tempo</th></tr>
        </thead>
        <tbody>
          {stats.map((s) => (
            <tr key={s.club}>
              <td><span className="inline-block w-2 h-2 rounded-full mr-1" style={{ background: colourOf(s.club) }} />{s.club}</td>
              <td className="text-center">{s.n}</td>
              <td className="text-center">{distNum(s.avgCarryM, units).toFixed(0)}</td>
              <td className="text-center">{distNum(s.avgOfflineM, units).toFixed(0)}</td>
              <td className="text-center">±{distNum(s.sdOfflineM, units).toFixed(0)}</td>
              <td className="text-center">{s.avgTempo.toFixed(1)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      </div>
    </Sheet>
  );
}
