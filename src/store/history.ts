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
};

const DB = 'swingcam';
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
