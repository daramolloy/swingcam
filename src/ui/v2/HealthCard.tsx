// The one place for health: a chip in the top bar (Ready / Check / Problem) that opens a card
// with a row per part (camera, pose, mat, light, swing detector, version), each with a short
// reason and at most one action. The engine's probe line (raw camera and pose numbers) lives in
// the card's details, so the main view shows no plumbing.
import type { RefObject } from 'react';
import { CHIP, type HealthAction, type HealthRow } from '../../core/health.ts';
import { PlacementDiagram } from './PlacementDiagram.tsx';

const DOT: Record<HealthRow['status'], string> = {
  ok: 'bg-accent',
  warn: 'bg-amber',
  bad: 'bg-danger',
  idle: 'bg-white/25',
};

export function HealthChip({ level, open, onClick }: { level: 'ok' | 'warn' | 'bad'; open: boolean; onClick: () => void }) {
  const c = CHIP[level];
  return (
    <button
      data-testid="health-chip"
      data-level={level}
      aria-expanded={open}
      aria-controls="health"
      aria-label={`Health: ${c.word}`}
      className="chip shrink-0 font-semibold"
      onClick={onClick}
    >
      <span aria-hidden="true" className={`w-2.5 h-2.5 rounded-full ${level === 'ok' ? 'bg-accent' : level === 'warn' ? 'bg-amber' : 'bg-danger'}`} style={{ boxShadow: `0 0 8px ${c.color}` }} />
      {c.word}
    </button>
  );
}

export function HealthCard({ open, level, rows, probeRef, probeInit, onProbeTap, onAction, onClose }: {
  open: boolean;
  level: 'ok' | 'warn' | 'bad';
  rows: HealthRow[];
  /** the engine writes its probe line here (mounted always, shown in the details) */
  probeRef: RefObject<HTMLDivElement | null>;
  probeInit: string;
  onProbeTap: () => void;
  onAction: (kind: HealthAction, row: HealthRow) => void;
  onClose: () => void;
}) {
  return (
    <section
      id="health"
      data-testid="health"
      aria-label="Health"
      hidden={!open}
      className="enter panel absolute z-30 left-2 sm:left-3 top-[calc(max(0.5rem,env(safe-area-inset-top))+3rem)] w-[min(26rem,calc(100%-1rem))] max-h-[calc(100%-4rem)] overflow-y-auto scroll-thin p-4"
    >
      <div className="flex items-center gap-2">
        <h2 className="font-semibold text-lg">Health</h2>
        <span className="text-sm text-ink-2">{CHIP[level].word}</span>
        <div className="flex-1" />
        <button className="btn btn-icon" aria-label="Close" onClick={onClose}>✕</button>
      </div>
      <ul className="mt-2 divide-y divide-line">
        {rows.map((r) => (
          <li key={r.id} data-testid={`health-${r.id}`} data-status={r.status} className="py-2.5 flex items-center gap-3">
            <span aria-hidden="true" className={`w-2.5 h-2.5 rounded-full shrink-0 ${DOT[r.status]}`} />
            <div className="min-w-0 flex-1">
              <div className="flex items-baseline gap-2 min-w-0">
                <span className="text-sm font-semibold shrink-0">{r.label}</span>
                <span data-testid={`health-${r.id}-value`} className="font-mono text-xs text-ink-2 truncate">{r.value}</span>
              </div>
              {r.reason && <div data-testid={`health-${r.id}-reason`} className="text-xs text-ink-2 mt-0.5">{r.reason}</div>}
            </div>
            {r.action && (
              <button data-testid={r.action.kind === 'refit' ? 'reset-mat' : `health-${r.id}-action`} className="btn shrink-0 text-sm" onClick={() => onAction(r.action!.kind, r)}>
                {r.action.label}
              </button>
            )}
            {!r.action && r.stage && (
              <button data-testid={`health-${r.id}-stage`} className="btn btn-icon shrink-0 text-ink-3" aria-label={`${r.label} in the Pipeline`} title="Open in the Pipeline" onClick={() => onAction('pipeline', r)}>›</button>
            )}
          </li>
        ))}
      </ul>
      {rows.some((r) => r.id === 'placement' && r.status === 'bad') && <PlacementDiagram className="mt-2 rounded-xl bg-danger/10 p-2" />}
      {/* the engine's own line (raw numbers for a bug report); tap: resume a paused video */}
      <div
        ref={probeRef}
        data-testid="probe"
        className="mt-2 px-2 py-1 rounded-lg bg-white/5 font-mono text-[11px] leading-snug text-ink-2 break-words whitespace-pre-line cursor-pointer"
        onClick={onProbeTap}
      >
        {probeInit}
      </div>
    </section>
  );
}
