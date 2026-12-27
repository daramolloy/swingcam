// Range lab (?range=1): the 3D range on its own with modelled shots, no camera. For screenshots,
// the e2e range test and the phone performance check. ?range=1&club=DR&path=3&face=0&view=top
import { useMemo } from 'react';
import { clubById } from '../core/clubs.ts';
import { MPH } from '../core/rk4.ts';
import { modelShot } from '../core/shot.ts';
import type { ClubId } from '../store/settings.ts';
import { Range3D, type RangeView } from './Range3D.tsx';
import { dist } from './format.ts';

export function RangeLab() {
  const q = new URLSearchParams(location.search);
  const club = clubById((q.get('club') ?? 'DR') as ClubId);
  const path = Number(q.get('path') ?? 2), face = Number(q.get('face') ?? 0);
  const view = (q.get('view') ?? 'fly') as RangeView;
  const { shot, previous } = useMemo(() => {
    const pure = (p: number, f: number, lp = 3) => ({ found: true, lowPointCm: lp, pathDeg: p, faceDeg: f });
    const shot = modelShot(club, club.tourClubMph * MPH, 'clubhead', 1, pure(path, face), 'right');
    // a spread of earlier shots for the dispersion view
    const previous = [-4, -2, 0, 1, 3, 5].map((d, i) => modelShot(club, club.tourClubMph * MPH * (0.94 + 0.02 * i), 'clubhead', 1, pure(d * 0.6, d * 0.2, 1 + i), 'right').flight);
    return { shot, previous };
  }, [club, path, face]);
  return (
    <div className="min-h-screen bg-slate-950 text-white p-3 space-y-2">
      <div data-testid="range-lab" className="text-sm text-neutral-300">
        {club.name}: carry {dist(shot.flight.carryM, 'yards')}, total {dist(shot.roll.totalM, 'yards')}, apex {dist(shot.flight.apexM, 'yards')}
      </div>
      <Range3D flight={shot.flight} previous={previous} units="yards" roll={shot.roll} initialView={view} />
    </div>
  );
}
