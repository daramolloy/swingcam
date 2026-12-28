// Club table. Loft and length are typical stock specs; smash, launch, spin, attack angle and speed are the
// TrackMan PGA Tour averages, used as the neutral-strike reference that the estimator scales.
import type { ClubId } from '../store/settings.ts';

export type Club = {
  id: ClubId;
  name: string;
  loftDeg: number;
  lengthM: number;
  smash: number;
  launchDeg: number;
  spinRpm: number;
  tourClubMph: number;
  tourCarryYd: number;
  /** TrackMan PGA Tour average attack angle (deg, - = descending) of the reference strike. */
  attackDeg: number;
  wood: boolean;
};

export const CLUBS: Club[] = [
  { id: 'PW', attackDeg: -5.0, name: 'PW', loftDeg: 46, lengthM: 0.895, smash: 1.23, launchDeg: 24.2, spinRpm: 9304, tourClubMph: 83, tourCarryYd: 136, wood: false },
  { id: '9i', attackDeg: -4.7, name: '9 iron', loftDeg: 42, lengthM: 0.908, smash: 1.28, launchDeg: 20.4, spinRpm: 8647, tourClubMph: 85, tourCarryYd: 148, wood: false },
  { id: '8i', attackDeg: -4.5, name: '8 iron', loftDeg: 38, lengthM: 0.921, smash: 1.32, launchDeg: 18.1, spinRpm: 7998, tourClubMph: 87, tourCarryYd: 160, wood: false },
  { id: '7i', attackDeg: -4.3, name: '7 iron', loftDeg: 34, lengthM: 0.934, smash: 1.33, launchDeg: 16.3, spinRpm: 7097, tourClubMph: 90, tourCarryYd: 172, wood: false },
  { id: '6i', attackDeg: -4.1, name: '6 iron', loftDeg: 30, lengthM: 0.946, smash: 1.38, launchDeg: 14.1, spinRpm: 6231, tourClubMph: 92, tourCarryYd: 183, wood: false },
  { id: '5i', attackDeg: -3.7, name: '5 iron', loftDeg: 27, lengthM: 0.959, smash: 1.4, launchDeg: 12.1, spinRpm: 5361, tourClubMph: 94, tourCarryYd: 194, wood: false },
  { id: 'HY', attackDeg: -3.5, name: 'Hybrid', loftDeg: 19, lengthM: 1.016, smash: 1.46, launchDeg: 10.2, spinRpm: 4437, tourClubMph: 100, tourCarryYd: 225, wood: true },
  { id: '3W', attackDeg: -2.9, name: '3 wood', loftDeg: 15, lengthM: 1.092, smash: 1.48, launchDeg: 9.2, spinRpm: 3655, tourClubMph: 107, tourCarryYd: 243, wood: true },
  { id: 'DR', attackDeg: -1.3, name: 'Driver', loftDeg: 10.5, lengthM: 1.156, smash: 1.48, launchDeg: 10.9, spinRpm: 2686, tourClubMph: 113, tourCarryYd: 275, wood: true },
];

export const clubById = (id: ClubId) => CLUBS.find((c) => c.id === id) ?? CLUBS[3];
