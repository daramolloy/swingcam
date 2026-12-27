// GSPro bridge setup page: how to run relay/swingcam_relay.py on the Windows PC, and the live
// connection status (app -> relay -> GSPro). Re-renders only on status changes, never per frame.
import type { BridgeSettings, RelayStatus } from '../bridge/relayClient.ts';

export function GsproView({ bridge, status, viaRelay, onChange, onClose }: {
  bridge: BridgeSettings;
  status: RelayStatus;
  viaRelay: boolean;
  onChange: (b: BridgeSettings) => void;
  onClose: () => void;
}) {
  const dot = (ok: boolean, warn = false) => <span className={`inline-block w-2 h-2 rounded-full mr-1 ${ok ? 'bg-emerald-400' : warn ? 'bg-amber-400' : 'bg-neutral-500'}`} />;
  const on = bridge.enabled || viaRelay;
  return (
    <div data-testid="gspro" className="p-4 bg-neutral-900/95 rounded-2xl space-y-3 text-sm">
      <div className="flex items-center">
        <span className="font-semibold">GSPro bridge</span>
        <div className="flex-1" />
        <button className="px-2 py-0.5 rounded bg-white/10" onClick={onClose}>✕</button>
      </div>
      <p className="text-neutral-300 text-xs">
        Sends every shot (ball speed, launch angles, spin, spin axis, club speed) to GSPro on your PC through Open Connect v1. OpenTeeGolf
        and Muni speak the same API. All numbers are estimates from the camera and the mat, not a radar.
      </p>
      <div data-testid="gspro-status" className="grid grid-cols-2 gap-1 text-xs">
        <span>{dot(status.state === 'connected', status.state === 'connecting')}Relay: {status.state === 'connected' ? 'connected' : status.state === 'connecting' ? 'connecting…' : 'off'}</span>
        <span>{dot(status.gspro)}GSPro: {status.gspro ? 'connected' : 'not connected'}</span>
        {status.lastShot > 0 && <span className="col-span-2">Last shot sent: #{status.lastShot}</span>}
        {status.error && <span className="col-span-2 text-amber-300">{status.error}</span>}
      </div>
      {!viaRelay && (
        <div className="space-y-2">
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={bridge.enabled} onChange={(e) => onChange({ ...bridge, enabled: e.target.checked })} />
            Connect to a relay
          </label>
          <input
            aria-label="relay address"
            placeholder="wss://192.168.1.20:8443/ws"
            value={bridge.url}
            onChange={(e) => onChange({ ...bridge, url: e.target.value.trim() })}
            className="w-full px-2 py-1 rounded bg-white/10 font-mono text-xs"
          />
          <p className="text-[11px] text-neutral-400">
            Easiest: open the app from the relay's own address instead (step 4); it connects by itself. A relay address here only works
            after this device has accepted the relay's certificate once.
          </p>
        </div>
      )}
      {viaRelay && <p className="text-xs text-emerald-300">{dot(true)}This page is served by the relay, so it connects by itself.</p>}
      <ol className="list-decimal pl-5 space-y-1 text-xs text-neutral-300">
        <li>On the Windows PC: install Python 3 from python.org (tick “Add to PATH”). Nothing else is needed.</li>
        <li>
          Download the swingcam folder (or the release zip) and build it once (<code>npm install</code>, <code>npm run build</code>), or use a
          release that already has <code>dist</code>.
        </li>
        <li>
          In GSPro: Settings → Game → Open Connect (GSPro Connect) on, then start a round. In a terminal: <code>python relay\swingcam_relay.py --app dist</code>.
          Allow it through the Windows firewall on private networks.
        </li>
        <li>The relay prints an address such as <code>https://192.168.1.20:8443/</code>. Open it on the phone or iPad (same Wi-Fi), accept the certificate warning once, and add it to the Home Screen.</li>
        <li>Swing: each shot appears in GSPro. Both dots above turn green when everything is connected.{on ? '' : ' (The bridge is off.)'}</li>
      </ol>
      {status.lastReply && <p className="font-mono text-[10px] text-neutral-500 break-all">GSPro: {status.lastReply}</p>}
    </div>
  );
}
