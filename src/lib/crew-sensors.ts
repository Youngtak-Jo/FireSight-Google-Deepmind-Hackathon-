/**
 * 휴대폰 센서 → 걸음·방향·움직임·넘어짐 (브라우저 /crew 페이지에서 사용, 순수 함수라 시험 가능)
 *
 * - 걸음: 가속도 크기를 부드럽게 한 뒤 봉우리(1 g + 1.2 m/s² 이상, 0.3초 간격 이상)를 한 걸음으로 센다.
 *   보폭은 Weinberg 식 K·(최대−최소)^¼ (K 0.42), 0.35~0.9 m로 제한.
 * - 방향: 기기 방향(alpha·beta·gamma)을 회전행렬로 바꿔, 휴대폰을 넣은 자세에 따라 '앞쪽' 축의 방위를 구한다.
 * - 움직임: 중력 뺀 흔들림 0.6 m/s² 넘거나 회전 25°/s 넘으면 움직임으로 본다 (PASS 정지 판단용).
 * - 넘어짐: 2.5 g 넘는 충격.
 */

export const G = 9.80665;

export type Mount = 'chest_out' | 'chest_in' | 'hand';
export const MOUNT_LABEL: Record<Mount, string> = {
  chest_out: '가슴 주머니 · 화면이 앞(바깥)',
  chest_in: '가슴 주머니 · 화면이 몸 쪽',
  hand: '손에 들고 (화면 위)',
};

const rad = (d: number) => (d * Math.PI) / 180;

/**
 * W3C DeviceOrientation (alpha·beta·gamma, 도) → 기기 축을 지구 좌표(동·북·위)로 옮기는 행렬.
 * alpha가 진북 기준(absolute)이어야 방위가 맞다.
 */
export function rotationMatrix(alpha: number, beta: number, gamma: number): number[][] {
  const cX = Math.cos(rad(beta));
  const cY = Math.cos(rad(gamma));
  const cZ = Math.cos(rad(alpha));
  const sX = Math.sin(rad(beta));
  const sY = Math.sin(rad(gamma));
  const sZ = Math.sin(rad(alpha));
  return [
    [cZ * cY - sZ * sX * sY, -cX * sZ, cY * sZ * sX + cZ * sY],
    [cY * sZ + cZ * sX * sY, cZ * cX, sZ * sY - cZ * cY * sX],
    [-cX * sY, sX, cX * cY],
  ];
}

/** 진행 방향 방위 (진북 기준 시계 방향, 도). 앞쪽 축이 수직에 가까워 방향을 못 정하면 null */
export function headingFromOrientation(alpha: number, beta: number, gamma: number, mount: Mount): number | null {
  const R = rotationMatrix(alpha, beta, gamma);
  const axis = (i: number, sign = 1) => [R[0][i] * sign, R[1][i] * sign, R[2][i] * sign];
  // 가슴 주머니(세워 넣음): 화면 바깥이면 +z(화면이 보는 쪽)가 앞, 화면이 몸 쪽이면 -z가 앞. 손: +y(휴대폰 윗변)가 앞
  const cands = mount === 'hand' ? [axis(1), axis(2, -1)] : mount === 'chest_out' ? [axis(2), axis(1)] : [axis(2, -1), axis(1)];
  for (const [e, n] of cands) {
    if (Math.hypot(e, n) < 0.45) continue;
    return ((Math.atan2(e, n) * 180) / Math.PI + 360) % 360;
  }
  return null;
}

/** 각도 평균 (359°와 1°의 평균이 0°가 되도록) */
export function circularMean(degs: number[]): number | null {
  if (!degs.length) return null;
  let s = 0;
  let c = 0;
  for (const d of degs) {
    s += Math.sin(rad(d));
    c += Math.cos(rad(d));
  }
  if (Math.hypot(s, c) < 1e-6) return null;
  return ((Math.atan2(s, c) * 180) / Math.PI + 360) % 360;
}

export interface StepEvent {
  t: number;
  lengthM: number;
}

/** 가속도 크기 스트림에서 걸음을 찾는 상태 기계 */
export class StepDetector {
  private smooth = G;
  private rising = false;
  private peak = 0;
  private trough = G;
  private lastStepAt = -Infinity;
  private readonly threshold: number;
  private readonly minGapMs: number;
  private readonly alpha: number;
  private readonly k: number;
  constructor(threshold = 1.2, minGapMs = 300, alpha = 0.35, k = 0.42) {
    this.threshold = threshold;
    this.minGapMs = minGapMs;
    this.alpha = alpha;
    this.k = k;
  }

  /** 가속도(중력 포함) 크기 m/s². 걸음이면 StepEvent */
  push(mag: number, t: number): StepEvent | null {
    const prev = this.smooth;
    this.smooth = this.alpha * mag + (1 - this.alpha) * this.smooth;
    const v = this.smooth;
    let out: StepEvent | null = null;
    if (v > prev) {
      this.rising = true;
      this.peak = Math.max(this.peak, v);
    } else if (this.rising && v < prev) {
      // 봉우리를 지남
      this.rising = false;
      if (this.peak >= G + this.threshold && t - this.lastStepAt >= this.minGapMs) {
        const len = this.k * Math.pow(Math.max(0.01, this.peak - this.trough), 0.25);
        out = { t, lengthM: Math.max(0.35, Math.min(0.9, len)) };
        this.lastStepAt = t;
      }
      this.peak = 0;
      this.trough = v;
    }
    if (!this.rising) this.trough = Math.min(this.trough, v);
    return out;
  }
}

/** 움직임 판단 (PASS 정지 판단) */
export function isMotion(mag: number, rotationRateDegS = 0): boolean {
  return Math.abs(mag - G) > 0.6 || Math.abs(rotationRateDegS) > 25;
}

export const FALL_G = 2.5;
export function isImpact(mag: number): boolean {
  return mag >= FALL_G * G;
}
