/**
 * 대원 위치 추적 (개인 휴대전화) → 고립·부상·의식소실 대원 탐지 → 신속동료구조팀(RIT) 투입 안내
 *
 * 휴대전화로 할 수 있는 것과 한계
 *  - 건물 밖: GPS (보통 수 m). 지하·건물 안에서는 GPS가 거의 안 잡혀서 쓰지 않는다 (정확도 15 m 넘으면 버림).
 *  - 건물 안: 걸음 추정 항법(PDR) — 가속도계로 걸음을 세고, 방향 센서로 방향을 잡아 진입 지점부터 이어 그린다.
 *    휴대전화 PDR 오차는 연구에서 이동 거리의 약 3~5% (100 m 걸으면 약 3~5 m) — 여기서는 보수적으로 5%를 쓴다.
 *    철골·전기설비 근처에서는 나침반이 틀어지므로 8%로 키운다. 기어가기(걸음이 안 잡힘)는 위치를 못 옮기고 오차만 키운다.
 *  - 층: 웹 브라우저는 기압계를 못 읽어서 층은 진입 지점·대원 입력(층 버튼)·계단 도착 확인으로만 정한다.
 *  - 기준점 보정: 대원이 '계단 도착'을 누르면 도면의 계단 위치로 맞추고 오차를 2 m로 되돌린다 (랜드마크 보정).
 *
 * 위급 판단 (개인용 안전경보장치(PASS)와 같은 방식)
 *  - 30초 움직임 없음 → 예비 경보 (휴대폰이 울림, 흔들면 해제)
 *  - 45초 움직임 없음 → 경보 (지휘관 화면·RIT)
 *  - 충격(넘어짐) 뒤 10초 움직임 없음 → 쓰러짐 경보
 *  - MAYDAY 버튼 2초 길게 누름 → 즉시 경보 (SOP 204 3.2 개인용 안전경보장치 작동과 같은 뜻)
 *  - 20초 넘게 신호가 끊김 → 통신 두절 (마지막 위치 + 그 뒤 움직였을 수 있는 범위)
 *
 * [SOP] 소방청 「재난현장 표준작전절차」
 *  - SOP 100 4.6 신속동료구조팀(RIT) 구성·운영 (투입 대원 활동상황 모니터링, 고립 시 동료구출)
 *  - SOP 104 2.4 미확인 대원이 있으면 3차 전파와 동시에 RIT 투입
 *  - SOP 204 대원고립상황 대응절차 (2 탈출방향 결정, 3.2 안전경보장치, 4.1 고립 대원에 소방력 집중, 4.2 진입부터 현 위치까지 회상, 4.5 호스 따라 탈출)
 */
import type { IncidentState, SceneSpec, SceneRoom } from './incident-engine.ts';
import type { CommandAlert, AlertKind } from './scene-video.ts';

export type CrewStatus = 'standby' | 'active' | 'still_warning' | 'still_alarm' | 'fall' | 'mayday' | 'comm_lost' | 'exited';

export const CREW_STATUS_LABEL: Record<CrewStatus, string> = {
  standby: '진입 전',
  active: '활동 중',
  still_warning: '움직임 없음 (예비)',
  still_alarm: '움직임 없음 — 경보',
  fall: '쓰러짐',
  mayday: 'MAYDAY',
  comm_lost: '통신 두절',
  exited: '탈출 완료',
};

/** 위급한 순서 (작을수록 위급) */
const STATUS_RANK: Record<CrewStatus, number> = {
  mayday: 0,
  fall: 1,
  still_alarm: 2,
  comm_lost: 3,
  still_warning: 4,
  active: 5,
  standby: 6,
  exited: 7,
};

export const STILL_WARNING_MS = 30_000;
export const STILL_ALARM_MS = 45_000;
export const FALL_STILL_MS = 10_000;
export const COMM_LOST_MS = 20_000;
/** 휴대폰 PDR 오차율 (이동 거리 대비) — 연구값 3~5% 중 보수적으로 상한 */
export const PDR_ERROR_RATE = 0.05;
/** 철골·전기설비로 방향이 흔들릴 때 */
export const PDR_ERROR_RATE_DISTURBED = 0.08;
/** 걸음이 안 잡히는 움직임(기어가기·포복) 동안 위치를 모르는 채 움직였을 수 있는 속도 */
export const CRAWL_UNTRACKED_MPS = 0.4;
/** 통신이 끊긴 뒤 짙은 연기 속에서 움직였을 수 있는 속도 */
export const LOST_DRIFT_MPS = 0.3;
/** 건물 안 GPS는 이보다 나쁘면 버린다 */
export const GPS_MAX_ACCEPT_M = 15;
export const LANDMARK_ERROR_M = 2;
const TRAIL_MAX = 400;
const TRAIL_MIN_GAP_M = 1;

export interface CrewEntryPoint {
  id: string;
  label: string;
  floor: number;
  x: number;
  z: number;
  /** 진입 기준점 오차 (도면 계단 위치 ±2 m, 출입구 ±3 m) */
  errM: number;
  kind: 'stair' | 'gate' | 'manual';
}

export interface CrewTrailPoint {
  t: string;
  x: number;
  z: number;
  floor: number;
  errM: number;
  src: 'entry' | 'pdr' | 'gps' | 'landmark' | 'floor';
}

export interface TrackedCrew {
  id: string;
  /** 소속 차량 호출명 (삼성펌프) */
  unit: string;
  /** 임무 (관창수·관창보조·구조대원) */
  role: string;
  /** 이름 — 선택 (무전에서는 임무로 부른다) */
  name?: string;
  /** 같이 움직이는 짝 (진입조) */
  buddyId?: string;
  status: CrewStatus;
  entry?: CrewEntryPoint;
  enteredAt?: string;
  exitedAt?: string;
  x: number;
  z: number;
  floor: number;
  /** 지금 위치의 오차 반경 (m) */
  errM: number;
  floorBasis: 'entry' | 'manual' | 'stair' | 'unknown';
  distanceM: number;
  steps: number;
  crawlSec: number;
  headingSource: 'fused' | 'compass' | 'unknown';
  headingDisturbed?: boolean;
  trail: CrewTrailPoint[];
  registeredAt: string;
  lastHeartbeatAt: string;
  lastMoveAt: string;
  fallAt?: string;
  maydayAt?: string;
  battery?: number;
  lastFix?: { kind: 'entry' | 'gps' | 'landmark'; at: string; errM: number; label: string };
  /** 오차 구성 (UI·설명용) */
  err: { entryM: number; pdrM: number; crawlM: number };
  demo?: boolean;
}

export interface CrewTrackingState {
  members: TrackedCrew[];
  updatedAt: string;
}

export interface CrewTelemetry {
  /** 휴대폰 시계 (ms) — 서버 시계와의 차이를 보정하는 데 쓴다 */
  at: number;
  steps?: Array<{ t: number; headingDeg: number; lengthM?: number }>;
  /** 걸음은 안 잡혔지만 움직인 시간 (초) — 기어가기 */
  crawlSec?: number;
  gps?: { lat: number; lng: number; accuracyM: number; t: number };
  /** 마지막으로 움직임이 감지된 휴대폰 시각 (ms) */
  lastMotionAt?: number;
  fall?: { t: number; peakG: number };
  battery?: number;
  headingSource?: 'fused' | 'compass' | 'unknown';
  headingDisturbed?: boolean;
  /** 층 버튼 (+1 / -1) 또는 직접 층 지정 */
  floorDelta?: number;
  floorSet?: number;
  /** '계단 도착' 버튼 → 가까운 계단 위치로 보정 */
  atStair?: boolean;
}

const iso = (ms: number) => new Date(ms).toISOString();
const ms = (s?: string) => (s ? Date.parse(s) : NaN);
const round1 = (v: number) => Math.round(v * 10) / 10;
export const floorLabel = (f: number) => (f < 0 ? `지하${-f}층` : `${f}층`);
const rad = (d: number) => (d * Math.PI) / 180;

/** 위경도 → 현장 좌표 (x 동쪽, z 남쪽 m, 건물 회전 반영). 원점 = 건물 대표 좌표 */
export function geoToLocal(lat: number, lng: number, origin: { lat: number; lng: number }, orientationDeg = 0): { x: number; z: number } {
  const east = (lng - origin.lng) * 111_320 * Math.cos(rad(origin.lat));
  const north = (lat - origin.lat) * 110_540;
  const d = Math.hypot(east, north);
  const rel = Math.atan2(east, north) - rad(orientationDeg);
  return { x: d * Math.sin(rel), z: -d * Math.cos(rel) };
}

/** 방위각(진북 기준, 시계 방향) 한 걸음 → 현장 좌표 이동량 */
export function stepVector(headingDeg: number, lengthM: number, orientationDeg = 0): { dx: number; dz: number } {
  const r = rad(headingDeg - orientationDeg);
  return { dx: lengthM * Math.sin(r), dz: -lengthM * Math.cos(r) };
}

const COMPASS8 = ['북', '북동', '동', '남동', '남', '남서', '서', '북서'];
/** 현장 좌표 이동 방향 → 8방위 (건물 회전 반영) */
export function compass8(dx: number, dz: number, orientationDeg = 0): string {
  const deg = ((Math.atan2(dx, -dz) * 180) / Math.PI + orientationDeg + 360) % 360;
  return COMPASS8[Math.round(deg / 45) % 8];
}

function roomsOn(scene: SceneSpec, floor: number): SceneRoom[] {
  return scene.floors.find((f) => f.level === floor)?.rooms ?? [];
}

function inRoom(r: SceneRoom, x: number, z: number, pad = 0) {
  return Math.abs(x - r.bounds.x) <= r.bounds.width / 2 + pad && Math.abs(z - r.bounds.z) <= r.bounds.depth / 2 + pad;
}

export function roomAt(scene: SceneSpec, floor: number, x: number, z: number): SceneRoom | null {
  const hits = roomsOn(scene, floor).filter((r) => inRoom(r, x, z));
  if (!hits.length) return null;
  // 겹치면 작은 방(구체적인 곳) 우선
  return hits.sort((a, b) => a.bounds.width * a.bounds.depth - b.bounds.width * b.bounds.depth)[0];
}

/** 오차 원과 겹치는 방들 (가까운 순) */
export function roomsWithin(scene: SceneSpec, floor: number, x: number, z: number, radius: number): SceneRoom[] {
  return roomsOn(scene, floor)
    .map((r) => {
      const dx = Math.max(0, Math.abs(x - r.bounds.x) - r.bounds.width / 2);
      const dz = Math.max(0, Math.abs(z - r.bounds.z) - r.bounds.depth / 2);
      return { r, d: Math.hypot(dx, dz) };
    })
    .filter((v) => v.d <= radius)
    .sort((a, b) => a.d - b.d)
    .map((v) => v.r);
}

/** 도면 밖으로 나간 추정 위치를 가장 가까운 공간 가장자리로 당긴다 (간단한 지도 맞춤) */
export function snapToPlan(scene: SceneSpec, floor: number, x: number, z: number): { x: number; z: number; snapped: boolean } {
  const rooms = roomsOn(scene, floor);
  if (!rooms.length || rooms.some((r) => inRoom(r, x, z))) return { x, z, snapped: false };
  let best = { x, z, d: Infinity };
  for (const r of rooms) {
    const cx = Math.min(r.bounds.x + r.bounds.width / 2, Math.max(r.bounds.x - r.bounds.width / 2, x));
    const cz = Math.min(r.bounds.z + r.bounds.depth / 2, Math.max(r.bounds.z - r.bounds.depth / 2, z));
    const d = Math.hypot(cx - x, cz - z);
    if (d < best.d) best = { x: cx, z: cz, d };
  }
  return { x: best.x, z: best.z, snapped: true };
}

/** 진입 지점 후보: 도면의 계단(층마다) + 지상 출입구 */
export function entryPointsFor(state: Pick<IncidentState, 'scene'>): CrewEntryPoint[] {
  const out: CrewEntryPoint[] = [];
  const levels = state.scene.floors.map((f) => f.level);
  for (const s of state.scene.stairs) {
    for (const lv of levels) {
      if (lv < s.fromFloor || lv > s.toFloor) continue;
      out.push({ id: `${s.id}@${lv}`, label: `${floorLabel(lv)} ${s.name}`, floor: lv, x: s.position.x, z: s.position.z, errM: LANDMARK_ERROR_M, kind: 'stair' });
    }
  }
  const ground = levels.filter((l) => l > 0).sort((a, b) => a - b)[0] ?? 1;
  for (const c of state.scene.stagingCandidates) {
    if (c.type !== 'truck_staging' || !/GATE|문|출입/.test(c.label)) continue;
    const [x, , z] = c.localPosition;
    // 출입구 좌표는 건물 바깥 차량 위치라서 건물 외곽선 안쪽으로 당긴다
    const hw = state.scene.dimensions.width / 2;
    const hd = state.scene.dimensions.depth / 2;
    out.push({
      id: `gate-${c.id}`,
      label: `${floorLabel(ground)} ${c.label.split('—')[0].trim()}`,
      floor: ground,
      x: Math.max(-hw, Math.min(hw, x)),
      z: Math.max(-hd, Math.min(hd, z)),
      errM: 3,
      kind: 'gate',
    });
  }
  return out;
}

export function newCrewTracking(now = Date.now()): CrewTrackingState {
  return { members: [], updatedAt: iso(now) };
}

export function registerCrew(
  tracking: CrewTrackingState,
  input: { id: string; unit: string; role: string; name?: string; buddyId?: string; demo?: boolean },
  now = Date.now()
): TrackedCrew {
  const existing = tracking.members.find((m) => m.id === input.id);
  if (existing) {
    Object.assign(existing, { unit: input.unit, role: input.role, name: input.name, buddyId: input.buddyId ?? existing.buddyId });
    existing.lastHeartbeatAt = iso(now);
    return existing;
  }
  const m: TrackedCrew = {
    id: input.id,
    unit: input.unit,
    role: input.role,
    name: input.name,
    buddyId: input.buddyId,
    status: 'standby',
    x: 0,
    z: 0,
    floor: 1,
    errM: 0,
    floorBasis: 'unknown',
    distanceM: 0,
    steps: 0,
    crawlSec: 0,
    headingSource: 'unknown',
    trail: [],
    registeredAt: iso(now),
    lastHeartbeatAt: iso(now),
    lastMoveAt: iso(now),
    err: { entryM: 0, pdrM: 0, crawlM: 0 },
    demo: input.demo,
  };
  tracking.members.push(m);
  tracking.updatedAt = iso(now);
  return m;
}

function pushTrail(m: TrackedCrew, src: CrewTrailPoint['src'], now: number, force = false) {
  const last = m.trail[m.trail.length - 1];
  if (!force && last && last.floor === m.floor && Math.hypot(last.x - m.x, last.z - m.z) < TRAIL_MIN_GAP_M) return;
  m.trail.push({ t: iso(now), x: round1(m.x), z: round1(m.z), floor: m.floor, errM: round1(m.errM), src });
  if (m.trail.length > TRAIL_MAX) m.trail.splice(1, m.trail.length - TRAIL_MAX); // 진입점(0번)은 남긴다
}

function recomputeErr(m: TrackedCrew) {
  m.errM = round1(m.err.entryM + m.err.pdrM + m.err.crawlM);
}

export function startEntry(m: TrackedCrew, entry: CrewEntryPoint, now = Date.now()) {
  m.entry = entry;
  m.enteredAt = iso(now);
  m.exitedAt = undefined;
  m.status = 'active';
  m.x = entry.x;
  m.z = entry.z;
  m.floor = entry.floor;
  m.floorBasis = 'entry';
  m.distanceM = 0;
  m.steps = 0;
  m.crawlSec = 0;
  m.err = { entryM: entry.errM, pdrM: 0, crawlM: 0 };
  recomputeErr(m);
  m.trail = [];
  m.fallAt = undefined;
  m.maydayAt = undefined;
  m.lastMoveAt = iso(now);
  m.lastHeartbeatAt = iso(now);
  m.lastFix = { kind: 'entry', at: iso(now), errM: entry.errM, label: entry.label };
  pushTrail(m, 'entry', now, true);
}

export function markExit(m: TrackedCrew, now = Date.now()) {
  m.status = 'exited';
  m.exitedAt = iso(now);
  m.lastHeartbeatAt = iso(now);
  m.maydayAt = undefined;
  m.fallAt = undefined;
}

export function markMayday(m: TrackedCrew, now = Date.now(), on = true) {
  m.maydayAt = on ? iso(now) : undefined;
  m.lastHeartbeatAt = iso(now);
}

/**
 * 휴대폰에서 온 센서 묶음 적용. 휴대폰 시계는 서버와 다를 수 있으니 (now - at) 만큼 옮겨서 쓴다.
 */
export function applyTelemetry(m: TrackedCrew, tel: CrewTelemetry, ctx: { scene: SceneSpec; origin?: { lat: number; lng: number }; now?: number }) {
  const now = ctx.now ?? Date.now();
  const offset = Number.isFinite(tel.at) ? now - tel.at : 0;
  const orient = ctx.scene.orientationDeg ?? 0;
  m.lastHeartbeatAt = iso(now);
  if (typeof tel.battery === 'number') m.battery = Math.max(0, Math.min(1, tel.battery));
  if (tel.headingSource) m.headingSource = tel.headingSource;
  if (typeof tel.headingDisturbed === 'boolean') m.headingDisturbed = tel.headingDisturbed;
  if (m.status === 'standby' || m.status === 'exited') return;

  // 층
  if (typeof tel.floorSet === 'number' && Number.isFinite(tel.floorSet)) {
    m.floor = Math.round(tel.floorSet);
    m.floorBasis = 'manual';
    pushTrail(m, 'floor', now, true);
  } else if (tel.floorDelta) {
    const levels = ctx.scene.floors.map((f) => f.level).sort((a, b) => a - b);
    const i = levels.indexOf(m.floor);
    const next = i >= 0 ? levels[Math.max(0, Math.min(levels.length - 1, i + Math.sign(tel.floorDelta)))] : m.floor + Math.sign(tel.floorDelta);
    m.floor = next;
    m.floorBasis = 'manual';
    pushTrail(m, 'floor', now, true);
  }

  // 걸음
  const rate = m.headingDisturbed || m.headingSource === 'compass' ? PDR_ERROR_RATE_DISTURBED : PDR_ERROR_RATE;
  for (const s of tel.steps ?? []) {
    if (!Number.isFinite(s.headingDeg)) continue;
    const len = Math.max(0.25, Math.min(1.1, s.lengthM ?? 0.6));
    const v = stepVector(s.headingDeg, len, orient);
    m.x += v.dx;
    m.z += v.dz;
    m.distanceM += len;
    m.steps += 1;
    m.err.pdrM += len * rate;
    const snap = snapToPlan(ctx.scene, m.floor, m.x, m.z);
    m.x = snap.x;
    m.z = snap.z;
    pushTrail(m, 'pdr', Number.isFinite(s.t) ? s.t + offset : now);
  }

  // 기어가기 — 위치는 못 옮기고 그만큼 오차를 키운다
  if (tel.crawlSec && tel.crawlSec > 0) {
    const sec = Math.min(tel.crawlSec, 60);
    m.crawlSec += sec;
    m.err.crawlM += sec * CRAWL_UNTRACKED_MPS;
  }
  recomputeErr(m);

  // GPS — 지금 추정보다 정확하고 15 m 이내일 때만 (건물 안·지하에서는 거의 안 들어옴)
  if (tel.gps && ctx.origin && Number.isFinite(tel.gps.lat) && Number.isFinite(tel.gps.lng)) {
    const acc = tel.gps.accuracyM;
    if (acc > 0 && acc <= GPS_MAX_ACCEPT_M && acc < m.errM) {
      const p = geoToLocal(tel.gps.lat, tel.gps.lng, ctx.origin, orient);
      m.x = p.x;
      m.z = p.z;
      m.err = { entryM: acc, pdrM: 0, crawlM: 0 };
      recomputeErr(m);
      m.lastFix = { kind: 'gps', at: iso(now), errM: acc, label: `GPS ±${Math.round(acc)} m` };
      pushTrail(m, 'gps', now, true);
    }
  }

  // 계단 도착 — 가까운 계단으로 보정
  if (tel.atStair) {
    const stairs = ctx.scene.stairs.filter((s) => s.fromFloor <= m.floor && s.toFloor >= m.floor);
    const near = stairs.map((s) => ({ s, d: Math.hypot(s.position.x - m.x, s.position.z - m.z) })).sort((a, b) => a.d - b.d)[0];
    if (near && near.d <= m.errM + 6) {
      m.x = near.s.position.x;
      m.z = near.s.position.z;
      m.err = { entryM: LANDMARK_ERROR_M, pdrM: 0, crawlM: 0 };
      recomputeErr(m);
      m.floorBasis = 'stair';
      m.lastFix = { kind: 'landmark', at: iso(now), errM: LANDMARK_ERROR_M, label: `${floorLabel(m.floor)} ${near.s.name}` };
      pushTrail(m, 'landmark', now, true);
    }
  }

  // 움직임
  if ((tel.steps?.length ?? 0) > 0 || (tel.crawlSec ?? 0) > 0) m.lastMoveAt = iso(now);
  if (typeof tel.lastMotionAt === 'number' && Number.isFinite(tel.lastMotionAt)) {
    const t = Math.min(now, tel.lastMotionAt + offset);
    if (t > ms(m.lastMoveAt)) m.lastMoveAt = iso(t);
  }
  if (tel.fall && tel.fall.peakG >= 2.5) m.fallAt = iso(Math.min(now, tel.fall.t + offset));
}

/** 지금 상태 판단 (서버가 1초마다 다시 계산) */
export function evaluateCrew(m: TrackedCrew, now = Date.now()): CrewStatus {
  if (m.status === 'standby' || m.status === 'exited') return m.status;
  if (m.maydayAt) return 'mayday';
  const still = now - ms(m.lastMoveAt);
  const fallAt = ms(m.fallAt);
  if (Number.isFinite(fallAt) && ms(m.lastMoveAt) <= fallAt + 1500 && now - fallAt >= FALL_STILL_MS) return 'fall';
  const silent = now - ms(m.lastHeartbeatAt);
  if (silent >= COMM_LOST_MS) return 'comm_lost';
  if (still >= STILL_ALARM_MS) return 'still_alarm';
  if (still >= STILL_WARNING_MS) return 'still_warning';
  return 'active';
}

export const isEmergency = (s: CrewStatus) => s === 'mayday' || s === 'fall' || s === 'still_alarm' || s === 'comm_lost';

/** 수색 반경: 위치 오차 + (통신 두절이면) 그 뒤 움직였을 수 있는 거리 */
export function searchRadius(m: TrackedCrew, now = Date.now()): { radiusM: number; driftM: number; silentSec: number } {
  const silentSec = Math.max(0, (now - ms(m.lastHeartbeatAt)) / 1000);
  const stillSec = Math.max(0, (now - ms(m.lastMoveAt)) / 1000);
  // 신호가 끊기기 직전까지 움직이고 있었으면, 끊긴 뒤에도 움직였을 수 있다
  const wasMoving = stillSec - silentSec < 10;
  const driftM = m.status === 'comm_lost' && wasMoving ? Math.min(30, silentSec * LOST_DRIFT_MPS) : 0;
  return { radiusM: round1(Math.max(1, m.errM + driftM)), driftM: round1(driftM), silentSec: Math.round(silentSec) };
}

/** 오차 설명 (지휘관·대원이 이해할 수 있게) */
export function errorBreakdown(m: TrackedCrew, now = Date.now()): Array<{ label: string; m: number; note: string }> {
  const out: Array<{ label: string; m: number; note: string }> = [];
  const fix = m.lastFix;
  if (fix?.kind === 'gps') out.push({ label: 'GPS', m: round1(m.err.entryM), note: '건물 밖에서 잡힌 GPS 정확도' });
  else if (fix)
    out.push({
      label: fix.kind === 'landmark' ? '계단 보정' : '진입 기준점',
      m: round1(m.err.entryM),
      note: `${fix.label} — 도면상 위치 기준`,
    });
  const since = m.trail.filter((p) => fix && ms(p.t) >= ms(fix.at));
  const dist = since.reduce((acc, p, i) => (i && p.floor === since[i - 1].floor ? acc + Math.hypot(p.x - since[i - 1].x, p.z - since[i - 1].z) : acc), 0);
  const rate = m.headingDisturbed || m.headingSource === 'compass' ? PDR_ERROR_RATE_DISTURBED : PDR_ERROR_RATE;
  if (m.err.pdrM > 0)
    out.push({
      label: '걸음 누적 오차',
      m: round1(m.err.pdrM),
      note: `보정 뒤 약 ${Math.round(dist)} m 이동 × ${Math.round(rate * 100)}%${rate > PDR_ERROR_RATE ? ' (방향 센서 흔들림)' : ''}`,
    });
  if (m.err.crawlM > 0) out.push({ label: '기어간 구간', m: round1(m.err.crawlM), note: `걸음이 안 잡힌 움직임 ${Math.round(m.crawlSec)}초 — 위치 미반영` });
  const sr = searchRadius(m, now);
  if (sr.driftM > 0) out.push({ label: '통신 두절 뒤 이동 가능', m: sr.driftM, note: `${sr.silentSec}초 × 0.3 m/s (짙은 연기 속 이동 속도)` });
  return out;
}

export interface RitPlan {
  memberId: string;
  status: CrewStatus;
  floor: number;
  x: number;
  z: number;
  radiusM: number;
  areaM2: number;
  roomName: string;
  nearbyRooms: string[];
  entryLabel: string;
  /** 대원이 걸어 들어간 길 (진입점 → 현재) = RIT 진입로. 대원이 지나간 곳이라 통과 가능성이 가장 높다 */
  route: Array<{ x: number; z: number; floor: number }>;
  routeLengthM: number;
  routeText: string[];
  /** 연기 속 전진 0.3~0.5 m/s 기준 도달 예상 (분) */
  etaMin: [number, number];
  ritUnit: string;
  radio: string;
  /** 고립 대원에게 직접 보낼 탈출 방향 무전 (SOP 204 2·4.2·4.5) */
  selfRescueRadio: string;
  fireNearby?: string;
  basis: string[];
}

function simplify(points: Array<{ x: number; z: number; floor: number }>, tol = 1.5) {
  if (points.length <= 2) return points;
  // 층이 바뀌는 점은 반드시 남긴다 (Douglas–Peucker 구간별)
  const out: typeof points = [];
  let start = 0;
  for (let i = 1; i <= points.length; i++) {
    if (i === points.length || points[i].floor !== points[start].floor) {
      out.push(...dp(points.slice(start, i), tol));
      start = i;
    }
  }
  return out;
}
function dp(pts: Array<{ x: number; z: number; floor: number }>, tol: number): typeof pts {
  if (pts.length <= 2) return pts;
  const a = pts[0];
  const b = pts[pts.length - 1];
  let idx = -1;
  let dmax = 0;
  const L = Math.hypot(b.x - a.x, b.z - a.z) || 1e-9;
  for (let i = 1; i < pts.length - 1; i++) {
    const d = Math.abs((b.x - a.x) * (a.z - pts[i].z) - (a.x - pts[i].x) * (b.z - a.z)) / L;
    if (d > dmax) {
      dmax = d;
      idx = i;
    }
  }
  if (dmax <= tol) return [a, b];
  return [...dp(pts.slice(0, idx + 1), tol).slice(0, -1), ...dp(pts.slice(idx), tol)];
}

/** RIT 지정 차량 (출동 편성에서 역할에 RIT가 있는 차량) */
export function ritUnitOf(state: Pick<IncidentState, 'scene'>): string {
  for (const c of state.scene.stagingCandidates) for (const u of c.units ?? []) if (/RIT|신속동료/.test(u.role)) return u.callSign;
  return '신속동료구조팀(RIT)';
}

export function commandCallSignOf(state: Pick<IncidentState, 'scene'>): string {
  for (const c of state.scene.stagingCandidates) for (const u of c.units ?? []) if (u.kind === 'command') return u.callSign;
  return '현장지휘대';
}

const shortRoom = (n: string) => n.replace(/\s*\(.*?\)/g, '').replace(/^지하\d층 |^\d층 /, '').trim();

export function ritPlan(state: Pick<IncidentState, 'scene'>, m: TrackedCrew, now = Date.now()): RitPlan {
  const scene = state.scene;
  const sr = searchRadius(m, now);
  const room = roomAt(scene, m.floor, m.x, m.z);
  const near = roomsWithin(scene, m.floor, m.x, m.z, sr.radiusM).filter((r) => r.id !== room?.id);
  const raw = [...m.trail.map((p) => ({ x: p.x, z: p.z, floor: p.floor }))];
  const lastT = raw[raw.length - 1];
  if (!lastT || Math.hypot(lastT.x - m.x, lastT.z - m.z) > 0.5 || lastT.floor !== m.floor) raw.push({ x: round1(m.x), z: round1(m.z), floor: m.floor });
  const route = simplify(raw);
  let len = 0;
  const legs: string[] = [];
  const orient = scene.orientationDeg ?? 0;
  for (let i = 1; i < route.length; i++) {
    const a = route[i - 1];
    const b = route[i];
    if (a.floor !== b.floor) {
      legs.push(`계단으로 ${floorLabel(b.floor)}`);
      continue;
    }
    const d = Math.hypot(b.x - a.x, b.z - a.z);
    if (d < 1) continue;
    len += d;
    const r = roomAt(scene, b.floor, b.x, b.z);
    legs.push(`${compass8(b.x - a.x, b.z - a.z, orient)}쪽 ${Math.round(d)} m${r ? ` (${shortRoom(r.name)})` : ''}`);
  }
  // 연기 속 RIT 전진 0.3~0.5 m/s + 장비 착용·진입 준비 1분
  const eta: [number, number] = [Math.round((len / 0.5 / 60 + 1) * 10) / 10, Math.round((len / 0.3 / 60 + 1) * 10) / 10];
  const fire = scene.fireZones.find((z) => z.floor === m.floor && z.hasFlames && Math.hypot(z.position[0] - m.x, z.position[2] - m.z) <= z.radiusMeters + sr.radiusM + 6);
  const ritUnit = ritUnitOf(state);
  const cmd = commandCallSignOf(state);
  const who = `${m.unit} ${m.role}${m.name ? ` ${m.name}` : ''}`;
  const what =
    m.status === 'mayday'
      ? 'MAYDAY 발신'
      : m.status === 'fall'
        ? '쓰러짐 감지 후 움직임 없음'
        : m.status === 'still_alarm'
          ? `${Math.round((now - ms(m.lastMoveAt)) / 1000)}초째 움직임 없음`
          : m.status === 'comm_lost'
            ? `${sr.silentSec}초째 신호 끊김`
            : '위치 확인';
  const place = room ? shortRoom(room.name) : '도면 밖 구역';
  const entryLabel = m.entry?.label ?? '진입 지점 미상';
  const routeShort = legs.slice(0, 4).join(', ');
  const radio =
    `${ritUnit}, 여기는 ${cmd}. 대원 위급 — ${who}, ${what}. ` +
    `위치 ${floorLabel(m.floor)} ${place} 부근, 오차 반경 약 ${Math.round(sr.radiusM)} m. ` +
    `진입로 ${entryLabel}에서 ${routeShort}${legs.length > 4 ? ' 이후 표시 경로' : ''}, 약 ${Math.round(len)} m. ` +
    `${fire ? `${shortRoom(fire.areaLabel)} 화점 인접 — 엄호 관창 확보. ` : ''}` +
    `RIT 즉시 투입, 진입 전 공기호흡기 잔량 확인. 이상.`;
  // 탈출 방향: 대원 위치에서 진입로 쪽 첫 구간
  let selfRescue = '';
  if (route.length >= 2) {
    const cur = route[route.length - 1];
    let k = route.length - 2;
    while (k > 0 && (route[k].floor !== cur.floor || Math.hypot(route[k].x - cur.x, route[k].z - cur.z) < 2)) k--;
    const back = route[k];
    const dBack = Math.hypot(back.x - cur.x, back.z - cur.z);
    selfRescue =
      `${m.unit} ${m.role}, 여기는 ${cmd}. 구조대 진입 중. 응답 가능하면 안전경보기 켜고 그 자리에서 대기하거나, ` +
      `들어온 길은 ${compass8(back.x - cur.x, back.z - cur.z, orient)}쪽 약 ${Math.round(dBack)} m${route.length > 2 ? ` 뒤 ${entryLabel} 방향` : ''}. ` +
      `호스가 손에 닿으면 호스 따라 진입로 방향으로, 벽을 만나면 한쪽 방향으로 기어서 이동. 호흡 조절. 이상.`;
  }
  return {
    memberId: m.id,
    status: m.status,
    floor: m.floor,
    x: round1(m.x),
    z: round1(m.z),
    radiusM: sr.radiusM,
    areaM2: Math.round(Math.PI * sr.radiusM * sr.radiusM),
    roomName: room?.name ?? '도면 밖',
    nearbyRooms: near.map((r) => r.name),
    entryLabel,
    route,
    routeLengthM: Math.round(len),
    routeText: legs,
    etaMin: eta,
    ritUnit,
    radio,
    selfRescueRadio: selfRescue,
    fireNearby: fire?.areaLabel,
    basis: ['SOP 100 4.6 신속동료구조팀(RIT)', 'SOP 104 2.4 미확인 대원 → RIT 투입', 'SOP 204 대원고립상황 대응절차'],
  };
}

export interface CrewTrackingAssessment {
  inside: number;
  exited: number;
  standby: number;
  emergencies: number;
  warnings: number;
  /** 위급한 순서 */
  order: string[];
  plans: RitPlan[];
  /** 인원점검 (휴대폰 기준) — 아직 안에 있는 대원 */
  rollCall: Array<{ id: string; label: string; status: CrewStatus; floor: number; place: string }>;
}

/** 상태를 다시 계산하고 RIT 안내를 만든다 (서버가 주기적으로 호출) */
export function assessCrewTracking(state: Pick<IncidentState, 'scene'> & { crewTracking?: CrewTrackingState | null }, now = Date.now()): CrewTrackingAssessment | null {
  const t = state.crewTracking;
  if (!t || !t.members.length) return null;
  for (const m of t.members) m.status = evaluateCrew(m, now);
  const sorted = [...t.members].sort((a, b) => STATUS_RANK[a.status] - STATUS_RANK[b.status] || a.unit.localeCompare(b.unit));
  const insideList = t.members.filter((m) => m.status !== 'exited' && m.status !== 'standby');
  return {
    inside: insideList.length,
    exited: t.members.filter((m) => m.status === 'exited').length,
    standby: t.members.filter((m) => m.status === 'standby').length,
    emergencies: t.members.filter((m) => isEmergency(m.status)).length,
    warnings: t.members.filter((m) => m.status === 'still_warning').length,
    order: sorted.map((m) => m.id),
    plans: sorted.filter((m) => isEmergency(m.status)).map((m) => ritPlan(state, m, now)),
    rollCall: insideList.map((m) => {
      const r = roomAt(state.scene, m.floor, m.x, m.z);
      return { id: m.id, label: `${m.unit} ${m.role}`, status: m.status, floor: m.floor, place: r ? shortRoom(r.name) : '도면 밖' };
    }),
  };
}

const ALERT_KIND: Partial<Record<CrewStatus, AlertKind>> = {
  mayday: 'crew_mayday',
  fall: 'crew_down',
  still_alarm: 'crew_down',
  comm_lost: 'crew_lost',
};

export const crewAlertFeedId = (memberId: string) => `crew:${memberId}`;

/**
 * 위급 상태 → 지휘관 경보 (기존 재지휘 경보 흐름: 무전 전달 → 복창).
 * 같은 대원·같은 종류의 경보가 처리 전이면 새로 만들지 않고 위치·문구만 갱신한다.
 */
export function crewAlerts(state: Pick<IncidentState, 'scene'> & { crewTracking?: CrewTrackingState | null }, alerts: CommandAlert[], now = Date.now()): { alerts: CommandAlert[]; created: CommandAlert[] } {
  const t = state.crewTracking;
  if (!t) return { alerts, created: [] };
  const next = [...alerts];
  const created: CommandAlert[] = [];
  for (const m of t.members) {
    const kind = ALERT_KIND[m.status];
    if (!kind) continue;
    const plan = ritPlan(state, m, now);
    const feedId = crewAlertFeedId(m.id);
    const idx = next.findIndex((a) => a.feedId === feedId && a.kind === kind && (a.status === 'new' || a.status === 'relayed'));
    const location = `${floorLabel(plan.floor)} ${shortRoom(plan.roomName)} (오차 ±${Math.round(plan.radiusM)} m)`;
    const observed =
      m.status === 'mayday'
        ? `${m.unit} ${m.role} 휴대폰에서 MAYDAY 발신`
        : m.status === 'fall'
          ? `${m.unit} ${m.role} 휴대폰 — 넘어짐 충격 뒤 움직임 없음`
          : m.status === 'still_alarm'
            ? `${m.unit} ${m.role} 휴대폰 — ${Math.round((now - ms(m.lastMoveAt)) / 1000)}초째 움직임 없음`
            : `${m.unit} ${m.role} 휴대폰 신호 ${searchRadius(m, now).silentSec}초째 끊김 — 마지막 위치 기준`;
    if (idx >= 0) {
      next[idx] = { ...next[idx], lastSeenAt: iso(now), location, observed, radio: plan.radio };
      continue;
    }
    const alert: CommandAlert = {
      id: `alert-crew-${m.id}-${kind}-${now}`,
      kind,
      priority: 'mayday',
      feedId,
      unit: plan.ritUnit,
      location,
      createdAt: iso(now),
      lastSeenAt: iso(now),
      title: m.status === 'comm_lost' ? `대원 통신 두절 — ${m.unit} ${m.role}` : `대원 위급 — ${m.unit} ${m.role}`,
      observed,
      command: `RIT(${plan.ritUnit}) 즉시 투입 — 진입로 ${plan.entryLabel}에서 대원 이동 경로 따라 ${plan.routeLengthM} m, 반경 ${Math.round(plan.radiusM)} m 수색`,
      radio: plan.radio,
      basis: plan.basis,
      status: 'new',
      demo: m.demo,
    };
    next.push(alert);
    created.push(alert);
  }
  return { alerts: next, created };
}

/* ──────────────────────────── 시연 ──────────────────────────── */

export interface CrewDemoMember {
  id: string;
  unit: string;
  role: string;
  entryId: string;
  /** [heading(진북 기준), 걸음 수] 구간들 — 1초에 2걸음씩 진행 */
  path: Array<[number, number]>;
  /** 경로 끝나면: 'loop' 왕복 수색, 'still' 쓰러짐(멈춤), 'fall' 넘어짐 뒤 멈춤 */
  end: 'loop' | 'still' | 'fall';
  /** 시작 시 이미 지나간 시간 (초) — 시연을 빠르게 */
  headStartSec: number;
  buddyId?: string;
}

/** 코엑스 지하1층 시연: 삼성펌프 진입조 2명(서측 특별피난계단) + 삼성100 구조대원(동측 피난계단) */
export const COEX_CREW_DEMO: CrewDemoMember[] = [
  {
    id: 'demo-samseong-nozzle',
    unit: '삼성펌프',
    role: '관창수',
    entryId: 'stair-west-1@-1',
    // 서측 계단 → 동쪽 중앙통로 7 m → 북쪽 한식당 홀 안쪽 → 넘어짐
    path: [
      [90, 12],
      [0, 9],
    ],
    end: 'fall',
    // 시연 시작 약 5초 뒤 넘어지고, 10초 뒤 쓰러짐 경보
    headStartSec: 6,
    buddyId: 'demo-samseong-assist',
  },
  {
    id: 'demo-samseong-assist',
    unit: '삼성펌프',
    role: '관창보조',
    entryId: 'stair-west-1@-1',
    path: [
      [90, 12],
      [0, 3],
    ],
    end: 'loop',
    headStartSec: 25,
    buddyId: 'demo-samseong-nozzle',
  },
  {
    id: 'demo-samseong100-1',
    unit: '삼성100',
    role: '구조대원',
    entryId: 'stair-east-2@-1',
    path: [
      [200, 10],
      [270, 12],
    ],
    end: 'loop',
    headStartSec: 25,
  },
];
