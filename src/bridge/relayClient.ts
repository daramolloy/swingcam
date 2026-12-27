// App side of the GSPro bridge: a WebSocket to relay/swingcam_relay.py. Used once per shot and
// on address, never from the frame loop. Shots are sent only while connected (a shot sent minutes
// later would land on the wrong hole in GSPro), so nothing is queued.
import { relayMessage, type OpenConnectMessage } from './openConnect.ts';

export type WsLike = {
  readyState: number;
  send(s: string): void;
  close(): void;
  onopen: (() => void) | null;
  onclose: (() => void) | null;
  onerror: (() => void) | null;
  onmessage: ((e: { data: string }) => void) | null;
};

export type RelayStatus = { state: 'off' | 'connecting' | 'connected'; gspro: boolean; lastShot: number; error: string; lastReply: string };

export class RelayClient {
  status: RelayStatus = { state: 'off', gspro: false, lastShot: 0, error: '', lastReply: '' };
  onChange: (s: RelayStatus) => void = () => {};
  private ws: WsLike | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private backoff = 1000;
  private wanted = false;

  constructor(
    readonly url: string,
    private make: (url: string) => WsLike = (u) => new WebSocket(u) as unknown as WsLike,
  ) {}

  connect() {
    this.wanted = true;
    this.open();
  }

  close() {
    this.wanted = false;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    const ws = this.ws;
    this.ws = null;
    ws?.close();
    this.set({ state: 'off', gspro: false });
  }

  /** Send a shot; false if the relay is not connected (the shot is dropped). */
  send(m: OpenConnectMessage): boolean {
    return this.raw(relayMessage.shot(m));
  }

  ready(ready: boolean, ballDetected: boolean) {
    this.raw(relayMessage.ready(ready, ballDetected));
  }

  private raw(s: string) {
    if (!this.ws || this.ws.readyState !== 1) return false;
    this.ws.send(s);
    return true;
  }

  private set(p: Partial<RelayStatus>) {
    this.status = { ...this.status, ...p };
    this.onChange(this.status);
  }

  private open() {
    if (!this.wanted) return;
    this.set({ state: 'connecting' });
    let ws: WsLike;
    try {
      ws = this.make(this.url);
    } catch (e) {
      this.set({ error: String(e) });
      return this.retry();
    }
    this.ws = ws;
    ws.onopen = () => {
      this.backoff = 1000;
      this.set({ state: 'connected', error: '' });
    };
    ws.onmessage = (e) => {
      let m: { type?: string; [k: string]: unknown };
      try {
        m = JSON.parse(e.data);
      } catch {
        return;
      }
      if (m.type === 'status') this.set({ gspro: !!(m.gspro as { connected?: boolean })?.connected });
      else if (m.type === 'gspro-status') this.set({ gspro: !!m.connected });
      else if (m.type === 'shot-ack') this.set({ lastShot: Number(m.shotNumber) || 0, error: m.forwarded ? '' : 'GSPro is not connected: the shot was not sent' });
      else if (m.type === 'gspro') this.set({ lastReply: JSON.stringify(m.reply) });
      else if (m.type === 'error') this.set({ error: String(m.error) });
    };
    ws.onerror = () => this.set({ error: 'cannot reach the relay' });
    ws.onclose = () => {
      if (this.ws !== ws) return;
      this.ws = null;
      this.set({ state: this.wanted ? 'connecting' : 'off', gspro: false });
      this.retry();
    };
  }

  private retry() {
    if (!this.wanted || this.timer) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      this.open();
    }, this.backoff);
    this.backoff = Math.min(10_000, this.backoff * 2);
  }
}

// Bridge settings: own localStorage key, separate from the app settings.
type Storage = { getItem(k: string): string | null; setItem(k: string, v: string): void };
export type BridgeSettings = { enabled: boolean; url: string };
const KEY = 'swingcam.bridge.v1';

export function loadBridge(ls: Storage = localStorage): BridgeSettings {
  try {
    const v = JSON.parse(ls.getItem(KEY) ?? '{}');
    return { enabled: !!v.enabled, url: typeof v.url === 'string' ? v.url : '' };
  } catch {
    return { enabled: false, url: '' };
  }
}

export function saveBridge(b: BridgeSettings, ls: Storage = localStorage) {
  ls.setItem(KEY, JSON.stringify(b));
}

/** True when this page is served by the relay (it answers ./swingcam-relay.json). */
export async function servedByRelay(): Promise<boolean> {
  try {
    const r = await fetch('./swingcam-relay.json', { cache: 'no-store' });
    if (!r.ok) return false;
    return (await r.json()).relay === true;
  } catch {
    return false;
  }
}
