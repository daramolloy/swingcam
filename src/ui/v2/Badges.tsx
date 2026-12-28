// Honest numbers in the UI: a measured / estimated / modelled badge on each metric and the
// per-shot confidence bar. The rules live in core/quality.ts.
import type { Badge, Confidence } from '../../core/quality.ts';

const STYLE: Record<Badge, { short: string; cls: string; title: string }> = {
  measured: { short: 'MEAS', cls: 'text-accent border-accent/60', title: 'measured: read directly from the camera' },
  estimated: { short: 'EST', cls: 'text-amber border-amber/60', title: 'estimated: inferred from what the camera saw' },
  modelled: { short: 'MODEL', cls: 'text-ink-3 border-ink-3/50', title: 'modelled: from the launch and flight model' },
};

export function MetricBadge({ badge }: { badge: Badge }) {
  const s = STYLE[badge];
  return (
    <span
      data-badge={badge}
      title={s.title}
      aria-label={badge}
      className={`inline-flex items-center px-1 rounded border font-mono text-[9px] leading-[14px] font-semibold tracking-wider align-middle ${s.cls}`}
    >
      {s.short}
    </span>
  );
}

export function Metric({ label, value, unit, badge, big, testid }: { label: string; value: string; unit?: string; badge: Badge; big?: boolean; testid?: string }) {
  return (
    <div className="flex flex-col min-w-0 gap-1" data-testid={testid}>
      <span className="label flex items-center gap-1.5 whitespace-nowrap">
        {label} <MetricBadge badge={badge} />
      </span>
      <span className={`bignum whitespace-nowrap ${big ? 'text-5xl sm:text-6xl glow-text' : 'text-xl sm:text-2xl'}`}>
        {value}
        {unit && <span className={`font-sans font-semibold text-ink-3 ${big ? 'text-lg ml-1' : 'text-xs ml-0.5'}`}>{unit}</span>}
      </span>
    </div>
  );
}

const LEVEL = { high: 'bg-accent', medium: 'bg-amber', low: 'bg-danger' } as const;

export function ConfidenceBar({ c, compact }: { c: Confidence; compact?: boolean }) {
  const pct = Math.round(c.score * 100);
  const why = c.reasons.length ? c.reasons.join('; ') : 'all inputs seen';
  return (
    <div className="flex items-center gap-2 min-w-0" title={why}>
      <span className="label whitespace-nowrap">Confidence</span>
      <div
        data-testid="confidence"
        role="meter"
        aria-label={`Shot confidence ${c.level}`}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={pct}
        aria-valuetext={`${pct} percent, ${c.level}: ${why}`}
        className={`relative h-1.5 rounded-full bg-white/10 overflow-hidden ${compact ? 'w-16' : 'flex-1 min-w-12 max-w-40'}`}
      >
        <div className={`absolute inset-y-0 left-0 rounded-full ${LEVEL[c.level]} transition-[width] duration-500`} style={{ width: `${pct}%` }} />
      </div>
      <span className="text-xs font-semibold capitalize text-ink-2 whitespace-nowrap">{c.level}</span>
    </div>
  );
}
