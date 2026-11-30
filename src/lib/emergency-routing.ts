/**
 * 긴급자동차 경로 안내 (MDT)
 *
 * 일반 내비는 '일반 차량'이 가장 빨리 가는 길을 고른다. 소방차는 도로교통법상 긴급자동차라서
 * 정체 구간을 지나는 방법이 다르다. 카카오 길찾기의 후보 경로(구간별 실시간 속도·정체 등급)를 받아
 * 특례를 쓸 수 있는 곳을 찾고, 긴급 기동 기준 도착 시간이 가장 짧은 경로와 구간별 기동 안내를 만든다.
 *
 * 법적 근거 (도로교통법, 2025-12-30 기준 조문 확인)
 *  - 제29조①: 긴급하고 부득이한 경우 도로의 중앙이나 좌측 부분 통행
 *  - 제29조②: 정지해야 하는 경우에도 긴급하고 부득이하면 정지하지 않을 수 있음
 *  - 제29조③: 위 경우 교통안전에 특히 주의 / ④·⑤: 다른 차는 피하여 일시정지·진로 양보
 *  - 제30조: 속도 제한(1호), 앞지르기·끼어들기 금지(2·3호), 신호위반(4호), 보도침범(5호),
 *           중앙선 침범(6호), 횡단 등의 금지(7호) 등을 소방차에는 적용하지 않음
 *  - 시행령 제10조제1호: 긴급자동차는 본래의 긴급한 용도로 운행 중이면 전용차로 통행 가능
 *  - 제158조의2: 긴급 운행 중 사고는 형을 감경·면제'할 수 있음' (면책 보장은 아님)
 *
 * 속도·시간 계수는 운영 경험으로 조정해야 하는 가정값이다 (EMERGENCY_MODEL).
 */
import type { BusLaneIndex } from './bus-lanes.ts';

export type Mission = 'dispatch' | 'transport';
export type VehicleKind = 'pump' | 'tanker' | 'rescue' | 'ambulance' | 'command' | 'investigation';

/** 카카오 traffic_state: 0 정보 없음, 1 정체, 2 지체, 3 서행, 4 원활, 6 통행 불가(사고 등) */
export const TRAFFIC_KO: Record<number, string> = { 0: '정보 없음', 1: '정체', 2: '지체', 3: '서행', 4: '원활', 6: '통행 불가' };

export interface RouteRoad {
  name: string;
  distanceM: number;
  durationS: number;
  speedKmh: number;
  state: number;
  /** [경도, 위도] */
  path: Array<[number, number]>;
}

export interface RouteGuide {
  name: string;
  guidance: string;
  type: number;
  roadIndex: number;
  lng: number;
  lat: number;
  distanceM: number;
}

export interface ParsedRoute {
  index: number;
  distanceM: number;
  durationS: number;
  roads: RouteRoad[];
  guides: RouteGuide[];
}

const num = (v: unknown, d = 0) => (typeof v === 'number' && Number.isFinite(v) ? v : Number.isFinite(Number(v)) && v !== '' && v != null ? Number(v) : d);
const arr = (v: unknown): any[] => (Array.isArray(v) ? v : []);

/** 카카오 길찾기 응답(대안 경로 포함)을 구간 단위로 정리 */
export function parseKakaoRoutes(json: any): ParsedRoute[] {
  const out: ParsedRoute[] = [];
  arr(json?.routes).forEach((route: any, idx: number) => {
    if (num(route?.result_code, 0) !== 0) return;
    const roads: RouteRoad[] = [];
    const guides: RouteGuide[] = [];
    for (const section of arr(route?.sections)) {
      const base = roads.length;
      for (const r of arr(section?.roads)) {
        const v = arr(r?.vertexes).map(Number);
        const path: Array<[number, number]> = [];
        for (let i = 0; i + 1 < v.length; i += 2) path.push([v[i], v[i + 1]]);
        const distanceM = num(r?.distance);
        const durationS = num(r?.duration);
        let speedKmh = num(r?.traffic_speed);
        if (!speedKmh && durationS > 0) speedKmh = (distanceM / durationS) * 3.6;
        roads.push({ name: String(r?.name || '이름 없는 도로'), distanceM, durationS, speedKmh, state: num(r?.traffic_state), path });
      }
      for (const g of arr(section?.guides)) {
        guides.push({
          name: String(g?.name || ''),
          guidance: String(g?.guidance || ''),
          type: num(g?.type, -1),
          roadIndex: base + num(g?.road_index, -1),
          lng: num(g?.x),
          lat: num(g?.y),
          distanceM: num(g?.distance),
        });
      }
    }
    out.push({
      index: idx,
      distanceM: num(route?.summary?.distance, roads.reduce((s, r) => s + r.distanceM, 0)),
      durationS: num(route?.summary?.duration, roads.reduce((s, r) => s + r.durationS, 0)),
      roads,
      guides,
    });
  });
  return out;
}

/** 도로 등급 (도로명 끝말) — 대로·로·길 */
export function roadClassOf(name: string): '대로' | '로' | '길' | '기타' {
  const n = name.replace(/\s/g, '');
  if (/길$/.test(n)) return '길';
  if (/대로$/.test(n)) return '대로';
  if (/로$/.test(n)) return '로';
  return '기타';
}

/** 가정값: 운영해 보며 조정 */
export const EMERGENCY_MODEL = {
  /** 원활 구간: 실시간 속도 × 배수 (속도 제한 특례, 제30조1호), 상한 */
  freeFlowFactor: 1.25,
  freeFlowCapKmh: 80,
  /** 서행 구간: 앞지르기·끼어들기 특례 + 양보 */
  slowFactor: 1.7,
  slowMinKmh: 25,
  /** 정체·지체 구간 기동별 속도 */
  centralBusLaneKmh: 40,
  curbBusLaneKmh: 28,
  crossCenterKmh: 22,
  yieldFactor: 2.0,
  yieldMinKmh: 15,
  /** 로·대로 신호 교차로 간격 추정(m)과 긴급차 통과 시 감속·확인 시간(초) */
  signalSpacingM: 400,
  signalCheckS: 4,
  /** 환자 이송: 급가감속을 줄이도록 속도를 낮춘다 */
  transportFactor: 0.85,
  transportCapKmh: 60,
  /** 버스전용차로로 보는 최소 겹침 비율 */
  busLaneCoverage: 0.5,
};

export type ManeuverKind = 'central_bus_lane' | 'curb_bus_lane' | 'cross_center' | 'yield' | 'overtake' | 'speed' | 'signal' | 'blocked' | 'last_mile';

export interface Maneuver {
  kind: ManeuverKind;
  road: string;
  distanceM: number;
  title: string;
  detail: string;
  law: string[];
  savedS: number;
  state: number;
  /** 첫 구간 시작점 (지도 표시) */
  at?: [number, number];
}

export interface RouteAnalysis {
  index: number;
  distanceM: number;
  normalS: number;
  emergencyS: number;
  maneuvers: Maneuver[];
  busLaneM: { central: number; curb: number };
  congestedM: number;
  /** 지도 그리기용: 구간별 정체 등급과 버스전용차로 여부 */
  segments: Array<{ path: Array<[number, number]>; state: number; busLane: 'central' | 'curb' | null; name: string }>;
}

export interface AnalyzeOptions {
  mission: Mission;
  vehicleKind: VehicleKind;
  busLanes?: BusLaneIndex | null;
  /** 가로변 버스전용차로 운영 여부 판단용 (평일 07~21시 가정) */
  now?: Date;
}

function curbLaneActive(now: Date): boolean {
  // 서울시 가로변 버스전용차로: 전일제 평일 07~21시, 시간제는 출퇴근 시간대, 주말·공휴일 미운영 (공휴일은 판별 안 함)
  const kst = new Date(now.getTime() + 9 * 3600 * 1000);
  const day = kst.getUTCDay();
  const h = kst.getUTCHours();
  return day >= 1 && day <= 5 && h >= 7 && h < 21;
}

const kmh = (v: number) => Math.max(1, v) / 3.6;

export function analyzeRoute(route: ParsedRoute, opts: AnalyzeOptions): RouteAnalysis {
  const M = EMERGENCY_MODEL;
  const now = opts.now ?? new Date();
  const transport = opts.mission === 'transport';
  const cap = transport ? M.transportCapKmh : M.freeFlowCapKmh;
  const t = transport ? M.transportFactor : 1;
  let emergencyS = 0;
  const raw: Maneuver[] = [];
  const segments: RouteAnalysis['segments'] = [];
  const busLaneM = { central: 0, curb: 0 };
  let congestedM = 0;

  route.roads.forEach((r) => {
    const cls = roadClassOf(r.name);
    const cov = opts.busLanes && r.path.length > 1 ? opts.busLanes.coverage(r.path) : { central: 0, curb: 0 };
    const central = cov.central >= M.busLaneCoverage;
    const curb = !central && cov.curb >= M.busLaneCoverage;
    if (central) busLaneM.central += r.distanceM;
    if (curb) busLaneM.curb += r.distanceM;
    segments.push({ path: r.path, state: r.state, busLane: central ? 'central' : curb ? 'curb' : null, name: r.name });

    const v = r.speedKmh || 20;
    let ev: number;
    let man: Omit<Maneuver, 'savedS' | 'distanceM' | 'road' | 'state' | 'at'> | null = null;
    if (r.state === 6) {
      ev = Math.min(v, 10);
      man = { kind: 'blocked', title: '통행 불가(사고 등) 구간', detail: '우회 또는 현장 통제 요청 — 상황실에 알림', law: [] };
    } else if (r.state === 1 || r.state === 2) {
      congestedM += r.distanceM;
      if (central) {
        ev = M.centralBusLaneKmh;
        man = {
          kind: 'central_bus_lane',
          title: '중앙버스전용차로로 진입',
          detail: '24시간 운영 차로 — 정류장 구간은 승하차 보행자 주의해 감속',
          law: ['도로교통법 시행령 제10조제1호 (긴급자동차 전용차로 통행)'],
        };
      } else if (curb && curbLaneActive(now)) {
        ev = M.curbBusLaneKmh;
        man = {
          kind: 'curb_bus_lane',
          title: '가로변 버스전용차로 이용',
          detail: '정차 버스·우회전 차량 주의 — 운영 시간 외에는 일반 차로와 같음',
          law: ['도로교통법 시행령 제10조제1호'],
        };
      } else if (cls === '길' && !transport) {
        ev = M.crossCenterKmh;
        man = {
          kind: 'cross_center',
          title: '중앙선 넘어 반대 차로로 통과',
          detail: '대향 차량이 없을 때만 — 사이렌·경광등 작동, 교차로·커브 앞에서는 원래 차로로',
          law: ['도로교통법 제29조① (도로 중앙·좌측 통행)', '제30조6호 (중앙선 침범 특례)'],
        };
      } else {
        ev = Math.max(v * M.yieldFactor, M.yieldMinKmh);
        man = {
          kind: 'yield',
          title: '1차로·차로 사이로 길 터주기 유도',
          detail: '사이렌·확성기로 양보 요청, 앞지르기·끼어들기 특례 — 차로 변경 차량 주의',
          law: ['도로교통법 제29조⑤ (진로 양보 의무)', '제30조2·3호 (앞지르기·끼어들기 특례)'],
        };
      }
    } else if (r.state === 3) {
      ev = Math.max(v * M.slowFactor, M.slowMinKmh);
      if (central) {
        ev = Math.max(ev, M.centralBusLaneKmh);
        man = { kind: 'central_bus_lane', title: '중앙버스전용차로 이용', detail: '서행 구간 — 전용차로가 더 빠름', law: ['도로교통법 시행령 제10조제1호'] };
      } else {
        man = { kind: 'overtake', title: '서행 구간 — 앞지르기로 통과', detail: '양보 유도, 무리한 끼어들기 금지', law: ['도로교통법 제30조2·3호'] };
      }
    } else {
      ev = Math.min(Math.max(v, 30) * M.freeFlowFactor, cap);
    }
    ev = Math.min(ev * t, cap);

    const signals = cls === '로' || cls === '대로' ? Math.floor(r.distanceM / M.signalSpacingM) : 0;
    const segEv = r.distanceM / kmh(ev) + signals * M.signalCheckS;
    // 일반 차량 시간보다 길게 잡지는 않는다 (모형 한계로 손해 보는 경우 방지)
    const segTime = Math.min(segEv, r.durationS || segEv);
    emergencyS += segTime;
    const saved = (r.durationS || segTime) - segTime;
    if (man && (saved >= 10 || man.kind === 'blocked')) {
      raw.push({ ...man, road: r.name, distanceM: r.distanceM, savedS: Math.round(saved), state: r.state, at: r.path[0] });
    }
  });

  // 같은 도로·같은 기동이 이어지면 하나로 합친다
  const maneuvers: Maneuver[] = [];
  for (const m of raw) {
    const last = maneuvers[maneuvers.length - 1];
    if (last && last.road === m.road && last.kind === m.kind) {
      last.distanceM += m.distanceM;
      last.savedS += m.savedS;
      last.state = Math.min(last.state, m.state);
    } else maneuvers.push({ ...m });
  }

  // 짧고 효과 적은 안내는 뺀다 — 전용차로·중앙선 넘기·통행 불가는 항상 남김
  const KEEP: ManeuverKind[] = ['central_bus_lane', 'curb_bus_lane', 'cross_center', 'blocked'];
  for (let i = maneuvers.length - 1; i >= 0; i--) {
    if (!KEEP.includes(maneuvers[i].kind) && maneuvers[i].savedS < 20) maneuvers.splice(i, 1);
  }

  // 신호 교차로 통과 (제29조②·제30조4호) — 로·대로 교차로 수를 경로 전체로 한 번 안내
  const totalSignals = route.roads.reduce(
    (s, r) => s + (roadClassOf(r.name) === '길' || roadClassOf(r.name) === '기타' ? 0 : Math.floor(r.distanceM / EMERGENCY_MODEL.signalSpacingM)),
    0
  );
  if (totalSignals > 0) {
    maneuvers.push({
      kind: 'signal',
      road: '경로 전체',
      distanceM: 0,
      title: `신호 교차로 약 ${totalSignals}곳 — 감속·좌우 확인 후 통과`,
      detail: '적색 신호여도 긴급하고 부득이하면 통과할 수 있으나 교차로 진입 전 반드시 감속',
      law: ['도로교통법 제29조② (정지 의무 예외)', '제30조4호 (신호위반 특례)', '제29조③ (교통안전 특별 주의)'],
      savedS: 0,
      state: 0,
    });
  }

  return {
    index: route.index,
    distanceM: route.distanceM,
    normalS: route.durationS,
    emergencyS: Math.round(emergencyS),
    maneuvers,
    busLaneM: { central: Math.round(busLaneM.central), curb: Math.round(busLaneM.curb) },
    congestedM: Math.round(congestedM),
    segments,
  };
}

export interface EmergencyPlan {
  mission: Mission;
  vehicleKind: VehicleKind;
  best: RouteAnalysis;
  alternatives: RouteAnalysis[];
  /** 일반 내비가 골랐을 경로 (일반 차량 시간 최소) */
  normalPick: number;
  why: string;
  safety: string[];
}

export function planEmergencyRoute(routes: ParsedRoute[], opts: AnalyzeOptions): EmergencyPlan | null {
  if (!routes.length) return null;
  const analyses = routes.map((r) => analyzeRoute(r, opts));
  const normalPick = [...analyses].sort((a, b) => a.normalS - b.normalS)[0].index;
  const normalA = analyses.find((a) => a.index === normalPick)!;
  let best = [...analyses].sort((a, b) => a.emergencyS - b.emergencyS)[0];
  // 차이가 작으면(20초 미만) 기동이 단순한 일반 경로를 그대로 쓴다
  if (best.index !== normalPick && normalA.emergencyS - best.emergencyS < 20) best = normalA;
  const min = (s: number) => {
    const m = Math.floor(s / 60);
    const r = Math.round(s % 60);
    return m ? `${m}분 ${r}초` : `${r}초`;
  };
  let why: string;
  if (best.index !== normalPick) {
    const n = analyses.find((a) => a.index === normalPick)!;
    why = `일반 내비가 고르는 경로보다 일반 차량 기준 ${min(best.normalS - n.normalS)} 길지만, ${
      best.busLaneM.central ? `중앙버스전용차로 ${(best.busLaneM.central / 1000).toFixed(1)}km를 쓸 수 있어 ` : ''
    }긴급 기동 기준 ${min(n.emergencyS - best.emergencyS)} 빠름`;
  } else {
    why = `일반 경로와 같음 — 긴급 기동 시 ${min(Math.max(0, best.normalS - best.emergencyS))} 단축 예상`;
  }
  const safety = [
    '사이렌·경광등을 켜야 긴급자동차 특례가 적용됨 (도로교통법 시행령 제3조)',
    '특례 기동 중에도 교통안전에 특히 주의 (도로교통법 제29조③)',
    '사고가 나면 형을 감경·면제할 수 있을 뿐 책임이 없어지는 것은 아님 (도로교통법 제158조의2)',
    '보도 통행(제30조5호)은 지도 자료가 없어 자동 안내하지 않음 — 보행자가 없을 때 운전원 판단',
  ];
  if (opts.mission === 'transport') safety.unshift('환자 이송 중 — 급가속·급제동·급차로변경 최소화, 중앙선 넘기 안내는 하지 않음');
  return {
    mission: opts.mission,
    vehicleKind: opts.vehicleKind,
    best,
    alternatives: analyses.filter((a) => a.index !== best.index),
    normalPick,
    why,
    safety,
  };
}

/** 카카오 길찾기 차종 (통행료·차종 제약용) */
export function kakaoCarType(kind: VehicleKind): number {
  // 1 소형, 2 중형, 3 대형, 4 대형화물, 5 특수화물, 6 경차, 7 이륜
  // 지휘차는 6인승 소형 버스 → 중형
  return kind === 'investigation' ? 1 : kind === 'command' || kind === 'ambulance' ? 2 : kind === 'pump' ? 3 : 4;
}
