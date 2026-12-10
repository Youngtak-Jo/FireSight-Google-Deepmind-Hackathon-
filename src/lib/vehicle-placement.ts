/**
 * 차량 배치 위치(차량 부서) 검토 엔진
 *
 * 목표: 화재진압·구조·구급에 유리하면서, 관계없는 시민의 보행·차량 통행은 최대한 보장하는 위치.
 * 사람이 정한 배치 위치를 근거와 함께 점검하고, 들어가지 못하거나 넘치는 차량은 자원대기소를 제안한다. 최종 판단은 현장지휘관.
 *
 * 근거
 *  - 재난현장 표준작전절차 SOP 200 3.1.1.1: 선착대는 화염·폭발·낙하물 피해가 없는 곳, 후착대 배치 공간 고려
 *  - SOP 200 3.1.1.2~3: 선착대 물탱크차는 펌프차 급수 후 소화전 점령 / 수원 확보 곤란 시 물탱크차 순환 보수
 *  - SOP 200 3.1.2.1: 후착대는 회차 가능한 곳, 소화전 인근, 선착대 퇴각로·특수차 진입에 장애 없는 곳
 *  - SOP 200 2.2: 출동 중 예비 소방용수 2개소 이상 선정
 *  - SOP 205 3.5: 붕괴 우려 시 건물 높이만큼 거리 밖으로 / SOP 209 1.1: 굴절·고가사다리차는 전선·간판·경사 확인
 *  - SOP 213 2.2: 소형 소방차가 먼저 진입하되 굴절·사다리차 배치 공간 확보 / SOP 233 1.1: 진입로 협소 시장
 *  - 도로명주소법 시행령 제3조: 대로(폭 40m↑ 또는 왕복 8차로↑) · 로(12~40m 또는 왕복 2~7차로) · 길(그 외)
 *  - 서울시 주차구획 정비 기준: 소방차 통행로 폭 3m 확보
 *  - 도로교통법 제32조: 소방용수시설 5m 이내 주정차 금지 / 소방기본법 제25조: 소방활동 방해 차량 강제처분
 *  - 자동차 및 자동차부품의 성능과 기준에 관한 규칙 제9조: 최소회전반경(바깥쪽 앞바퀴 자국 중심선) 12m 이하
 *  - 회전 진입: 일반 제원(축거·앞 오버행·차폭·최소회전반경)으로 차체가 쓸고 지나가는 폭을 계산해
 *    진입 도로와 골목 폭, 모서리에 닿는지를 함께 본다 (단일 차체 정상 선회 모형, 좌우 여유 0.3m)
 */
import type { ResponseUnit, ResponseUnitKind } from './incident-engine.ts';

export type RoadClass = '대로' | '로' | '길' | '광장' | '미상';
export type Side = 'north' | 'east' | 'south' | 'west';
export type WidthSource = 'field' | 'lanes' | 'road_class_min';
export type PedestrianLevel = '여유' | '보통' | '약간 붐빔' | '붐빔';

export interface RoadInfo {
  name: string;
  roadClass?: RoadClass;
  /** 현장·지도에서 확인한 도로 폭(m) */
  widthM?: number;
  /** 편도 차로 수 */
  lanesEachWay?: number;
  oneWay?: boolean;
  sidewalk?: boolean;
  busStopNear?: boolean;
  crosswalkNear?: boolean;
  intersectionNear?: boolean;
  overheadWires?: boolean;
  deadEnd?: boolean;
  /** 한쪽에 주차 차량이 늘어서 있음 (유효 폭 2m 감소) */
  parkedOneSide?: boolean;
  /** 화재 현장 통제선 안쪽 길 — 일반 시민 통행은 이미 통제됨 (주민 대피 동선만 유지) */
  insideCordon?: boolean;
}

export interface StagingSite {
  road: RoadInfo;
  side: Side;
  /** 건물 외벽까지 거리(m) */
  distanceToBuildingM: number;
  /** 진입구(또는 의료소·지휘 대상)까지 걸어서 거리(m) */
  toEntranceM: number;
  /** 연석을 따라 세울 수 있는 길이(m) */
  curbLengthM: number;
  turnaround: boolean;
  /** 이 도로로 꺾어 들어오는 길 (회전 진입 검토) */
  approach?: TurnApproach;
  note?: string;
}

export interface TurnApproach {
  fromRoad: string;
  /** 진입하기 전 도로의 폭(m). 모르면 도로 등급 최솟값 */
  fromWidthM?: number;
  fromLanesEachWay?: number;
  /** 꺾는 각도 (기본 90도) */
  turnDeg?: number;
  /** 모서리 둥글기 반지름(m). 담장·건물 모서리면 0 */
  cornerRadiusM?: number;
}

export interface TurnCheck {
  kind: ResponseUnitKind;
  label: string;
  ok: boolean;
  /** 꺾어 들어가려면 필요한 골목 폭(m), 진입 도로 폭이 충분할 때 기준 */
  needM: number;
  availM: number;
  /** 가능할 때 쓰는 회전 반지름(m) */
  radiusM?: number;
}

export interface HydrantPoint {
  id: string;
  lat: number;
  lng: number;
  kind: '지상식' | '지하식' | '급수탑' | '저수조' | '비상소화장치' | '미상';
  usable: boolean | null;
  detail?: string;
  center?: string;
}

export interface HydrantState {
  status: 'ok' | 'not_loaded' | 'error';
  source: string;
  basisDate?: string;
  items: HydrantPoint[];
  message?: string;
}

export interface SiteContext {
  buildingHeightM: number;
  fireAboveGround: boolean;
  /** 바람이 불어오는 방향(도, 0=북) */
  windFromDeg: number | null;
  /** 연기가 나오는 쪽(배기측) */
  exhaustSides: Side[];
  pedestrianLevel: PedestrianLevel | null;
  hydrants: HydrantPoint[];
}

export interface HydrantLink {
  hydrantId: string;
  kind: HydrantPoint['kind'];
  distanceM: number;
  hoses: number;
  detail?: string;
  assignedTo?: string;
}

export type Verdict = '적합' | '조건부' | '부적합';

export interface PlacementAssessment {
  verdict: Verdict;
  score: number;
  roadClass: RoadClass;
  /** 도로 전체 폭 */
  roadWidthM: number;
  /** 주차 차량을 뺀 쓸 수 있는 폭 */
  widthM: number;
  widthSource: WidthSource;
  capacity: number;
  /** 차종별 회전 진입 가능 여부 */
  turnChecks: TurnCheck[];
  /** 남는 연석 길이에 펌프차 크기 차량이 더 설 수 있는 대수 */
  spareSlots: number;
  passageLeftM: number;
  keepsPassage: boolean;
  lanesBlocked: number;
  lanesTotal: number | null;
  trafficImpact: '낮음' | '보통' | '높음';
  trafficControl: string;
  pedestrianControl: string;
  hydrants: HydrantLink[];
  waterSupply: string;
  overflow: string[];
  reasons: string[];
  warnings: string[];
  basis: string[];
}

/**
 * 일반적인 소방차 제원(가정). 실제 차량 제원으로 바꿔 쓸 수 있다.
 * minTurnRadiusM: 바깥쪽 앞바퀴 기준 최소회전반경 (법정 상한 12m)
 */
export interface VehicleSpec {
  lengthM: number;
  widthM: number;
  wheelbaseM: number;
  frontOverhangM: number;
  minTurnRadiusM: number;
  label: string;
  /** 아웃트리거 전개 폭 (사다리차) */
  deployWidthM?: number;
  /** 차체 높이 (경광등 제외) — 높이 제한 확인용 */
  heightM?: number;
  /** 경광등·지붕 장비 포함 높이 — 지하차도·지하주차장 진입 확인용 */
  heightWithLightsM?: number;
}

export const VEHICLE_SPECS: Record<ResponseUnitKind | 'aerial', VehicleSpec> = {
  pump: { lengthM: 7.5, widthM: 2.5, wheelbaseM: 3.9, frontOverhangM: 1.3, minTurnRadiusM: 7.5, label: '펌프차' },
  tanker: { lengthM: 8.5, widthM: 2.5, wheelbaseM: 4.6, frontOverhangM: 1.4, minTurnRadiusM: 8.5, label: '물탱크차' },
  rescue: { lengthM: 8.5, widthM: 2.5, wheelbaseM: 4.6, frontOverhangM: 1.4, minTurnRadiusM: 8.5, label: '구조공작차' },
  ambulance: { lengthM: 6.0, widthM: 2.1, wheelbaseM: 3.7, frontOverhangM: 0.9, minTurnRadiusM: 6.5, label: '구급차' },
  // 지휘차: 서울소방 현장지휘차 = 현대 카운티 단축 (6인승 지휘 구성, 사진 속 은평10 차량 기준)
  //  - 현대자동차 공식 제원: 전장 6,375 · 전폭 2,035 · 전고 2,795 · 축거 3,350 · 앞 오버행 1,220mm
  //  - 최소회전반경 6.2m: 같은 축거(3,350mm)인 e-카운티 표준형(단축) 제원값 (장축은 7.4m)
  //  - 경광등 포함 높이 약 2.9m: 차체 2,795 + 경광등 지지대 50~70 + 경광등 35mm 이하
  //    (소방 중형지휘차 규격 예: 전고 3,100mm 이하 — 경남소방 2025)
  command: {
    lengthM: 6.375,
    widthM: 2.035,
    wheelbaseM: 3.35,
    frontOverhangM: 1.22,
    minTurnRadiusM: 6.2,
    heightM: 2.8,
    heightWithLightsM: 2.9,
    label: '지휘차 (현대 카운티 단축)',
  },
  investigation: { lengthM: 5.3, widthM: 1.9, wheelbaseM: 3.1, frontOverhangM: 0.9, minTurnRadiusM: 6.0, label: '화재조사차' },
  aerial: { lengthM: 11.5, widthM: 2.5, wheelbaseM: 5.8, frontOverhangM: 1.6, minTurnRadiusM: 11.0, label: '굴절·고가사다리차', deployWidthM: 5.5 },
};

/** 좌우 운전 여유 */
export const TURN_MARGIN_M = 0.3;
/** 한쪽 주차 차량이 차지하는 폭 */
export const PARKED_CAR_WIDTH_M = 2.0;

/**
 * 반지름 R(바깥쪽 앞바퀴)로 돌 때 차체가 쓸고 지나가는 원
 * 뒤축 연장선 위 회전 중심 기준: 바깥 뒷바퀴 Rr = √(R² − 축거²), 안쪽 차체 Ri = Rr − 차폭,
 * 바깥 앞 모서리 Ro = √((축거+앞오버행)² + Rr²)
 */
export function sweptCircle(spec: VehicleSpec, radiusM = spec.minTurnRadiusM) {
  const R = Math.max(radiusM, spec.minTurnRadiusM);
  const Rr = Math.sqrt(R * R - spec.wheelbaseM ** 2);
  const inner = Rr - spec.widthM - TURN_MARGIN_M;
  const outer = Math.sqrt((spec.wheelbaseM + spec.frontOverhangM) ** 2 + Rr * Rr) + TURN_MARGIN_M;
  return { inner, outer, sweptWidth: outer - inner };
}

/**
 * 폭 W1 도로에서 폭 W2 골목으로 90° 꺾어 들어갈 수 있는지.
 * 진입 도로 바깥쪽 가장자리를 y=0, 골목 바깥쪽 가장자리를 x=W2, 안쪽 모서리를 (0,W1)로 두고
 * 회전 중심 C를 고른다: 바깥 원은 두 도로 바깥 가장자리 안에, 안쪽 모서리(둥글기 rc)는 안쪽 원 안에.
 * 큰 반지름으로 크게 돌면 쓸고 지나가는 폭이 줄어드므로 최소회전반경부터 넓혀 가며 찾는다.
 */
export function canTurnInto(
  spec: VehicleSpec,
  fromWidthM: number,
  toWidthM: number,
  cornerRadiusM = 0
): { ok: boolean; radiusM?: number; needM: number } {
  let best = Infinity;
  for (let R = spec.minTurnRadiusM; R <= spec.minTurnRadiusM + 30; R += 0.25) {
    const { inner, outer, sweptWidth } = sweptCircle(spec, R);
    best = Math.min(best, sweptWidth);
    if (inner <= 0) continue;
    // 바깥 원 조건: cy ≥ outer, cx ≤ W2 − outer / 직진 구간 조건: cy ≤ W1 + inner, cx ≥ −inner
    const cxMax = toWidthM - outer;
    const cyMin = outer;
    if (cxMax < -inner || cyMin > fromWidthM + inner) continue;
    // 모서리에서 가장 멀어지도록 C를 오른쪽 아래(cx 최대, cy 최소)에 둔다
    const cx = cxMax;
    const cy = cyMin;
    let cornerOk = true;
    if (cx < 0 && cy > fromWidthM) {
      const rc = Math.max(0, cornerRadiusM);
      const far = Math.hypot(cx - -rc, cy - (fromWidthM + rc)) + rc;
      cornerOk = far <= inner;
    }
    if (cornerOk) return { ok: true, radiusM: Math.round(R * 4) / 4, needM: Math.round(sweptWidth * 10) / 10 };
  }
  return { ok: false, needM: Math.round(best * 10) / 10 };
}

/** 주어진 진입 도로 폭에서 골목으로 꺾어 들어가는 데 필요한 최소 골목 폭 (15 = 사실상 불가) */
export function minAlleyWidthFor(spec: VehicleSpec, fromWidthM: number, cornerRadiusM = 0): number {
  for (let w = 2.5; w <= 15; w += 0.1) {
    if (canTurnInto(spec, fromWidthM, w, cornerRadiusM).ok) return Math.round(w * 10) / 10;
  }
  return 15;
}

export const PASSAGE_MIN_M = 3; // 서울시: 소방차 통행로 폭 3m
export const LANE_WIDTH_M = 3.25;
export const HOSE_LENGTH_M = 15; // 소방호스 1본(가정)
const GAP_M = 1.5;

export function haversine(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const R = 6371000;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

/** 도로명 끝말로 등급 추정 (도로명주소법 시행령 제3조). '…87길', '…번길' → 길 */
export function classifyRoadName(name: string): RoadClass {
  const n = name.replace(/\s/g, '');
  if (/광장$/.test(n)) return '광장';
  if (/길$/.test(n)) return '길';
  if (/대로$/.test(n)) return '대로';
  if (/로$/.test(n)) return '로';
  return '미상';
}

const CLASS_MIN_WIDTH: Record<RoadClass, number> = { 대로: 40, 로: 12, 길: 4, 광장: 12, 미상: 4 };
const CLASS_DEFAULT_LANES: Record<RoadClass, number | null> = { 대로: 4, 로: 2, 길: null, 광장: null, 미상: null };

export function roadWidth(road: RoadInfo): { widthM: number; source: WidthSource; roadClass: RoadClass } {
  let roadClass = road.roadClass ?? classifyRoadName(road.name);
  // 이름은 '로'라도 왕복 8차로·폭 40m 이상이면 규모상 대로로 본다 (예: 테헤란로)
  if (roadClass === '로' && ((road.lanesEachWay ?? 0) * (road.oneWay ? 1 : 2) >= 8 || (road.widthM ?? 0) >= 40)) roadClass = '대로';
  if (typeof road.widthM === 'number' && road.widthM > 0) return { widthM: road.widthM, source: 'field', roadClass };
  if (road.lanesEachWay) {
    const lanes = road.lanesEachWay * (road.oneWay ? 1 : 2);
    return { widthM: Math.round(lanes * LANE_WIDTH_M * 10) / 10, source: 'lanes', roadClass };
  }
  // 폭을 모르면 등급의 최솟값으로 보수적으로 본다 (길은 4m 가정)
  return { widthM: CLASS_MIN_WIDTH[roadClass], source: 'road_class_min', roadClass };
}

function sideBearing(side: Side): number {
  return { north: 0, east: 90, south: 180, west: 270 }[side];
}

function angleDiff(a: number, b: number): number {
  const d = Math.abs(((a - b) % 360) + 360) % 360;
  return d > 180 ? 360 - d : d;
}

/** 이 면이 바람 아래쪽(연기가 가는 쪽)인지 */
export function isDownwind(side: Side, windFromDeg: number | null): boolean {
  if (windFromDeg == null) return false;
  return angleDiff(sideBearing(side), (windFromDeg + 180) % 360) <= 60;
}

export function isUpwind(side: Side, windFromDeg: number | null): boolean {
  if (windFromDeg == null) return false;
  return angleDiff(sideBearing(side), windFromDeg) <= 60;
}

function arrivalOrder(a: ResponseUnit, b: ResponseUnit): number {
  return (a.routeDurationSeconds ?? 9e9) - (b.routeDurationSeconds ?? 9e9);
}

/** 연석 길이에 몇 대가 일렬로 서는지 */
export function curbCapacity(curbLengthM: number, units: ResponseUnit[]): number {
  return curbFit(curbLengthM, units).count;
}

function curbFit(curbLengthM: number, units: ResponseUnit[]): { count: number; usedM: number } {
  let used = 0;
  let n = 0;
  for (const u of [...units].sort(arrivalOrder)) {
    const need = VEHICLE_SPECS[u.kind].lengthM + (n > 0 ? GAP_M : 0);
    if (used + need > curbLengthM) break;
    used += need;
    n += 1;
  }
  return { count: n, usedM: used };
}

export function nearestHydrants(
  point: { lat: number; lng: number },
  hydrants: HydrantPoint[],
  limit = 3,
  maxM = 200
): HydrantLink[] {
  return hydrants
    .filter((h) => h.usable !== false)
    .map((h) => ({ h, d: haversine(point, h) }))
    .filter((x) => x.d <= maxM)
    .sort((a, b) => a.d - b.d)
    .slice(0, limit)
    .map(({ h, d }) => ({
      hydrantId: h.id,
      kind: h.kind,
      distanceM: Math.round(d),
      hoses: Math.max(1, Math.ceil(d / HOSE_LENGTH_M)),
      detail: h.detail,
    }));
}

export interface AssessInput {
  site: StagingSite;
  coordinates: { lat: number; lng: number };
  units: ResponseUnit[];
  kind: 'truck_staging' | 'medical_post';
  isCommandPost?: boolean;
}

export function assessPlacement(input: AssessInput, ctx: SiteContext): PlacementAssessment {
  const { site, units } = input;
  const reasons: string[] = [];
  const warnings: string[] = [];
  const basis = new Set<string>();
  const { widthM: roadW, source: widthSource, roadClass } = roadWidth(site.road);
  // 한쪽 주차 차량이 있으면 실제로 쓸 수 있는 폭이 그만큼 줄어든다
  const widthM = Math.max(0, Math.round((roadW - (site.road.parkedOneSide ? PARKED_CAR_WIDTH_M : 0)) * 10) / 10);
  if (site.road.parkedOneSide) {
    warnings.push(`한쪽 주차 차량 — 쓸 수 있는 폭 ${widthM}m (견인·강제처분 검토, 소방기본법 제25조)`);
    basis.add('소방기본법 제25조 (강제처분)');
  }
  const all = [...units].sort(arrivalOrder);

  // 0) 회전 진입: 진입 도로에서 이 도로로 꺾어 들어갈 수 있는 차종인지 (일반 제원)
  const turnChecks: TurnCheck[] = [];
  const blocked: string[] = [];
  if (site.approach) {
    const from = roadWidth({
      name: site.approach.fromRoad,
      widthM: site.approach.fromWidthM,
      lanesEachWay: site.approach.fromLanesEachWay,
    }).widthM;
    for (const kind of [...new Set(all.map((u) => u.kind))]) {
      const spec = VEHICLE_SPECS[kind];
      const r = canTurnInto(spec, from, widthM, site.approach.cornerRadiusM ?? 0);
      const needM = minAlleyWidthFor(spec, from, site.approach.cornerRadiusM ?? 0);
      turnChecks.push({ kind, label: spec.label, ok: r.ok, needM, availM: widthM, radiusM: r.radiusM });
      if (!r.ok) blocked.push(...all.filter((u) => u.kind === kind).map((u) => u.callSign));
    }
    basis.add('자동차 성능기준 규칙 제9조 (최소회전반경)');
    const bad = turnChecks.filter((t) => !t.ok);
    if (bad.length) {
      warnings.push(
        `${site.approach.fromRoad}에서 꺾어 들어가기 어려움: ${bad
          .map((t) => `${t.label}(필요 폭 ${t.needM >= 15 ? '15m 이상' : `${t.needM}m`})`)
          .join(', ')} — 현재 폭 ${widthM}m. 해당 차량은 ${site.approach.fromRoad}에 세우고 수관 연장`
      );
    } else if (turnChecks.length) {
      reasons.push(`${site.approach.fromRoad}에서 회전 진입 가능 (${turnChecks.map((t) => `${t.label} ${t.needM}m`).join(', ')})`);
    }
  }
  const sorted = all.filter((u) => !blocked.includes(u.callSign));

  // 1) 공간: 몇 대가 서는지, 다른 차가 지나갈 3m가 남는지
  const fit = curbFit(site.curbLengthM, sorted);
  const capacity = fit.count;
  const spareSlots = Math.max(0, Math.floor((site.curbLengthM - fit.usedM - (fit.count ? GAP_M : 0)) / (VEHICLE_SPECS.pump.lengthM + GAP_M)));
  const parkedWidth = sorted.length ? Math.max(...sorted.map((u) => VEHICLE_SPECS[u.kind].widthM)) : 0;
  const workSpace = sorted.some((u) => u.kind === 'pump' || u.kind === 'tanker') ? 1.0 : 0.5;
  const passageLeftM = Math.round((widthM - parkedWidth - workSpace) * 10) / 10;
  const keepsPassage = passageLeftM >= PASSAGE_MIN_M;
  const overflow = [...blocked, ...sorted.slice(capacity).map((u) => u.callSign)];

  const widthNote =
    widthSource === 'field'
      ? `도로 폭 ${widthM}m (현장 확인)`
      : widthSource === 'lanes'
        ? `도로 폭 약 ${widthM}m (차로 수로 추정)`
        : `도로 폭 미확인 — '${roadClass}' 등급 최솟값 ${widthM}m로 보수적 가정`;
  void widthNote; // 도로·폭 정보는 roadClass·widthM·widthSource 필드로 보여 준다
  basis.add('도로명주소법 시행령 제3조(대로·로·길)');

  if (!keepsPassage) {
    warnings.push(
      `차를 세우면 남는 폭 ${Math.max(0, passageLeftM)}m — 후착대·특수차 통로 ${PASSAGE_MIN_M}m 확보 불가`
    );
    basis.add('서울시 소방차 통행로 폭 3m');
    basis.add('SOP 200 3.1.2.1 (선착대 퇴각로·특수차 진입로)');
  } else {
    reasons.push(`세운 뒤에도 통로 ${passageLeftM}m 남음 — 후착대 진입 가능`);
  }
  const curbOverflow = sorted.slice(capacity).map((u) => u.callSign);
  if (curbOverflow.length) {
    warnings.push(`연석 ${site.curbLengthM}m에 ${capacity}대까지 — 자원대기소로 보낼 차량: ${curbOverflow.join(', ')}`);
  }
  if (blocked.length) warnings.push(`회전 진입이 어려워 자원대기소로 보낼 차량: ${blocked.join(', ')}`);
  if (!site.turnaround) {
    warnings.push('회차 공간 없음 — 후진 진입·유도요원 배치, 퇴각로 유지');
    basis.add('SOP 200 3.1.2.1 (회차 가능한 장소)');
  }
  if (site.road.deadEnd) warnings.push('막다른 길 — 마지막 진입 차량이 퇴로를 막지 않도록');

  // 2) 시민 영향: 차로 통제, 보도 유지
  const lanesTotal =
    site.road.lanesEachWay != null
      ? site.road.lanesEachWay * (site.road.oneWay ? 1 : 2)
      : CLASS_DEFAULT_LANES[roadClass] != null
        ? CLASS_DEFAULT_LANES[roadClass]! * (site.road.oneWay ? 1 : 2)
        : null;
  // 작업 공간(측면 함·수관)은 보도 쪽으로 — 보도가 없으면 차도 쪽으로 더 차지한다
  const lanesBlocked = sorted.length
    ? Math.ceil((parkedWidth + (site.road.sidewalk ? 0.5 : workSpace)) / LANE_WIDTH_M)
    : 0;
  let trafficImpact: PlacementAssessment['trafficImpact'] = '낮음';
  let trafficControl: string;
  if (site.road.insideCordon) {
    trafficImpact = '낮음';
    trafficControl = keepsPassage
      ? `${site.road.name} 통제선 안 — 소방 차량만 통행, 주민 대피 동선 유지`
      : `${site.road.name} 통제선 안 — 이 뒤로 차량 진입 불가, 주민 대피는 걸어서 유지`;
  } else if (roadClass === '길' || lanesTotal == null) {
    trafficImpact = keepsPassage ? '보통' : '높음';
    trafficControl = keepsPassage
      ? `${site.road.name} 한쪽 차로만 사용 — 일반 차량 서행 통과 가능`
      : `${site.road.name} 구간 일반 차량 진입 통제 — 앞뒤 교차로에서 우회 안내 (경찰 협조)`;
  } else {
    const perDir = site.road.oneWay ? lanesTotal : lanesTotal / 2;
    const ratio = lanesBlocked / perDir;
    trafficImpact = ratio >= 1 ? '높음' : ratio >= 0.5 ? '보통' : '낮음';
    trafficControl =
      ratio >= 1
        ? `${site.road.name} 한 방향 전면 통제 필요 — 경찰 교통 통제 요청`
        : `${site.road.name} 바깥 ${lanesBlocked}개 차로만 통제 · 나머지 ${perDir - lanesBlocked}개 차로 통행 유지`;
  }
  if (site.road.busStopNear) {
    warnings.push('버스 정류장 인접 — 정류장 앞은 비우거나 정류장 임시 이전 요청');
    if (trafficImpact === '낮음') trafficImpact = '보통';
  }
  if (site.road.intersectionNear) reasons.push('교차로 인접 — 교차로 안쪽은 비워 다른 방향 통행 유지');

  let pedestrianControl: string;
  if (site.road.sidewalk) {
    pedestrianControl = '보도는 그대로 — 수관이 보도를 가로지르는 곳만 안전선·안내 요원';
  } else {
    pedestrianControl = '보도 없음 — 보행자가 차도로 다니므로 우회로 안내·통제선 설치';
    warnings.push('보도 없는 길 — 보행자와 소방 활동 공간이 겹침');
  }
  if (site.road.crosswalkNear) pedestrianControl += ' · 횡단보도는 막지 않기';
  if (ctx.pedestrianLevel === '붐빔' || ctx.pedestrianLevel === '약간 붐빔') {
    warnings.push(`주변 인파 '${ctx.pedestrianLevel}' (서울 실시간 도시데이터) — 통제선·경찰 인력 먼저 요청`);
  }

  // 3) 소방용수: 가까운 소화전과 호스 본수
  const hydrants = nearestHydrants(input.coordinates, ctx.hydrants);
  let waterSupply: string;
  const hasPump = sorted.some((u) => u.kind === 'pump');
  const needsWater = sorted.some((u) => u.kind === 'pump' || u.kind === 'tanker' || u.kind === 'rescue');
  if (!needsWater) {
    waterSupply = '급수 필요 없음 (구급·지휘 차량 위치)';
  } else if (!ctx.hydrants.length) {
    waterSupply = '소화전 자료 미연결 — 출동 중 예비 소방용수 2개소 이상 직접 확인 (SOP 200 2.2)';
    basis.add('SOP 200 2.2');
  } else if (!hydrants.length) {
    waterSupply = '200m 안에 사용 가능한 소화전 없음 — 물탱크차 순환 보수 준비 (SOP 200 3.1.1.3)';
    if (hasPump) warnings.push('수원 확보 곤란 — 물탱크차 순환 보수');
    basis.add('SOP 200 3.1.1.3');
  } else {
    const h = hydrants[0];
    waterSupply =
      h.distanceM <= HOSE_LENGTH_M
        ? `${h.kind} 소화전 ${h.distanceM}m — 바로 연결 (호스 ${h.hoses}본)`
        : `${h.kind} 소화전 ${h.distanceM}m — 호스 약 ${h.hoses}본 연장`;
    if (hasPump && h.distanceM > 4 * HOSE_LENGTH_M) warnings.push(`가장 가까운 소화전까지 ${h.distanceM}m — 중계 또는 물탱크차 보수 검토`);
    if (hydrants.length >= 2) reasons.push(`예비 소화전 ${hydrants.length - 1}개 (${hydrants.slice(1).map((x) => `${x.distanceM}m`).join(', ')})`);
    reasons.push('소화전 5m 이내는 다른 차가 막지 않도록 비워 둠 (도로교통법 제32조)');
    basis.add('SOP 200 3.1.1.2 · 3.1.2.2 (소화전 점령)');
    basis.add('도로교통법 제32조 (소방용수시설 5m)');
  }

  // 4) 안전: 배기측·바람 아래·붕괴 거리·전선
  if (ctx.exhaustSides.includes(site.side)) {
    warnings.push('배기측(연기 나오는 쪽) — 진입·장시간 대기 피함');
    basis.add('SOP 216 2.9 (급기측 진입)');
  }
  if (isDownwind(site.side, ctx.windFromDeg)) {
    warnings.push('바람 아래쪽 — 연기 영향, 지휘소·의료소로는 부적합');
  } else if (isUpwind(site.side, ctx.windFromDeg)) {
    reasons.push('바람 불어오는 쪽 — 연기 영향 적음');
  }
  if (ctx.fireAboveGround && site.distanceToBuildingM < ctx.buildingHeightM) {
    warnings.push(`건물 높이 ${ctx.buildingHeightM}m 안쪽(${site.distanceToBuildingM}m) — 붕괴·낙하물 범위`);
    basis.add('SOP 205 3.5 · SOP 200 3.1.1.1');
  }
  if (site.road.overheadWires) {
    warnings.push('머리 위 전선·간판 — 굴절·고가사다리차 전개 제한');
    basis.add('SOP 209 1.1');
  }

  // 5) 임무별 이점
  const attack = sorted.some((u) => u.kind === 'pump' || u.kind === 'rescue');
  if (attack) {
    reasons.push(`진입구까지 ${site.toEntranceM}m${site.toEntranceM <= 2 * HOSE_LENGTH_M ? ' — 호스 2본 이내' : ''}`);
  }
  if (input.kind === 'medical_post' || sorted.some((u) => u.kind === 'ambulance')) {
    if (!site.turnaround || !keepsPassage) warnings.push('구급차 출구가 막힐 수 있음 — 이송로 따로 확보');
    else reasons.push('구급차 출입·이송로 확보 가능');
  }

  // 점수: 100에서 감점
  let score = 100;
  if (!keepsPassage) score -= 25;
  score -= overflow.length * 8;
  if (blocked.length) score -= 10;
  if (!site.turnaround) score -= 8;
  score -= trafficImpact === '높음' ? 15 : trafficImpact === '보통' ? 7 : 0;
  if (!site.road.sidewalk) score -= 8;
  if (ctx.exhaustSides.includes(site.side)) score -= input.kind === 'medical_post' || input.isCommandPost ? 30 : 15;
  if (isDownwind(site.side, ctx.windFromDeg)) score -= input.kind === 'medical_post' || input.isCommandPost ? 25 : 8;
  if (hasPump && ctx.hydrants.length && (!hydrants.length || hydrants[0].distanceM > 60)) score -= 12;
  if (widthSource === 'road_class_min') score -= 3;
  score = Math.max(0, Math.min(100, score));
  const verdict: Verdict = score >= 75 ? '적합' : score >= 50 ? '조건부' : '부적합';

  return {
    verdict,
    score,
    roadClass,
    roadWidthM: roadW,
    widthM,
    widthSource,
    capacity,
    spareSlots,
    turnChecks,
    passageLeftM,
    keepsPassage,
    lanesBlocked,
    lanesTotal,
    trafficImpact,
    trafficControl,
    pedestrianControl,
    hydrants,
    waterSupply,
    overflow,
    reasons,
    warnings,
    basis: [...basis],
  };
}

export interface ReviewTarget {
  id: string;
  label: string;
  type: 'truck_staging' | 'medical_post';
  coordinates: { lat: number; lng: number };
  units?: ResponseUnit[];
  site?: StagingSite;
}

/**
 * 모든 배치 위치를 검토하고 펌프차마다 소화전을 겹치지 않게 배정한다.
 * 들어가지 못하거나 넘치는 차량은 점수가 높고 자리가 남는 다른 배치 위치를 자원대기소로 제안한다.
 */
export function reviewPlacements(
  targets: ReviewTarget[],
  ctx: SiteContext
): Record<string, PlacementAssessment> {
  const out: Record<string, PlacementAssessment> = {};
  for (const t of targets) {
    if (!t.site) continue;
    out[t.id] = assessPlacement(
      { site: t.site, coordinates: t.coordinates, units: t.units ?? [], kind: t.type, isCommandPost: /지휘/.test(t.label) },
      ctx
    );
  }

  // 소화전 배정: 도착 순서대로 펌프차가 가장 가까운 빈 소화전 점령 (SOP 200 3.1.1.2, 3.1.2.2)
  const taken = new Set<string>();
  const pumps = targets
    .flatMap((t) => (t.units ?? []).filter((u) => u.kind === 'pump').map((u) => ({ t, u })))
    .sort((a, b) => arrivalOrder(a.u, b.u));
  for (const { t, u } of pumps) {
    const a = out[t.id];
    if (!a) continue;
    const pick = a.hydrants.find((h) => !taken.has(h.hydrantId));
    if (!pick) continue;
    taken.add(pick.hydrantId);
    pick.assignedTo = pick.assignedTo ? `${pick.assignedTo}, ${u.callSign}` : u.callSign;
  }

  // 들어가지 못하거나 넘치는 차량 → 자원대기소 제안
  for (const t of targets) {
    const a = out[t.id];
    if (!a || !a.overflow.length) continue;
    const alt = targets
      .filter((o) => o.id !== t.id && o.type === 'truck_staging' && out[o.id])
      .map((o) => ({ o, a: out[o.id], spare: out[o.id].spareSlots }))
      .filter((x) => x.spare > 0 && x.a.verdict !== '부적합' && !/지휘/.test(x.o.label))
      .sort((x, y) => y.a.score - x.a.score || haversine(t.coordinates, x.o.coordinates) - haversine(t.coordinates, y.o.coordinates))[0];
    a.warnings.push(
      alt
        ? `자원대기소 제안: ${alt.o.label.split('—')[0].trim()} (${alt.a.roadClass}, 여유 ${alt.spare}대) — 필요할 때 투입, 호스는 진입구까지 연장`
        : '자원대기소 제안: 가까운 큰길 가장자리 — 필요할 때 투입, 호스 연장'
    );
  }
  return out;
}

export function placementSummaryMarkdown(
  targets: ReviewTarget[],
  review: Record<string, PlacementAssessment>
): string {
  const rows = targets
    .filter((t) => review[t.id])
    .map((t) => {
      const a = review[t.id];
      const h = a.hydrants[0];
      return `| ${t.label.split('—')[0].trim()} | **${a.verdict}** (${a.score}) | ${a.roadClass} · ${a.keepsPassage ? `통로 ${a.passageLeftM}m` : '통로 없음'} | ${h ? `${h.distanceM}m · ${h.hoses}본` : '없음'} | ${a.trafficControl} |`;
    });
  return [
    '| 차량 배치 위치 | 판정 | 도로·통로 | 소화전 | 교통 통제 |',
    '| :--- | :--- | :--- | :--- | :--- |',
    ...rows,
  ].join('\n');
}
