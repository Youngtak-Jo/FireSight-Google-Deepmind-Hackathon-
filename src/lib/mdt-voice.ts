/**
 * MDT 음성 안내 — 경로 위 현재 위치(GPS 또는 주행 시뮬레이션)로 다음 기동까지 남은 거리를 계산해
 * 300m·80m 앞에서 한국어로 안내한다. 화면을 보지 않고 운전할 수 있게.
 */
import type { EmergencyPlan, Maneuver } from './emergency-routing.ts';

export type LngLat = [number, number];

export interface RouteLine {
  pts: LngLat[];
  /** 시작점부터 각 점까지 누적 거리(m) */
  cum: number[];
  totalM: number;
}

const M_PER_DEG_LAT = 110540;
const mPerDegLng = (lat: number) => 111320 * Math.cos((lat * Math.PI) / 180);

function dist(a: LngLat, b: LngLat): number {
  return Math.hypot((b[0] - a[0]) * mPerDegLng((a[1] + b[1]) / 2), (b[1] - a[1]) * M_PER_DEG_LAT);
}

export function buildRouteLine(segments: Array<{ path: LngLat[] }>): RouteLine {
  const pts: LngLat[] = [];
  for (const s of segments) {
    for (const p of s.path) {
      const last = pts[pts.length - 1];
      if (!last || last[0] !== p[0] || last[1] !== p[1]) pts.push(p);
    }
  }
  const cum = [0];
  for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + dist(pts[i - 1], pts[i]));
  return { pts, cum, totalM: cum[cum.length - 1] ?? 0 };
}

/** 위치를 경로에 투영: 시작부터 거리(alongM)와 경로에서 벗어난 거리(offM) */
export function locateOnRoute(line: RouteLine, pos: LngLat): { alongM: number; offM: number } {
  let best = { alongM: 0, offM: Infinity };
  const kx = mPerDegLng(pos[1]);
  for (let i = 1; i < line.pts.length; i++) {
    const a = line.pts[i - 1], b = line.pts[i];
    const ax = (a[0] - pos[0]) * kx, ay = (a[1] - pos[1]) * M_PER_DEG_LAT;
    const bx = (b[0] - pos[0]) * kx, by = (b[1] - pos[1]) * M_PER_DEG_LAT;
    const vx = bx - ax, vy = by - ay;
    const L2 = vx * vx + vy * vy || 1e-9;
    const t = Math.max(0, Math.min(1, -(ax * vx + ay * vy) / L2));
    const d = Math.hypot(ax + t * vx, ay + t * vy);
    if (d < best.offM) best = { alongM: line.cum[i - 1] + t * (line.cum[i] - line.cum[i - 1]), offM: d };
  }
  return best;
}

/** 시작부터 alongM 지점의 좌표 (주행 시뮬레이션) */
export function pointAt(line: RouteLine, alongM: number): LngLat {
  if (!line.pts.length) return [0, 0];
  if (alongM <= 0) return line.pts[0];
  if (alongM >= line.totalM) return line.pts[line.pts.length - 1];
  let i = 1;
  while (i < line.cum.length && line.cum[i] < alongM) i++;
  const a = line.pts[i - 1], b = line.pts[i];
  const t = (alongM - line.cum[i - 1]) / (line.cum[i] - line.cum[i - 1] || 1);
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
}

export interface VoiceCue {
  id: string;
  alongM: number;
  maneuver: Maneuver;
}

export function buildCues(plan: EmergencyPlan, line: RouteLine): VoiceCue[] {
  return plan.best.maneuvers
    .filter((m) => m.at)
    .map((m, i) => ({ id: `${i}-${m.kind}-${m.road}`, alongM: locateOnRoute(line, m.at as LngLat).alongM, maneuver: m }))
    .sort((a, b) => a.alongM - b.alongM);
}

const meters = (m: number) => (m >= 1000 ? `${(m / 1000).toFixed(1)}킬로미터` : `${Math.round(m / 10) * 10}미터`);
const STATE_SAY: Record<number, string> = { 1: '정체', 2: '지체', 3: '서행', 6: '통행 불가' };

export function cueText(cue: VoiceCue, remainingM: number): string {
  const m = cue.maneuver;
  const where = `${m.road}${STATE_SAY[m.state] ? ` ${STATE_SAY[m.state]}` : ''}`;
  if (remainingM <= 100) return `곧 ${m.title}. ${where}.`;
  return `${meters(remainingM)} 앞, ${where}. ${m.title}.`;
}

export function startText(plan: EmergencyPlan, destination: string, unit: string): string {
  const min = Math.max(1, Math.round(plan.best.emergencyS / 60));
  const roads = [...new Set(plan.best.segments.map((s) => s.name).filter((n) => n && n !== '이름 없는 도로'))].slice(0, 3);
  const signal = plan.best.maneuvers.find((m) => m.kind === 'signal');
  return [
    `${unit}, ${destination}까지 긴급 경로 안내를 시작합니다. 예상 ${min}분.`,
    roads.length ? `${roads.join(', ')} 경유.` : '',
    signal ? `${signal.title.split('—')[0].trim()}, 감속 후 통과하세요.` : '',
  ]
    .filter(Boolean)
    .join(' ');
}

export interface CueState {
  spoken: Set<string>;
}

/**
 * 현재 위치(경로상 거리)에서 말할 문장들. 각 기동은 300m 앞, 80m 앞 두 번, 도착 100m 전 한 번.
 */
export function dueAnnouncements(
  cues: VoiceCue[],
  line: RouteLine,
  alongM: number,
  state: CueState,
  arrival?: string
): string[] {
  const out: string[] = [];
  for (const c of cues) {
    const remaining = c.alongM - alongM;
    if (remaining < -30) continue;
    for (const th of [300, 80]) {
      const key = `${c.id}@${th}`;
      if (remaining <= th && !state.spoken.has(key)) {
        // 300m 안내를 건너뛰고 바로 80m 안에 들어왔다면 300m 안내는 말하지 않는다
        state.spoken.add(`${c.id}@300`);
        state.spoken.add(key);
        out.push(cueText(c, Math.max(0, remaining)));
        break;
      }
    }
  }
  if (line.totalM - alongM <= 100 && !state.spoken.has('arrival')) {
    state.spoken.add('arrival');
    out.push(`목적지 부근입니다.${arrival ? ` ${arrival}` : ''}`);
  }
  return out;
}

/** 다음 기동과 남은 거리 (화면 상단 배너) */
export function nextCue(cues: VoiceCue[], alongM: number): { cue: VoiceCue; remainingM: number } | null {
  const c = cues.find((x) => x.alongM - alongM > -30);
  return c ? { cue: c, remainingM: Math.max(0, c.alongM - alongM) } : null;
}
