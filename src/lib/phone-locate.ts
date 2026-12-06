/**
 * 휴대전화 번호로 대원 위치 찾기 (통신사 긴급구조 측위) → RIT 수색 구역
 *
 * 대원은 아무것도 안 해도 된다 (앱·버튼 없음). 지휘관이 '위치 조회'를 누르면
 * 119 위치정보시스템 → 이동통신사가 단말기의 기지국·GPS·와이파이 측위를 원격으로 켜서 좌표와 오차 반경을 돌려준다.
 *
 * 공개된 정확도 (방송미디어통신위원회 2025년 긴급구조 위치정보 품질측정, 전국 170개 지점 평균 — 실내외 포함)
 *  - 기지국 22.0 m · GPS 12.3 m · 와이파이 17.1 m (2026.4 발표)
 *  - 순수 기지국(Cell-ID)만으로는 최대 수 km 오차 — 최근 기지국 값은 GPS·와이파이를 함께 써서 좋아진 것
 *  - 정밀측위(기지국+와이파이+블루투스+기압): 약 30 m → 15 m, 층 정보 제공 — 대전 소방 시범 적용 단계
 * 현장에서 더 나빠지는 조건
 *  - 실내·지하: GPS가 거의 안 잡힘
 *  - 화재로 건물 전원이 차단되면 와이파이 공유기가 꺼져 와이파이 측위 불가 (비상전원 구역 제외)
 *  - 아이폰: 본인이 긴급통화 중이거나 종료 직후에만 GPS·와이파이 기반 위치 제공 → 쓰러진 대원은 기지국만
 *  - 샤오미 등 일부 외산폰: 통신사 측위 모듈이 없어 기지국만
 *  - 휴대폰이 꺼지거나 불에 타면 조회 불가 → 마지막 응답 위치만 남음
 *
 * 그래서 통신사 원(圓)만 쓰지 않고, '대원은 건물 안 · 투입된 층에 있다'는 지휘 정보와 겹쳐서
 * 도면의 방별 확률로 바꾼다 (원 ∩ 건물 도면 ∩ 투입 층).
 */
import type { IncidentState, SceneSpec, SceneRoom } from './incident-engine.ts';
import type { CommandAlert } from './scene-video.ts';
import { geoToLocal, floorLabel, compass8 } from './crew-tracking.ts';

export type LocateMethod = 'cell' | 'gps' | 'wifi' | 'hybrid';
export type DeviceKind = 'android_domestic' | 'iphone' | 'other_foreign';

export const METHOD_LABEL: Record<LocateMethod, string> = {
  cell: '기지국',
  gps: 'GPS',
  wifi: '와이파이',
  hybrid: '정밀측위(복합)',
};

export const DEVICE_LABEL: Record<DeviceKind, string> = {
  android_domestic: '국내 출시 안드로이드 (삼성·LG 등)',
  iphone: '아이폰',
  other_foreign: '기타 외산폰 (샤오미 등)',
};

/** 기기별로 통신사가 원격으로 받아올 수 있는 측위 방식 (대원이 긴급통화를 못 하는 상황 기준) */
export function methodsFor(device: DeviceKind, hybridRegion = false): LocateMethod[] {
  if (device === 'android_domestic') return hybridRegion ? ['hybrid', 'gps', 'wifi', 'cell'] : ['gps', 'wifi', 'cell'];
  return ['cell'];
}

/** 공개 측정 평균 (m) — 설명·기본값용 */
export const PUBLISHED_ACCURACY_M: Record<LocateMethod, number> = { cell: 22.0, gps: 12.3, wifi: 17.1, hybrid: 15 };

export interface CarrierFix {
  method: LocateMethod;
  ok: boolean;
  /** 실패 이유 (GPS 수신 안 됨, 와이파이 신호 없음 등) */
  reason?: string;
  lat?: number;
  lng?: number;
  /** 통신사가 준 오차 반경 (m) */
  accuracyM?: number;
  /** 정밀측위가 준 층 (있을 때만) */
  floor?: number;
  at: string;
  responseSec?: number;
}

export interface CrewPhone {
  id: string;
  unit: string;
  role: string;
  name?: string;
  /** 화면·상태에는 가린 번호만 (010-****-1234). 원래 번호는 서버 저장소에만 */
  maskedPhone: string;
  carrier?: 'SKT' | 'KT' | 'LGU+' | '알뜰폰' | '';
  device: DeviceKind;
  /** 위치 조회 사전 동의 여부 (위치정보법 제15조) */
  consent: boolean;
  /** 투입 층 (지휘관 기록) — 통신사 측위에 층 정보가 없을 때 쓰는 근거 */
  assignedFloor?: number;
  /** 진입 지점 (예: 지하1층 서측 특별피난계단) */
  entryLabel?: string;
  entryX?: number;
  entryZ?: number;
  /** 무전으로 마지막 보고한 위치 (지휘관 입력) — 시간이 지날수록 넓게 본다 */
  lastReport?: { x: number; z: number; floor: number; label: string; at: string };
  /** 시연에서만: 실제 위치 (오차 확인용) */
  demoTruth?: { x: number; z: number; floor: number };
  /** 시연에서만: 모의 응답을 매번 같게 (재현용 난수 씨앗) */
  demoSeed?: number;
  status: 'ok' | 'missing' | 'found' | 'exited';
  missingSince?: string;
  fixes: CarrierFix[];
  lastLocateAt?: string;
  demo?: boolean;
}

export interface PhoneLocateState {
  members: CrewPhone[];
  /** 정밀측위 시범 지역 여부 (대전 등) — 서울은 아직 아님 */
  hybridRegion: boolean;
  updatedAt: string;
}

export const maskPhone = (raw: string) => {
  const d = raw.replace(/\D/g, '');
  if (d.length < 8) return '***';
  return `${d.slice(0, 3)}-****-${d.slice(-4)}`;
};

export const normalizePhone = (raw: string): string | null => {
  const d = raw.replace(/\D/g, '');
  return /^01[016789]\d{7,8}$/.test(d) ? d : null;
};

/* ───────────── 추정 ───────────── */

/** 통신사 '오차 반경'을 약 68% 반경으로 본다 (안드로이드 위치 정확도와 같은 관례). 2차원 정규분포에서 68% 반경 ≈ 1.51σ */
const SIGMA_PER_ACC = 1 / 1.51;
/** 95% 반경 = 2.45σ */
const R95_PER_SIGMA = 2.45;
const CELL_M = 1;

export interface FixLocal {
  method: LocateMethod;
  x: number;
  z: number;
  accuracyM: number;
  floor?: number;
  at: string;
}

export function fixesToLocal(fixes: CarrierFix[], origin: { lat: number; lng: number }, orientationDeg = 0): FixLocal[] {
  return fixes
    .filter((f) => f.ok && Number.isFinite(f.lat) && Number.isFinite(f.lng) && (f.accuracyM ?? 0) > 0)
    .map((f) => {
      const p = geoToLocal(f.lat!, f.lng!, origin, orientationDeg);
      return { method: f.method, x: p.x, z: p.z, accuracyM: f.accuracyM!, floor: f.floor, at: f.at };
    });
}

/** 여러 방식 결과를 하나로 (정확한 것에 더 큰 가중) */
export function fuseFixes(fixes: FixLocal[]): { x: number; z: number; sigmaM: number; r68M: number; r95M: number } | null {
  if (!fixes.length) return null;
  let wx = 0;
  let wz = 0;
  let w = 0;
  for (const f of fixes) {
    const s = f.accuracyM * SIGMA_PER_ACC;
    const k = 1 / (s * s);
    wx += f.x * k;
    wz += f.z * k;
    w += k;
  }
  // 방식끼리 서로 독립이 아닐 수 있어(같은 와이파이 DB 등) 가장 좋은 단일 값보다 30% 이상 좋아지지 않게 제한
  const best = Math.min(...fixes.map((f) => f.accuracyM * SIGMA_PER_ACC));
  const sigma = Math.max(1 / Math.sqrt(w), best * 0.7);
  return { x: wx / w, z: wz / w, sigmaM: sigma, r68M: sigma * 1.51, r95M: sigma * R95_PER_SIGMA };
}

export interface RoomProbability {
  roomId: string;
  name: string;
  floor: number;
  p: number;
  /** 방 넓이 (m²) */
  areaM2: number;
  /** 넓이당 확률 — 수색 순서 기준 (같은 시간에 찾을 확률이 높은 곳부터: 수색 이론) */
  density: number;
  cx: number;
  cz: number;
}

export interface PhoneSearchArea {
  memberId: string;
  fused: { x: number; z: number; r68M: number; r95M: number } | null;
  floor: number;
  floorBasis: string;
  rooms: RoomProbability[];
  /** 수색 반경 안에서 건물 도면에 해당하는 면적 (m²) */
  searchAreaM2: number;
  /** 도면 겹치기 전 원 면적 */
  circleAreaM2: number;
  /** 도면 밖(건물 밖·다른 구역)으로 나가는 확률 질량 — 크면 '건물 밖일 수도' 표시 */
  outsideShare: number;
  methodsUsed: Array<{ method: LocateMethod; accuracyM: number }>;
  methodsFailed: Array<{ method: LocateMethod; reason: string }>;
  ageSec: number | null;
  entryDistanceM: number | null;
  entryDirection: string | null;
  etaMin: [number, number] | null;
  radio: string;
  notes: string[];
}

function inRoom(r: SceneRoom, x: number, z: number) {
  return Math.abs(x - r.bounds.x) <= r.bounds.width / 2 && Math.abs(z - r.bounds.z) <= r.bounds.depth / 2;
}

/**
 * 통신사 원 × 건물 도면 × 투입 층 → 방별 확률.
 * 층: 정밀측위가 층을 주면 그 층, 아니면 지휘관이 기록한 투입 층 (그것도 없으면 화점 층).
 */
export function searchArea(scene: SceneSpec, m: CrewPhone, origin: { lat: number; lng: number }, ritUnit: string, commandCall: string, now = Date.now()): PhoneSearchArea {
  const recent = m.fixes.filter((f) => now - Date.parse(f.at) <= 10 * 60_000);
  const local = fixesToLocal(recent, origin, scene.orientationDeg ?? 0);
  const fused = fuseFixes(local);
  const floorFix = local.find((f) => typeof f.floor === 'number');
  const fireFloor = scene.fireZones.find((z) => z.hasFlames)?.floor;
  const floor = floorFix?.floor ?? m.assignedFloor ?? fireFloor ?? scene.floors[0]?.level ?? 1;
  const floorBasis = floorFix ? '정밀측위 층 정보' : m.assignedFloor !== undefined ? '지휘관 기록 투입 층 (통신사 측위는 층을 모름)' : '화점 층 가정 (투입 층 기록 없음)';
  const rooms = scene.floors.find((f) => f.level === floor)?.rooms ?? [];
  // 화면 표시는 방식별 가장 최근 값 (계산은 10분 안 응답 모두 사용)
  const methodsUsed = [...local]
    .sort((a, b) => Date.parse(b.at) - Date.parse(a.at))
    .filter((f, i, arr) => arr.findIndex((g) => g.method === f.method) === i)
    .map((f) => ({ method: f.method, accuracyM: Math.round(f.accuracyM) }));
  // 실패는 방식별로 가장 최근 것만, 그 뒤에 같은 방식이 성공했으면 뺀다
  const methodsFailed: Array<{ method: LocateMethod; reason: string }> = [];
  for (const f of [...recent].reverse()) {
    if (f.ok || methodsFailed.some((x) => x.method === f.method)) continue;
    const laterOk = recent.some((g) => g.ok && g.method === f.method && Date.parse(g.at) > Date.parse(f.at));
    if (!laterOk) methodsFailed.push({ method: f.method, reason: f.reason ?? '응답 없음' });
  }
  const last = recent.filter((f) => f.ok).map((f) => Date.parse(f.at)).sort((a, b) => b - a)[0];
  const notes: string[] = [];
  if (!fused) {
    return {
      memberId: m.id,
      fused: null,
      floor,
      floorBasis,
      rooms: [],
      searchAreaM2: 0,
      circleAreaM2: 0,
      outsideShare: 1,
      methodsUsed,
      methodsFailed,
      ageSec: null,
      entryDistanceM: null,
      entryDirection: null,
      etaMin: null,
      radio: `${ritUnit}, 여기는 ${commandCall}. ${m.unit} ${m.role} 휴대전화 위치 응답 없음. 진입 지점 ${m.entryLabel ?? '미상'} 기준으로 진입로 따라 수색. 이상.`,
      notes: ['휴대전화가 꺼졌거나 망에 연결되지 않았을 수 있습니다. 마지막 무전 위치·진입 지점부터 수색하세요.'],
    };
  }
  const sigma = fused.r68M * SIGMA_PER_ACC;
  // 마지막 무전 보고 위치: 보고 뒤 짙은 연기 속에서 움직였을 수 있는 거리(0.15 m/s, 최대 5분)만큼 넓힌 사전 확률
  const rep = m.lastReport && m.lastReport.floor === floor ? m.lastReport : null;
  const repSigma = rep ? 5 + 0.15 * Math.min(300, Math.max(0, (now - Date.parse(rep.at)) / 1000)) : 0;
  // 격자 1 m — 원 안에서 도면 칸마다 가중
  const R = fused.r95M;
  const acc = new Map<string, number>();
  let inside = 0;
  let total = 0;
  let areaInside = 0;
  for (let x = fused.x - R; x <= fused.x + R; x += CELL_M) {
    for (let z = fused.z - R; z <= fused.z + R; z += CELL_M) {
      const d2 = (x - fused.x) ** 2 + (z - fused.z) ** 2;
      if (d2 > R * R) continue;
      let w = Math.exp(-d2 / (2 * sigma * sigma));
      if (rep) w *= 0.1 + Math.exp(-((x - rep.x) ** 2 + (z - rep.z) ** 2) / (2 * repSigma * repSigma));
      total += w;
      const hits = rooms.filter((r) => inRoom(r, x, z));
      if (!hits.length) continue;
      areaInside += CELL_M * CELL_M;
      inside += w;
      // 겹치는 방이면 작은 방(구체적인 곳)에 준다
      const r = hits.sort((a, b) => a.bounds.width * a.bounds.depth - b.bounds.width * b.bounds.depth)[0];
      acc.set(r.id, (acc.get(r.id) ?? 0) + w);
    }
  }
  const roomsP: RoomProbability[] = [...acc.entries()]
    .map(([id, w]) => {
      const r = rooms.find((rr) => rr.id === id)!;
      const p = inside > 0 ? w / inside : 0;
      const areaM2 = r.bounds.width * r.bounds.depth;
      return { roomId: id, name: r.name, floor, p, areaM2, density: p / Math.max(1, areaM2), cx: r.bounds.x, cz: r.bounds.z };
    })
    // 수색 순서: 확률이 큰 방이 아니라 '넓이당 확률'이 큰 방부터 (작은 방에 몰린 확률을 먼저 확인)
    .sort((a, b) => b.density - a.density);
  const outsideShare = total > 0 ? 1 - inside / total : 1;
  if (outsideShare > 0.5) notes.push('통신사 원의 절반 넘게 이 도면(모델링된 구역) 밖입니다 — 다른 구역·건물 밖일 수도 있으니 출입구 주변도 확인.');
  if (!local.some((f) => f.method === 'gps')) notes.push('GPS 응답 없음 (실내·지하는 보통 안 잡힘).');
  if (methodsFailed.some((f) => f.method === 'wifi')) notes.push('와이파이 측위 실패 — 화재로 전원이 차단되면 공유기가 꺼집니다.');
  if (m.device !== 'android_domestic') notes.push(`${DEVICE_LABEL[m.device]}는 본인 긴급통화 없이는 기지국 위치만 나옵니다.`);
  if (!floorFix) notes.push(`층은 측위로 알 수 없음 → ${floorBasis}.`);
  if (rep) notes.push(`마지막 무전 보고 '${rep.label}'(${Math.round((now - Date.parse(rep.at)) / 1000)}초 전)을 함께 반영.`);

  // 진입 지점에서 1순위 방까지
  const top = roomsP[0];
  let entryDistanceM: number | null = null;
  let entryDirection: string | null = null;
  let etaMin: [number, number] | null = null;
  if (top && Number.isFinite(m.entryX) && Number.isFinite(m.entryZ)) {
    const dx = top.cx - (m.entryX as number);
    const dz = top.cz - (m.entryZ as number);
    // 직선거리 × 1.3 (복도·장애물로 돌아가는 길) — 연기 속 전진 0.3~0.5 m/s + 준비 1분
    entryDistanceM = Math.round(Math.hypot(dx, dz) * 1.3);
    entryDirection = compass8(dx, dz, scene.orientationDeg ?? 0);
    etaMin = [Math.round((entryDistanceM / 0.5 / 60 + 1) * 10) / 10, Math.round((entryDistanceM / 0.3 / 60 + 1) * 10) / 10];
  }
  const short = (n: string) => n.replace(/\s*\(.*?\)/g, '').trim();
  const roomText = roomsP
    .slice(0, 3)
    .map((r) => `${short(r.name)} ${Math.round(r.p * 100)}%`)
    .join(', ');
  const ageSec = last ? Math.round((now - last) / 1000) : null;
  const radio =
    `${ritUnit}, 여기는 ${commandCall}. 대원 미확인 — ${m.unit} ${m.role}${m.name ? ` ${m.name}` : ''}. ` +
    `휴대전화 위치 ${floorLabel(floor)}${floorFix ? '' : '(투입 층 기준)'}, 수색 순서 ${roomText || '도면 밖'}, 수색 반경 약 ${Math.round(fused.r95M)} m. ` +
    `${m.entryLabel ? `진입 지점 ${m.entryLabel}에서 ${entryDirection}쪽 약 ${entryDistanceM} m. ` : ''}` +
    `1순위부터 수색, 진입 전 공기호흡기 잔량 확인. 이상.`;
  return {
    memberId: m.id,
    fused: { x: Math.round(fused.x * 10) / 10, z: Math.round(fused.z * 10) / 10, r68M: Math.round(fused.r68M * 10) / 10, r95M: Math.round(fused.r95M * 10) / 10 },
    floor,
    floorBasis,
    rooms: roomsP,
    searchAreaM2: Math.round(areaInside),
    circleAreaM2: Math.round(Math.PI * R * R),
    outsideShare: Math.round(outsideShare * 100) / 100,
    methodsUsed,
    methodsFailed,
    ageSec,
    entryDistanceM,
    entryDirection,
    etaMin,
    radio,
    notes,
  };
}

/* ───────────── 시연용 모의 통신사 응답 ───────────── */

export interface SimEnvironment {
  /** 지하·실내·실외·판잣집(얇은 단층 가건물 — 위성 신호가 약하게나마 들어옴) */
  setting: 'underground' | 'indoor' | 'outdoor' | 'shack';
  /** 건물 전원 (와이파이 공유기) */
  powerOn: boolean;
  hybridRegion: boolean;
}

function rng(seed: number) {
  let s = seed % 2147483647 || 1;
  return () => (s = (s * 16807) % 2147483647) / 2147483647;
}
function gauss(r: () => number) {
  return Math.sqrt(-2 * Math.log(Math.max(1e-9, r()))) * Math.cos(2 * Math.PI * r());
}

/**
 * 시연용: 실제 위치(현장 좌표)에서 방식별 오차를 흉내 낸 응답.
 * 오차 크기는 공개 측정 평균을 바탕으로 한 가정 — 지하는 기지국을 크게, GPS는 실패로.
 */
export function simulateCarrierFixes(
  truth: { x: number; z: number; floor: number },
  device: DeviceKind,
  env: SimEnvironment,
  origin: { lat: number; lng: number },
  now: number,
  seed: number
): CarrierFix[] {
  const r = rng(seed);
  const at = new Date(now).toISOString();
  const toGeo = (x: number, z: number) => ({
    lat: origin.lat + -z / 110_540,
    lng: origin.lng + x / (111_320 * Math.cos((origin.lat * Math.PI) / 180)),
  });
  const draw = (acc: number) => {
    const s = acc * SIGMA_PER_ACC;
    return toGeo(truth.x + gauss(r) * s, truth.z + gauss(r) * s);
  };
  const out: CarrierFix[] = [];
  for (const method of methodsFor(device, env.hybridRegion)) {
    if (method === 'gps') {
      if (env.setting === 'shack') {
        // 단층 가건물 지붕(비닐·떡솜)은 위성 신호를 일부 통과 — 정확도는 실외보다 나쁨 (가정)
        const acc = 16 + r() * 8;
        out.push({ method, ok: true, ...draw(acc), accuracyM: Math.round(acc), at, responseSec: 4 });
        continue;
      }
      if (env.setting !== 'outdoor') {
        out.push({ method, ok: false, reason: env.setting === 'underground' ? '지하 — 위성 신호 없음' : '실내 — 위성 신호 약함', at, responseSec: 30 });
        continue;
      }
      out.push({ method, ok: true, ...draw(12.3), accuracyM: 12.3, at, responseSec: 2.4 });
    } else if (method === 'wifi') {
      if (!env.powerOn) {
        out.push({ method, ok: false, reason: '주변 와이파이 신호 없음 (전원 차단 추정)', at, responseSec: 10 });
        continue;
      }
      const acc = env.setting === 'outdoor' || env.setting === 'shack' ? 17.1 + r() * 6 : 20 + r() * 8;
      out.push({ method, ok: true, ...draw(acc), accuracyM: Math.round(acc), at, responseSec: 3 });
    } else if (method === 'hybrid') {
      const acc = 15;
      out.push({ method, ok: true, ...draw(acc), accuracyM: acc, floor: r() < 0.85 ? truth.floor : truth.floor + (r() < 0.5 ? -1 : 1), at, responseSec: 5 });
    } else {
      // 지하·실내 기지국: 중계기·인빌딩 안테나 위치가 잡혀 평균보다 크게 (가정)
      const acc = env.setting === 'outdoor' ? 22 : env.setting === 'shack' ? 30 + r() * 15 : env.setting === 'indoor' ? 45 : 70 + r() * 40;
      out.push({ method, ok: true, ...draw(acc), accuracyM: Math.round(acc), at, responseSec: 1.9 });
    }
  }
  return out;
}

/* ───────────── 경보 ───────────── */

export const phoneAlertFeedId = (id: string) => `phone:${id}`;

export function phoneLocateAlert(m: CrewPhone, area: PhoneSearchArea, ritUnit: string, now = Date.now()): CommandAlert {
  const top = area.rooms[0];
  return {
    id: `alert-phone-${m.id}-${now}`,
    kind: 'crew_lost',
    priority: 'mayday',
    feedId: phoneAlertFeedId(m.id),
    unit: ritUnit,
    location: `${floorLabel(area.floor)} ${top ? top.name.replace(/\s*\(.*?\)/g, '') : '도면 밖'} (수색 반경 ±${Math.round(area.fused?.r95M ?? 0)} m)`,
    createdAt: new Date(now).toISOString(),
    lastSeenAt: new Date(now).toISOString(),
    title: `대원 미확인 — ${m.unit} ${m.role} (휴대전화 위치)`,
    observed: `통신사 측위 ${area.methodsUsed.map((u) => `${METHOD_LABEL[u.method]} ±${u.accuracyM} m`).join(' · ') || '응답 없음'}`,
    command: `RIT(${ritUnit}) 투입 — ${area.rooms
      .slice(0, 2)
      .map((r) => `${r.name.replace(/\s*\(.*?\)/g, '')} ${Math.round(r.p * 100)}%`)
      .join(' → ')} 순 수색`,
    radio: area.radio,
    basis: ['위치정보법 제29조·제15조', 'SOP 104 2.4 미확인 대원 → RIT 투입', 'SOP 204 대원고립상황 대응절차'],
    status: 'new',
    demo: m.demo,
  };
}

/** 지휘 정보에서 RIT 차량·지휘차 호출명 */
export function callSigns(state: Pick<IncidentState, 'scene'>) {
  let rit = '신속동료구조팀(RIT)';
  let cmd = '현장지휘대';
  for (const c of state.scene.stagingCandidates)
    for (const u of c.units ?? []) {
      if (/RIT|신속동료/.test(u.role)) rit = u.callSign;
      if (u.kind === 'command') cmd = u.callSign;
    }
  return { rit, cmd };
}

