// "Delete all my data" (Settings): everything swingcam keeps in this browser. Settings, setup
// state and drills (localStorage), shot history (IndexedDB) and the offline copy of the app
// (Cache Storage). Nothing is kept anywhere else: swingcam has no server.
import { HISTORY_DB } from './history.ts';

export async function deleteAllData(): Promise<{ databases: string[]; caches: string[] }> {
  try {
    localStorage.clear();
    sessionStorage.clear();
  } catch {
    /* private mode */
  }
  const names = new Set<string>([HISTORY_DB]);
  try {
    for (const d of (await indexedDB.databases?.()) ?? []) if (d.name) names.add(d.name);
  } catch {
    /* databases() is missing in older WebKit: the known name only */
  }
  await Promise.all(
    [...names].map(
      (n) =>
        new Promise<void>((done) => {
          const r = indexedDB.deleteDatabase(n);
          // blocked: an open connection; the delete completes when the page reloads
          r.onsuccess = r.onerror = r.onblocked = () => done();
        }),
    ),
  );
  const keys = typeof caches !== 'undefined' ? await caches.keys() : [];
  await Promise.all(keys.map((k) => caches.delete(k)));
  return { databases: [...names], caches: keys };
}
