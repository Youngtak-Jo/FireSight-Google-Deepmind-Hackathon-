/**
 * 자동 현장 도착 감지 (MDT 단말기 위치)
 *
 * 운전대원이 운전 중에 버튼을 누르지 않아도, 배치 자리 근처에 와서 멈추면 '현장 도착'으로 기록한다.
 *
 * 도착으로 보는 경우
 *  - 배치 자리 반경 50m(자원대기소는 100m) 안에서 시속 약 9km 이하로 8초 이상 머묾
 *  - 또는 20m 안에서 시속 약 14km 이하로 3초 이상 머묾
 * 도착으로 보지 않는 경우
 *  - 위치 정확도가 ±60m보다 나쁨 (실내·고층 사이·지하차도)
 *  - 현장 옆을 빠르게 지나감 (속도가 높으면 머문 시간을 처음부터 다시 셈)
 *  - 반경 밖 신호 대기
 * 잘못 기록되면 MDT·차량 배치 탭에서 되돌린다.
 */
import { haversine } from './vehicle-placement.ts';

export interface PositionFix {
  lat: number;
  lng: number;
  /** 위치 정확도 (m, 68%) */
  accuracyM?: number | null;
  /** 단말기가 알려 준 속도 (m/s), 없으면 앞 위치와 비교해 계산 */
  speedMps?: number | null;
  /** 시각 (ms) */
  t: number;
}

export interface ArrivalTarget {
  lat: number;
  lng: number;
  /** 도착 반경 (m) */
  radiusM: number;
  label: string;
}

export interface DetectorOptions {
  /** 이보다 정확도가 나쁘면 판단하지 않음 */
  maxAccuracyM: number;
  /** 반경 안에서 이 속도 이하면 '멈춤' */
  stopSpeedMps: number;
  /** 반경 안 멈춤이 이만큼 이어지면 도착 */
  dwellMs: number;
  /** 아주 가까운 거리 (m) — 짧게 멈춰도 도착 */
  nearM: number;
  nearSpeedMps: number;
  nearDwellMs: number;
}

export const DEFAULT_DETECTOR: DetectorOptions = {
  maxAccuracyM: 60,
  stopSpeedMps: 2.5, // 시속 9km
  dwellMs: 8000,
  nearM: 20,
  nearSpeedMps: 4, // 시속 14km
  nearDwellMs: 3000,
};

export interface DetectorState {
  /** 반경 안에서 멈춘 시각 */
  stoppedSince: number | null;
  nearSince: number | null;
  last: PositionFix | null;
  /** 속도 (부드럽게) */
  speedMps: number | null;
  arrived: boolean;
}

export const initialDetector = (): DetectorState => ({
  stoppedSince: null,
  nearSince: null,
  last: null,
  speedMps: null,
  arrived: false,
});

export type DetectorPhase = 'weak_signal' | 'approaching' | 'inside_moving' | 'dwelling' | 'arrived';

export interface DetectorStep {
  state: DetectorState;
  phase: DetectorPhase;
  /** 배치 자리까지 거리 (m) */
  distanceM: number;
  /** 이번 위치에서 처음 도착으로 판단됨 */
  arrivedNow: boolean;
  /** 도착까지 남은 정차 시간 (ms) */
  dwellLeftMs: number | null;
  speedMps: number | null;
}

export function stepDetector(
  prev: DetectorState,
  fix: PositionFix,
  target: ArrivalTarget,
  opt: DetectorOptions = DEFAULT_DETECTOR
): DetectorStep {
  const distanceM = Math.round(haversine(fix, target));
  if (prev.arrived) {
    return { state: { ...prev, last: fix }, phase: 'arrived', distanceM, arrivedNow: false, dwellLeftMs: null, speedMps: prev.speedMps };
  }

  // 속도: 단말기 값 우선, 없으면 앞 위치와 비교
  let raw: number | null = fix.speedMps != null && Number.isFinite(fix.speedMps) && fix.speedMps >= 0 ? fix.speedMps : null;
  if (raw == null && prev.last && fix.t > prev.last.t) {
    raw = haversine(prev.last, fix) / ((fix.t - prev.last.t) / 1000);
  }
  const speedMps = raw == null ? prev.speedMps : prev.speedMps == null ? raw : 0.3 * prev.speedMps + 0.7 * raw;

  const acc = fix.accuracyM ?? 0;
  if (acc > opt.maxAccuracyM) {
    // 위치가 흐리면 판단 보류 (머문 시간도 이어서 세지 않음)
    return {
      state: { ...prev, stoppedSince: null, nearSince: null, last: fix, speedMps },
      phase: 'weak_signal',
      distanceM,
      arrivedNow: false,
      dwellLeftMs: null,
      speedMps,
    };
  }

  // 정확도 일부만큼 거리를 너그럽게 본다 (최대 15m)
  const effective = Math.max(0, distanceM - Math.min(acc, 15));
  const inside = effective <= target.radiusM;
  const near = effective <= opt.nearM;
  const slowEnough = speedMps == null || speedMps <= opt.stopSpeedMps;
  const nearSlow = speedMps == null || speedMps <= opt.nearSpeedMps;

  const stoppedSince = inside && slowEnough ? (prev.stoppedSince ?? fix.t) : null;
  const nearSince = near && nearSlow ? (prev.nearSince ?? fix.t) : null;

  const dwellDone = stoppedSince != null && fix.t - stoppedSince >= opt.dwellMs;
  const nearDone = nearSince != null && fix.t - nearSince >= opt.nearDwellMs;
  const arrivedNow = dwellDone || nearDone;

  const state: DetectorState = { stoppedSince, nearSince, last: fix, speedMps, arrived: arrivedNow };
  let dwellLeftMs: number | null = null;
  if (!arrivedNow) {
    const a = stoppedSince != null ? opt.dwellMs - (fix.t - stoppedSince) : Infinity;
    const b = nearSince != null ? opt.nearDwellMs - (fix.t - nearSince) : Infinity;
    const m = Math.min(a, b);
    dwellLeftMs = Number.isFinite(m) ? Math.max(0, m) : null;
  }
  const phase: DetectorPhase = arrivedNow
    ? 'arrived'
    : stoppedSince != null || nearSince != null
      ? 'dwelling'
      : inside
        ? 'inside_moving'
        : 'approaching';
  return { state, phase, distanceM, arrivedNow, dwellLeftMs, speedMps };
}

export const PHASE_KO: Record<DetectorPhase, string> = {
  weak_signal: '위치 정확도 낮음 — 자동 도착 판단 보류',
  approaching: '배치 자리로 이동 중',
  inside_moving: '배치 자리 근처 — 정차하면 자동 도착',
  dwelling: '정차 확인 중',
  arrived: '현장 도착 (자동 기록)',
};
