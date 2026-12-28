// Big post-swing results for the rear camera mode: readable from the hitting position, 2-3 m away.
import type { Shot } from '../engine/shotPipeline.ts';
import { dist, offline } from './format.ts';

export function BigResults({ shot, units, onClose, onNotASwing }: { shot: Shot; units: 'yards' | 'metres'; onClose: () => void; onNotASwing?: () => void }) {
  const f = shot.model.flight;
  return (
    <div data-testid="big-results" className="absolute inset-0 z-50 flex items-center justify-center bg-black/85" onClick={onClose}>
      <div className="text-center space-y-2">
        <div className="text-[18vmin] leading-none font-black tabular-nums">{dist(f.carryM, units)}</div>
        <div className="text-[7vmin] font-semibold text-neutral-200">{offline(f.offlineM, units)} · tempo {shot.tempo.toFixed(1)}:1</div>
        <div className="text-sm text-neutral-400">estimate · tap to close</div>
        {onNotASwing && (
          <button data-testid="not-a-swing-big" className="mt-4 px-6 py-3 rounded-2xl bg-white/15 text-[4vmin] font-semibold" onClick={(e) => { e.stopPropagation(); onNotASwing(); }}>
            Not a swing
          </button>
        )}
      </div>
    </div>
  );
}
