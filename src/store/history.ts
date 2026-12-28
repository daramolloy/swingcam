// Shot history in IndexedDB (on the device only). Small records: numbers, no images.
import type { ClubId } from './settings.ts';

export type ShotRecord = {
  id?: number;
  at: number;
  club: ClubId;
  carryM: number;
  offlineM: number;
  apexM: number;
  tempo: number;
  clubSpeedMps: number;
  ballSpeedMps: number;
  lowPointCm: number | null;
  pathDeg: number | null;
  faceDeg: number | null;
  strike: string;
  speedSource: string;
  /** v2 (optional: older records lack them) */
  shape?: string;
  swayHeadCm?: number;
  confidence?: number;
};

export const HISTORY_DB = 'swingcam';
const DB = HISTORY_DB;
const STORE = 'shots';

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => {
      const s = r.result.createObjectStore(STORE, { keyPath: 'id', autoIncrement: true });
      s.createIndex('club', 'club');
      s.createIndex('at', 'at');
    };
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

function tx<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return open().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const t = db.transaction(STORE, mode);
        const req = fn(t.objectStore(STORE));
        t.oncomplete = () => {
          db.close();
          resolve(req.result);
        };
        t.onerror = () => {
          db.close();
          reject(t.error);
        };
      }),
  );
}

export const addShot = (r: ShotRecord) => tx('readwrite', (s) => s.add(r)) as Promise<IDBValidKey>;
export const allShots = () => tx<ShotRecord[]>('readonly', (s) => s.getAll() as IDBRequest<ShotRecord[]>);
export const clearShots = () => tx('readwrite', (s) => s.clear());
/** Drop one shot ("Not a swing" on the result). */
export const deleteShot = (id: IDBValidKey) => tx('readwrite', (s) => s.delete(id));

export type ClubStats = { club: ClubId; n: number; avgCarryM: number; avgOfflineM: number; sdOfflineM: number; avgTempo: number };

/** Per-club averages for the session stats. */
export function statsByClub(shots: ShotRecord[]): ClubStats[] {
  const by = new Map<ClubId, ShotRecord[]>();
  for (const s of shots) by.set(s.club, [...(by.get(s.club) ?? []), s]);
  return [...by.entries()].map(([club, xs]) => {
    const n = xs.length;
    const mean = (f: (s: ShotRecord) => number) => xs.reduce((a, s) => a + f(s), 0) / n;
    const mo = mean((s) => s.offlineM);
    return {
      club,
      n,
      avgCarryM: mean((s) => s.carryM),
      avgOfflineM: mo,
      sdOfflineM: Math.sqrt(xs.reduce((a, s) => a + (s.offlineM - mo) ** 2, 0) / n),
      avgTempo: mean((s) => s.tempo),
    };
  });
}

export type SessionClubStats = ClubStats & { bestCarryM: number; avgLowPointCm: number | null; avgClubSpeedMps: number };
export type SessionSummary = { n: number; since: number; clubs: SessionClubStats[]; avgTempo: number | null; longest: ShotRecord | null };

/** Summary of the shots since `since` (the session start): per-club stats, the longest carry. */
export function sessionSummary(all: ShotRecord[], since: number): SessionSummary {
  const shots = all.filter((s) => s.at >= since);
  const clubs = statsByClub(shots).map((c): SessionClubStats => {
    const xs = shots.filter((s) => s.club === c.club);
    const lps = xs.map((s) => s.lowPointCm).filter((v): v is number => v !== null);
    return {
      ...c,
      bestCarryM: Math.max(...xs.map((s) => s.carryM)),
      avgLowPointCm: lps.length ? lps.reduce((a, b) => a + b, 0) / lps.length : null,
      avgClubSpeedMps: xs.reduce((a, s) => a + s.clubSpeedMps, 0) / xs.length,
    };
  });
  const longest = shots.reduce<ShotRecord | null>((b, s) => (!b || s.carryM > b.carryM ? s : b), null);
  return { n: shots.length, since, clubs, avgTempo: shots.length ? shots.reduce((a, s) => a + s.tempo, 0) / shots.length : null, longest };
}
