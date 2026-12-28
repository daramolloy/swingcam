// The launch-monitor read-out after each shot: carry in big glowing numbers, then speeds,
// offline, low point and tempo, each badged, and the shot confidence bar. Rendered once per shot.
import { MPH, YD } from '../../core/rk4.ts';
import { badgeFor, type Confidence } from '../../core/quality.ts';
import type { Shot } from '../../engine/shotPipeline.ts';
import { ConfidenceBar, Metric } from './Badges.tsx';

export function ShotHud({ shot, units, confidence, onOpen, onNotASwing }: { shot: Shot; units: 'yards' | 'metres'; confidence: Confidence; onOpen: () => void; onNotASwing?: () => void }) {
  const f = shot.model.flight, l = shot.model.launch, d = shot.divot;
  const ctx = { divotFound: !!d?.found, speedSource: shot.model.speedSource };
  const u = units === 'yards' ? 'yd' : 'm';
  const k = units === 'yards' ? 1 / YD : 1;
  const off = f.offlineM * k;
  const offTxt = Math.abs(off) < 0.5 ? '0' : `${Math.abs(off).toFixed(0)}${off > 0 ? 'R' : 'L'}`;
  return (
    <div
      key={shot.n}
      data-testid="metrics"
      className="pop glass absolute z-20 rounded-2xl px-4 py-3 left-2 right-2 bottom-2
        landscape:right-auto landscape:left-3 landscape:bottom-3 landscape:max-w-[min(50vw,46rem)]
        md:right-auto md:left-3 md:bottom-3 md:max-w-[min(50vw,46rem)] portrait:md:right-3 portrait:md:max-w-none"
    >
      <div className="flex items-end gap-x-5 gap-y-3 flex-wrap">
        <Metric big label="Carry" value={(f.carryM * k).toFixed(0)} unit={u} badge={badgeFor('carry', ctx)} />
        <div className="grid grid-cols-3 gap-x-5 gap-y-2 flex-1 min-w-[15rem]">
          <Metric label="Ball" value={(l.launch.ballSpeedMps / MPH).toFixed(0)} unit="mph" badge={badgeFor('ballSpeed', ctx)} />
          <Metric label="Club" value={(l.clubSpeedMps / MPH).toFixed(0)} unit="mph" badge={badgeFor('clubSpeed', ctx)} />
          <Metric label="Offline" value={offTxt} unit={u} badge={badgeFor('offline', ctx)} />
          <Metric label="Low point" value={d?.found ? signedCm(d.lowPointCm!) : '—'} unit={d?.found ? 'cm' : undefined} badge={badgeFor('lowPoint', ctx)} />
          <Metric label="Tempo" value={`${shot.tempo.toFixed(1)}:1`} badge={badgeFor('tempo', ctx)} />
          <Metric label="Sway" value={Math.abs(shot.swayHeadCm).toFixed(0)} unit="cm" badge={badgeFor('sway', ctx)} />
        </div>
      </div>
      {/* phone: the confidence bar on its own line, the two buttons under it */}
      <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-2">
        <div className="basis-full sm:basis-0 sm:flex-1 min-w-0"><ConfidenceBar c={confidence} /></div>
        {onNotASwing && <button data-testid="not-a-swing" className="btn" onClick={onNotASwing} title="Drop this shot from history and wait for the next address">Not a swing</button>}
        <button className="btn" onClick={onOpen}>Shot details</button>
      </div>
    </div>
  );
}

const signedCm = (v: number) => `${v >= 0 ? '+' : ''}${v.toFixed(1)}`;
