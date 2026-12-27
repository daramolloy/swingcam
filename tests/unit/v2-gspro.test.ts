// GSPro Open Connect v1: the shot JSON swingcam sends to the relay (relay/swingcam_relay.py),
// which forwards it to GSPro on 127.0.0.1:921. Field names and units from the Open Connect v1 API:
// ball and club speed in mph, angles in degrees, spin in rpm, SpinAxis + = curves right
// (fade/slice for a right-hander), HLA + = starts right of target.
import { describe, expect, it } from 'vitest';
import { estimateLaunch } from '../../src/core/launch.ts';
import { clubById } from '../../src/core/clubs.ts';
import { MPH } from '../../src/core/rk4.ts';
import { openConnectHeartbeat, openConnectShot, relayMessage, relayUrl } from '../../src/bridge/openConnect.ts';

const launch = { ballSpeedMps: 132.5 * MPH, vlaDeg: 16.3, hlaDeg: -1.25, spinRpm: 7097, spinAxisDeg: 3.5 };

describe('openConnectShot', () => {
  const m = openConnectShot(launch, 90 * MPH, 7);

  it('has exactly the Open Connect v1 top-level fields', () => {
    expect(Object.keys(m).sort()).toEqual(['APIversion', 'BallData', 'ClubData', 'DeviceID', 'ShotDataOptions', 'ShotNumber', 'Units'].sort());
    expect(m.APIversion).toBe('1');
    expect(m.DeviceID).toBe('swingcam');
    expect(m.Units).toBe('Yards');
    expect(m.ShotNumber).toBe(7);
  });

  it('maps ball speed (mph), VLA, HLA, total spin, spin axis', () => {
    const b = m.BallData;
    expect(b.Speed).toBeCloseTo(132.5, 1);
    expect(b.VLA).toBeCloseTo(16.3, 2);
    expect(b.HLA).toBeCloseTo(-1.25, 2);
    expect(b.TotalSpin).toBeCloseTo(7097, 0);
    expect(b.SpinAxis).toBeCloseTo(3.5, 2);
    // back and side spin are the total split by the axis tilt
    expect(b.BackSpin).toBeCloseTo(7097 * Math.cos((3.5 * Math.PI) / 180), 0);
    expect(b.SideSpin).toBeCloseTo(7097 * Math.sin((3.5 * Math.PI) / 180), 0);
    expect(Object.keys(b).sort()).toEqual(['BackSpin', 'HLA', 'SideSpin', 'SpinAxis', 'Speed', 'TotalSpin', 'VLA'].sort());
  });

  it('maps club speed in mph', () => {
    expect(m.ClubData.Speed).toBeCloseTo(90, 1);
    expect(Object.keys(m.ClubData)).toEqual(['Speed']);
  });

  it('flags a ball-and-club shot from a ready monitor, not a heartbeat', () => {
    expect(m.ShotDataOptions).toEqual({
      ContainsBallData: true,
      ContainsClubData: true,
      LaunchMonitorIsReady: true,
      LaunchMonitorBallDetected: true,
      IsHeartBeat: false,
    });
  });

  it('rounds to sensible precision and survives JSON', () => {
    const j = JSON.parse(JSON.stringify(m));
    expect(j.BallData.Speed).toBe(132.5);
    expect(Number.isInteger(j.BallData.TotalSpin)).toBe(true);
  });

  it('a right-hander fade from the launch estimator gives a positive spin axis, a left-hander mirrors it', () => {
    const c = clubById('7i');
    const fade = { found: true, lowPointCm: 3, pathDeg: -2, faceDeg: 1 };
    const rh = openConnectShot(estimateLaunch(c, 40, fade, 'right').launch, 40, 1);
    const lh = openConnectShot(estimateLaunch(c, 40, fade, 'left').launch, 40, 1);
    expect(rh.BallData.SpinAxis).toBeGreaterThan(0);
    expect(lh.BallData.SpinAxis).toBeCloseTo(-rh.BallData.SpinAxis, 6);
    expect(rh.ClubData.Speed).toBeCloseTo(40 / MPH, 1);
  });

  it('rejects non-finite numbers instead of sending NaN to GSPro', () => {
    expect(() => openConnectShot({ ...launch, spinRpm: NaN }, 40, 1)).toThrow();
  });
});

describe('openConnectHeartbeat', () => {
  it('is a heartbeat with no ball or club data and the ready flags', () => {
    const h = openConnectHeartbeat(3, true, false);
    expect(h.APIversion).toBe('1');
    expect(h.ShotNumber).toBe(3);
    expect(h.ShotDataOptions).toEqual({
      ContainsBallData: false,
      ContainsClubData: false,
      LaunchMonitorIsReady: true,
      LaunchMonitorBallDetected: false,
      IsHeartBeat: true,
    });
    expect('BallData' in h).toBe(false);
  });
});

describe('relay protocol', () => {
  it('wraps a shot for the relay WebSocket', () => {
    const msg = JSON.parse(relayMessage.shot(openConnectShot(launch, 40, 2)));
    expect(msg.type).toBe('shot');
    expect(msg.openConnect.BallData.Speed).toBeCloseTo(132.5, 1);
    expect(JSON.parse(relayMessage.ready(true, true))).toEqual({ type: 'ready', ready: true, ballDetected: true });
  });

  it('builds the relay WebSocket URL from the page origin', () => {
    expect(relayUrl('https://192.168.1.20:8443/')).toBe('wss://192.168.1.20:8443/ws');
    expect(relayUrl('http://127.0.0.1:5250/app/')).toBe('ws://127.0.0.1:5250/ws');
    expect(relayUrl('https://pc.local:8443/', 'wss://other:9/ws')).toBe('wss://other:9/ws');
  });
});
