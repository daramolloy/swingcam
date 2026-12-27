// Drills: pick one of the five standard drills and start it; the drill history (score, best
// streak) is below. The running drill shows in the DrillHud.
import { useState } from 'react';
import { DRILLS, drillById, judge, maxScore, newRun, type DrillId, type DrillRun } from '../../core/drills.ts';
import { drillBests, loadDrillRuns } from '../../store/drills.ts';
import { Sheet } from './Sheet.tsx';

export function DrillsView({ onStart, onClose, refresh }: { onStart: (id: DrillId) => void; onClose: () => void; refresh: number }) {
  const [sel, setSel] = useState<DrillId>('lowpoint');
  const runs = loadDrillRuns();
  void refresh;
  const d = drillById(sel);
  return (
    <Sheet testid="drills" title="Drills" onClose={onClose}>
      <div className="grid gap-2" role="group" aria-label="Choose a drill">
        {DRILLS.map((x) => {
          const b = drillBests(runs, x.id);
          return (
            <button
              key={x.id}
              aria-pressed={sel === x.id}
              onClick={() => setSel(x.id)}
              className={`text-left rounded-xl border px-3 py-2.5 transition-colors ${sel === x.id ? 'border-accent bg-accent-soft/40' : 'border-line bg-white/5 hover:bg-white/10'}`}
            >
              <div className="flex items-baseline gap-2">
                <span className="font-semibold">{x.name}</span>
                <span className="flex-1" />
                {b.runs > 0 && <span className="text-xs text-ink-2 font-mono whitespace-nowrap">best {b.bestScore}/{maxScore(x.id)}</span>}
              </div>
              <div className="text-xs text-ink-2 mt-0.5">{x.blurb}</div>
            </button>
          );
        })}
      </div>
      <button className="btn btn-primary w-full mt-3 h-11" onClick={() => onStart(sel)}>
        Start drill: {d.name}
      </button>
      <h3 className="label mt-5 mb-1">History</h3>
      <ul data-testid="drill-history" className="text-sm divide-y divide-line">
        {runs.length === 0 && <li className="py-2 text-ink-2">No drills yet.</li>}
        {runs.slice(-12).reverse().map((r, i) => (
          <li key={`${r.at}-${i}`} className="py-2 flex items-center gap-2">
            <span className="font-semibold truncate">{drillById(r.id).name}</span>
            <span className="flex-1" />
            <span className="font-mono">{r.score}/{maxScore(r.id)}</span>
            <span className="text-ink-2 text-xs whitespace-nowrap">streak {r.bestStreak}</span>
            <span className="text-ink-3 text-xs whitespace-nowrap">{new Date(r.at).toLocaleDateString()}</span>
          </li>
        ))}
      </ul>
    </Sheet>
  );
}

export function DrillHud({ run, onEnd }: { run: DrillRun; onEnd: () => void }) {
  const d = drillById(run.id);
  const next = judge(run, { lowPointCm: null, tempo: 0, shape: null, swayHeadCm: null, carryM: 0 });
  return (
    <div
      data-testid="drill-hud"
      data-shots={run.results.length}
      role="status"
      className="enter glass absolute z-20 rounded-2xl px-3 py-2 left-2 right-2 top-[6.5rem]
        landscape:right-auto landscape:w-[min(22rem,48vw)] md:right-auto md:w-[22rem] md:left-3"
    >
      <div className="flex items-center gap-2">
        <span className="font-semibold truncate">{d.name}</span>
        <span className="flex-1" />
        <span className="bignum text-xl glow-text">{run.score}<span className="text-ink-3 text-sm">/{maxScore(run.id)}</span></span>
        <button className="btn btn-icon h-8 min-h-8 text-xs" aria-label="End drill" onClick={onEnd}>{run.done ? 'Done' : 'End'}</button>
      </div>
      <div className="mt-1 flex items-center gap-2 text-xs text-ink-2">
        <span className="whitespace-nowrap">{run.done ? 'Complete' : <>Target <strong className="text-ink">{next.target}</strong></>}</span>
        <span className="flex-1" />
        <span className="whitespace-nowrap">streak {run.streak} · best {run.bestStreak}</span>
      </div>
      <ol className="mt-1.5 flex gap-1" aria-label={`${run.results.length} of ${d.shots} shots`}>
        {Array.from({ length: d.shots }, (_, i) => (
          <li key={i} className={`h-1.5 flex-1 rounded-full ${i >= run.results.length ? 'bg-white/10' : run.results[i] ? 'bg-accent' : 'bg-danger/80'}`} />
        ))}
      </ol>
    </div>
  );
}

export { newRun };
