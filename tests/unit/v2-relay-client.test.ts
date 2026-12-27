// The app side of the GSPro bridge: WebSocket to the relay, reconnect, queue-free shot send.
import { describe, expect, it, vi } from 'vitest';
import { RelayClient, loadBridge, saveBridge, type WsLike } from '../../src/bridge/relayClient.ts';
import { openConnectShot } from '../../src/bridge/openConnect.ts';

class FakeWs implements WsLike {
  static all: FakeWs[] = [];
  readyState = 0;
  sent: string[] = [];
  onopen: (() => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onmessage: ((e: { data: string }) => void) | null = null;
  constructor(public url: string) { FakeWs.all.push(this); }
  send(s: string) { this.sent.push(s); }
  close() { this.readyState = 3; this.onclose?.(); }
  open() { this.readyState = 1; this.onopen?.(); }
  recv(o: unknown) { this.onmessage?.({ data: JSON.stringify(o) }); }
}

const launch = { ballSpeedMps: 50, vlaDeg: 15, hlaDeg: 0, spinRpm: 6000, spinAxisDeg: 0 };

describe('RelayClient', () => {
  it('connects, reports relay and GSPro status, sends shots and ready flags', () => {
    vi.useFakeTimers();
    FakeWs.all = [];
    const states: string[] = [];
    const c = new RelayClient('wss://pc:8443/ws', (u) => new FakeWs(u));
    c.onChange = (s) => states.push(`${s.state}/${s.gspro}`);
    c.connect();
    const ws = FakeWs.all[0];
    expect(ws.url).toBe('wss://pc:8443/ws');
    expect(c.send(openConnectShot(launch, 40, 1))).toBe(false); // not open yet: dropped, not queued
    ws.open();
    ws.recv({ type: 'status', relay: true, gspro: { connected: true } });
    expect(c.status).toMatchObject({ state: 'connected', gspro: true });
    expect(c.send(openConnectShot(launch, 40, 1))).toBe(true);
    c.ready(true, true);
    expect(ws.sent.map((s) => JSON.parse(s).type)).toEqual(['shot', 'ready']);
    ws.recv({ type: 'shot-ack', forwarded: true, shotNumber: 4 });
    expect(c.status.lastShot).toBe(4);
    ws.recv({ type: 'gspro-status', connected: false });
    expect(c.status.gspro).toBe(false);
    expect(states.at(-1)).toBe('connected/false');
    vi.useRealTimers();
  });

  it('reconnects with backoff after the relay goes away, and stops when closed', () => {
    vi.useFakeTimers();
    FakeWs.all = [];
    const c = new RelayClient('ws://x/ws', (u) => new FakeWs(u));
    c.connect();
    FakeWs.all[0].open();
    FakeWs.all[0].close();
    expect(c.status.state).toBe('connecting');
    vi.advanceTimersByTime(1100);
    expect(FakeWs.all.length).toBe(2);
    c.close();
    vi.advanceTimersByTime(60_000);
    expect(FakeWs.all.length).toBe(2);
    expect(c.status.state).toBe('off');
    vi.useRealTimers();
  });
});

describe('bridge settings', () => {
  it('round-trips through storage with defaults', () => {
    const store = new Map<string, string>();
    const ls = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) };
    expect(loadBridge(ls)).toEqual({ enabled: false, url: '' });
    saveBridge({ enabled: true, url: 'wss://192.168.1.20:8443/ws' }, ls);
    expect(loadBridge(ls)).toEqual({ enabled: true, url: 'wss://192.168.1.20:8443/ws' });
  });
});
