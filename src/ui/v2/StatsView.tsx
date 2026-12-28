// Session summary and per-club stats (this session or all time), from the IndexedDB history.
import { useEffect, useState } from 'react';
import { MPH } from '../../core/rk4.ts';
import { allShots, sessionSummary, type ShotRecord } from '../../store/history.ts';
import { distNum } from '../format.ts';
import { MetricBadge } from './Badges.tsx';
import { Sheet } from './Sheet.tsx';

export function StatsView({ units, refresh, sessionStart, onClose }: { units: 'yards' | 'metres'; refresh: number; sessionStart: number; onClose: () => void }) {
  const [shots, setShots] = useState<ShotRecord[] | null>(null);
  const [scope, setScope] = useState<'session' | 'all'>('session');
  useEffect(() => {
    allShots().then(setShots).catch(() => setShots([]));
  }, [refresh]);
  const s = sessionSummary(shots ?? [], scope === 'session' ? sessionStart : 0);
  const u = units === 'yards' ? 'yd' : 'm';
  const d = (m: number) => distNum(m, units).toFixed(0);
  return (
    <Sheet testid="stats" title="Session stats" onClose={onClose} wide>
      <div className="inline-flex rounded-xl p-1 bg-white/5 mb-3" role="group" aria-label="Range of shots">
        {(['session', 'all'] as const).map((k) => (
          <button key={k} className="chip" aria-pressed={scope === k} onClick={() => setScope(k)}>
            {k === 'session' ? 'This session' : 'All time'}
          </button>
        ))}
      </div>
      <div className="grid grid-cols-3 gap-2">
        <Tile label="Shots"><span data-testid="stats-shots">{s.n}</span></Tile>
        <Tile label="Avg tempo">{s.avgTempo === null ? '—' : `${s.avgTempo.toFixed(1)}:1`}</Tile>
        <Tile label={`Longest (${u})`}>{s.longest ? d(s.longest.carryM) : '—'}</Tile>
      </div>
      {shots !== null && s.n === 0 ? (
        <p className="mt-4 text-sm text-ink-2">No shots {scope === 'session' ? 'in this session' : 'saved'} yet. Make a swing and the numbers land here.</p>
      ) : (
        <div className="mt-4 overflow-x-auto scroll-thin">
          <table className="w-full text-sm tabular-nums">
            <caption className="sr-only">Per-club averages</caption>
            <thead>
              <tr className="text-left">
                <th className="label py-1 pr-2 font-semibold">Club</th>
                <th className="label py-1 px-2 text-right">n</th>
                <th className="label py-1 px-2 text-right whitespace-nowrap">Carry <MetricBadge badge="modelled" /></th>
                <th className="label py-1 px-2 text-right">Best</th>
                <th className="label py-1 px-2 text-right">Spread</th>
                <th className="label py-1 px-2 text-right whitespace-nowrap">Low pt <MetricBadge badge="measured" /></th>
                <th className="label py-1 px-2 text-right whitespace-nowrap">Club <MetricBadge badge="estimated" /></th>
                <th className="label py-1 pl-2 text-right">Tempo</th>
              </tr>
            </thead>
            <tbody>
              {s.clubs.map((c) => (
                <tr key={c.club} data-testid={`stats-club-${c.club}`} className="border-t border-line">
                  <td className="py-2 pr-2 font-semibold">{c.club}</td>
                  <td className="py-2 px-2 text-right text-ink-2">{c.n}</td>
                  <td className="py-2 px-2 text-right font-mono font-semibold">{d(c.avgCarryM)}</td>
                  <td className="py-2 px-2 text-right font-mono">{d(c.bestCarryM)}</td>
                  <td className="py-2 px-2 text-right font-mono text-ink-2">±{d(c.sdOfflineM)}</td>
                  <td className="py-2 px-2 text-right font-mono">{c.avgLowPointCm === null ? '—' : `${c.avgLowPointCm >= 0 ? '+' : ''}${c.avgLowPointCm.toFixed(1)}`}</td>
                  <td className="py-2 px-2 text-right font-mono">{(c.avgClubSpeedMps / MPH).toFixed(0)}</td>
                  <td className="py-2 pl-2 text-right font-mono">{c.avgTempo.toFixed(1)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="mt-2 text-xs text-ink-3">Carry and spread in {u}, low point in cm ahead (+) or behind (−) the ball line, club speed in mph.</p>
        </div>
      )}
    </Sheet>
  );
}

function Tile({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="rounded-xl bg-white/5 border border-line px-3 py-2 min-w-0">
      <div className="label truncate">{label}</div>
      <div className="bignum text-2xl sm:text-3xl mt-1 truncate">{children}</div>
    </div>
  );
}
