// The build version (vite.config.ts defines __APP_VERSION__ from git and the build time).
export const APP_VERSION: { sha: string; builtAt: string } =
  typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : { sha: 'unknown', builtAt: '' };

/** e.g. "v9a9edb0 · built 27 Dec 22:41" (local time of the device) */
export function versionLabel(v = APP_VERSION): string {
  const t = v.builtAt ? new Date(v.builtAt) : null;
  const when = t && !Number.isNaN(t.getTime())
    ? ` · built ${t.getDate()} ${t.toLocaleString('en-GB', { month: 'short' })} ${String(t.getHours()).padStart(2, '0')}:${String(t.getMinutes()).padStart(2, '0')}`
    : '';
  return `v${v.sha}${when}`;
}
