// Where the device goes, seen from above: you, the mat and the ball, the device facing your chest
// 2-2.5 m away at hip height, the ball flying across the picture, and a crossed-out device down
// the target line (the placement that misses swings).
import { PLACEMENT_SENTENCE } from '../../core/placement.ts';

export function PlacementDiagram({ className = '', compact = false }: { className?: string; compact?: boolean }) {
  return (
    <figure data-testid="placement-diagram" className={className}>
      <svg viewBox="0 0 260 170" className="w-full h-auto" role="img" aria-label="Top view: the device faces your chest 2 to 2.5 metres away at hip height; the ball flies across the picture. Not down the target line.">
        <defs>
          <marker id="pd-arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
            <path d="M0 0L10 5L0 10z" fill="var(--accent)" />
          </marker>
        </defs>
        {/* target line and ball flight, left to right across the picture */}
        <line x1="30" y1="62" x2="250" y2="62" stroke="var(--ink-3)" strokeDasharray="2 4" />
        <path d="M136 62 L238 62" stroke="var(--accent)" strokeWidth="2.5" markerEnd="url(#pd-arrow)" />
        <text x="196" y="54" textAnchor="middle" fontSize="10" fill="var(--accent)">ball flight</text>
        {/* mat and ball */}
        <rect x="98" y="50" width="76" height="34" rx="2" fill="#16a34a" fillOpacity="0.55" stroke="#22c55e" />
        <circle cx="136" cy="62" r="3.5" fill="#fff" />
        {/* you, from above: shoulders and head, chest towards the device */}
        <ellipse cx="136" cy="30" rx="20" ry="7" fill="var(--ink-2)" />
        <circle cx="136" cy="30" r="6.5" fill="var(--ink)" />
        <text x="168" y="27" fontSize="10" fill="var(--ink-2)">you</text>
        {/* the device, facing your chest */}
        <rect x="124" y="140" width="24" height="9" rx="2" fill="var(--ink)" />
        <path d="M136 138 L136 92" stroke="var(--accent)" strokeWidth="1.5" strokeDasharray="4 3" markerEnd="url(#pd-arrow)" />
        <text x="146" y="118" fontSize="10" fill="var(--ink-2)">2–2.5 m, hip height</text>
        <text x="136" y="163" textAnchor="middle" fontSize="10" fontWeight="600" fill="var(--accent)">device: screen faces your chest</text>
        {/* not here: down the target line */}
        <g transform="translate(14 56)">
          <rect x="0" y="0" width="9" height="20" rx="2" fill="var(--ink-3)" />
          <path d="M-5 -4 L14 24 M14 -4 L-5 24" stroke="var(--danger, #ef4444)" strokeWidth="2.5" strokeLinecap="round" />
        </g>
        <text x="12" y="96" fontSize="10" fill="var(--danger, #ef4444)">not down</text>
        <text x="12" y="107" fontSize="10" fill="var(--danger, #ef4444)">the line</text>
      </svg>
      {!compact && <figcaption className="mt-1 text-sm font-medium text-ink">{PLACEMENT_SENTENCE}</figcaption>}
    </figure>
  );
}
