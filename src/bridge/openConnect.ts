// GSPro Open Connect v1 messages, built in the app and sent over a WebSocket to the relay
// (relay/swingcam_relay.py), which forwards them unchanged as JSON over TCP to GSPro on 127.0.0.1:921.
// Also accepted by OpenTeeGolf and Muni (they speak the same API).
// Units: ball and club speed in mph; VLA, HLA, SpinAxis in degrees; spin in rpm.
// Signs: HLA + = starts right of the target, SpinAxis + = curves right (both world frame, as in
// src/core/launch.ts). "Units" refers to distances only (swingcam sends none).
import { MPH, type Launch } from '../core/rk4.ts';

export type ShotDataOptions = {
  ContainsBallData: boolean;
  ContainsClubData: boolean;
  LaunchMonitorIsReady: boolean;
  LaunchMonitorBallDetected: boolean;
  IsHeartBeat: boolean;
};
export type BallData = { Speed: number; SpinAxis: number; TotalSpin: number; BackSpin: number; SideSpin: number; HLA: number; VLA: number };
export type ClubData = { Speed: number };
export type OpenConnectMessage = {
  DeviceID: string;
  Units: 'Yards' | 'Metric';
  ShotNumber: number;
  APIversion: '1';
  BallData?: BallData;
  ClubData?: ClubData;
  ShotDataOptions: ShotDataOptions;
};

export type OpenConnectShot = OpenConnectMessage & { BallData: BallData; ClubData: ClubData };

export const DEVICE_ID = 'swingcam';
const D2R = Math.PI / 180;

const r = (x: number, dp: number, name: string) => {
  if (!Number.isFinite(x)) throw new Error(`Open Connect: ${name} is not a finite number (${x})`);
  const k = 10 ** dp;
  return Math.round(x * k) / k;
};

export function openConnectShot(l: Launch, clubSpeedMps: number, shotNumber: number, deviceId = DEVICE_ID): OpenConnectShot {
  const total = r(l.spinRpm, 0, 'TotalSpin');
  const axis = r(l.spinAxisDeg, 2, 'SpinAxis');
  return {
    DeviceID: deviceId,
    Units: 'Yards',
    ShotNumber: shotNumber,
    APIversion: '1',
    BallData: {
      Speed: r(l.ballSpeedMps / MPH, 2, 'ball Speed'),
      SpinAxis: axis,
      TotalSpin: total,
      BackSpin: Math.round(total * Math.cos(axis * D2R)),
      SideSpin: Math.round(total * Math.sin(axis * D2R)),
      HLA: r(l.hlaDeg, 2, 'HLA'),
      VLA: r(l.vlaDeg, 2, 'VLA'),
    },
    ClubData: { Speed: r(clubSpeedMps / MPH, 2, 'club Speed') },
    ShotDataOptions: { ContainsBallData: true, ContainsClubData: true, LaunchMonitorIsReady: true, LaunchMonitorBallDetected: true, IsHeartBeat: false },
  };
}

/** Heartbeat / status message: no shot data, carries the ready and ball-detected flags. */
export function openConnectHeartbeat(shotNumber: number, ready: boolean, ballDetected: boolean, deviceId = DEVICE_ID): OpenConnectMessage {
  return {
    DeviceID: deviceId,
    Units: 'Yards',
    ShotNumber: shotNumber,
    APIversion: '1',
    ShotDataOptions: { ContainsBallData: false, ContainsClubData: false, LaunchMonitorIsReady: ready, LaunchMonitorBallDetected: ballDetected, IsHeartBeat: true },
  };
}

/** App -> relay WebSocket messages (text frames, JSON). */
export const relayMessage = {
  shot: (m: OpenConnectMessage) => JSON.stringify({ type: 'shot', openConnect: m }),
  ready: (ready: boolean, ballDetected: boolean) => JSON.stringify({ type: 'ready', ready, ballDetected }),
};

/** The relay WebSocket: same host and port as the page (the relay serves the app), path /ws. */
export function relayUrl(pageHref: string, override?: string | null): string {
  if (override) return override;
  const u = new URL(pageHref);
  return `${u.protocol === 'https:' ? 'wss:' : 'ws:'}//${u.host}/ws`;
}
