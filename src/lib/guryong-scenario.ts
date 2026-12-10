/**
 * 데모 4 — 강남구 개포동 구룡마을 주택(판잣집) 화재 · 구조대상자 20명 · 진압대원 1명 고립 → RIT 구조
 *
 * 가상 시뮬레이션이다 (2026-12-06 상황 가정). 실제 사건이 아니다.
 * 공개 자료로 확인한 것 (2026년 보도 기준)
 *  - 위치: 서울 강남구 개포동 567-1 일원, 구룡산·대모산 초입의 무허가 판자촌 (8개 지구)
 *  - 가건물 자재: '떡솜'(보온용 솜)·비닐·합판·스티로폼, 노후 전선·LPG통이 얽혀 있음
 *  - 골목이 좁아 소방차가 안쪽까지 들어가기 어렵고, 용수 부족·강풍으로 진압이 어려웠던 사례
 *    (2026.1.16 4지구 화재, 2026.10.27 2지구 화재 — 모두 대응 2단계)
 *  - 진입로: 양재대로 쪽(대모지하차도 옆) 마을 진입로
 * 시연용 가정
 *  - 2지구 일부를 가로 54 m × 세로 36 m 블록(주택 17채·골목 3개)으로 단순화, 집 번호(2-01 등)는 가상
 *  - 거주자 20명의 집별 배치·나이·거동 상태, 기상, 고립 상황
 *  - 좌표는 개포동 567-1 일원 부근 근사값, 도로 거리·시간은 직선거리 × 1.35 ÷ 시속 25 km 추정 (일반 차량)
 */
import { reconcilePeopleSummary, type IncidentState, type PersonLocationEntry, type ResearchTraceData, type ResponseLevelState, type ResponseUnit, type SceneFloor, type SceneRoom, type SceneSpec, type SourceDocument, type StagingCandidate, type NearbyFireStation } from './incident-engine.ts';
import { crewShort } from './crew.ts';
import type { StagingSite } from './vehicle-placement.ts';
import { buildSchematicPlanSvg, svgToDataUrl } from './coex-visuals.ts';

export const GURYONG_NAME = '구룡마을 2지구 주택가 (판잣집 밀집)';
export const GURYONG_ADDRESS = '서울특별시 강남구 개포동 567-1 일원 (구룡마을)';
/** 개포동 567-1 일원 부근 근사 좌표 (시연용) */
export const GURYONG_COORDS = { lat: 37.4706, lng: 127.0572 };
export const GURYONG_ROUTE_NOTE = '직선거리 × 1.35 ÷ 시속 25 km 추정 (일반 차량, 시연용)';
export const GURYONG_INCIDENT_ID = 'inc-guryong-2-house';

const PLAN_ID = 'src-guryong-plan';
const REV = 1;
const DIMS = { width: 54, depth: 36, height: 3 };

/* ───────────── 마을 도면 (북쪽 = 양재대로 쪽 마을 입구, 남쪽 = 구룡산) ───────────── */

const src = [{ sourceId: PLAN_ID, page: 1 }];
const house = (no: string, x: number, z: number, w: number, d: number, note: string, hazards: string[] = []): SceneRoom => ({
  id: `gr-${no}`,
  name: `${no}호 판잣집${note ? ` (${note})` : ''}`,
  floor: 1,
  bounds: { x, z, width: w, depth: d },
  type: 'office',
  uncertainty: 'approximate_geometry',
  connectedRoomIds: [z < 0 ? 'gr-alley-main' : 'gr-alley-main'],
  doors: [{ id: `d-${no}`, x, z: z < 0 ? z + d / 2 : z - d / 2, orientation: 'ew', connectsTo: 'gr-alley-main' }],
  windows: [],
  sourceIds: src,
  materials: ['떡솜(보온용 솜) 지붕 덮개', '비닐·합판 벽', '스티로폼 단열재'],
  hazards: ['LPG통', '노후 전선', ...hazards],
});

const ROOMS: SceneRoom[] = [
  // 북측 뒷줄 (z -14)
  house('2-01', -21, -14, 8, 7, '1명'),
  house('2-02', -11, -14, 8, 7, '2명'),
  house('2-03', -2, -14, 8, 7, '와상 고령자 1명'),
  house('2-04', 12, -14, 8, 7, '1명'),
  house('2-05', 22, -14, 8, 7, '1명'),
  // 북측 앞줄 (z -6)
  house('2-06', -21, -6, 8, 7, '고령 부부'),
  house('2-07', -11, -6, 8, 7, '화점'),
  house('2-08', -2, -6, 8, 7, '가족 3명'),
  house('2-09', 12, -6, 8, 7, '2명'),
  house('2-10', 22, -6, 8, 7, '빈집'),
  // 남측 앞줄 (z 6)
  house('2-11', -21, 6, 8, 7, '신고자 집'),
  house('2-12', -11, 6, 8, 7, '2명'),
  house('2-13', -2, 6, 8, 7, '2명'),
  house('2-14', 12, 6, 8, 7, '1명'),
  house('2-15', 22, 6, 8, 7, '1명'),
  // 남측 뒷줄 (z 14) — 고물·창고, 그 뒤는 구룡산
  {
    ...house('2-16', -16, 14, 18, 7, '고물 창고', ['폐지·고물 적재']),
    type: 'mechanical',
    name: '2-16 고물 창고 (폐지·고물 적재)',
  },
  { ...house('2-17', 12, 14, 18, 7, '1명'), name: '2-17호 판잣집 (1명)' },
  // 골목
  {
    id: 'gr-alley-main',
    name: '마을 안길 (폭 약 3m, 소방차 진입 불가)',
    floor: 1,
    bounds: { x: 0, z: 0, width: 54, depth: 3 },
    type: 'corridor',
    uncertainty: 'approximate_geometry',
    connectedRoomIds: ['gr-alley-cross', 'gr-alley-west'],
    doors: [],
    windows: [],
    sourceIds: src,
    materials: ['시멘트 포장 골목'],
    hazards: ['적치물·전선 늘어짐'],
  },
  {
    id: 'gr-alley-cross',
    name: '남북 골목 (폭 약 2.5m, 마을 입구 연결)',
    floor: 1,
    bounds: { x: 5.5, z: 0, width: 2.6, depth: 36 },
    type: 'corridor',
    uncertainty: 'approximate_geometry',
    connectedRoomIds: ['gr-alley-main'],
    doors: [],
    windows: [],
    sourceIds: src,
  },
  {
    id: 'gr-alley-west',
    name: '서측 샛골목 (폭 약 2m)',
    floor: 1,
    bounds: { x: -16, z: -10, width: 2, depth: 16 },
    type: 'corridor',
    uncertainty: 'approximate_geometry',
    connectedRoomIds: ['gr-alley-main'],
    doors: [],
    windows: [],
    sourceIds: src,
  },
];

export function createGuryongFloors(): SceneFloor[] {
  return [
    {
      level: 1,
      name: '1층 — 구룡마을 2지구 주택가 (가건물 단층)',
      use: '주거 (무허가 가건물 밀집)',
      heightMeters: 3,
      elevationMeters: 0,
      sourceIds: src,
      rooms: ROOMS,
    },
  ];
}

/* ───────────── 출동대 ───────────── */

export type GuryongPhase = ResponseUnit['dispatchPhase'];
const PHASE_ORDER: Record<GuryongPhase, number> = { initial: 0, level1: 1, level2: 2 };

const ST = {
  gaepo: '강남 개포119안전센터 (논현로10길 19)',
  gangnam: '강남소방서 (테헤란로 629)',
  yeoksam: '강남 역삼119안전센터 (역삼로 236)',
  suseo: '강남 수서119안전센터 (광평로31길 6)',
  segok: '강남 세곡119안전센터 (밤고개로 268)',
  yeongdong: '강남 영동119안전센터 (도산대로 320)',
  seochoC: '서초 서초119안전센터 (효령로 400) · 타관할',
  seocho: '서초소방서 119구조대 (사평대로 67) · 타관할',
  garak: '송파 가락119안전센터 (양재대로 932) · 타관할',
} as const;

const u = (callSign: string, kind: ResponseUnit['kind'], station: string, role: string, dispatchPhase: GuryongPhase, dist: number, sec: number, out = false): ResponseUnit => ({
  callSign,
  kind,
  station,
  role,
  dispatchPhase,
  routeDistanceMeters: dist,
  routeDurationSeconds: sec,
  ...(out ? { outOfJurisdiction: true } : {}),
});

export const GURYONG_UNITS = {
  entry: [
    u('개포펌프', 'pump', ST.gaepo, '선착 · 지휘선언 · 마을 입구에서 수관 3선 연장, 화점(2-07) 진압 [SOP 100·200]', 'initial', 1065, 153),
    u('수서펌프', 'pump', ST.suseo, '구조 엄호 관창 · 2-08 가족 구조 경로 확보 [SOP 202]', 'initial', 4758, 685),
    u('삼성100', 'rescue', ST.gangnam, '인명 검색·구조 · 와상 고령자 들것 이송 [SOP 202·203]', 'initial', 6036, 869),
    u('삼성펌프', 'pump', ST.gangnam, '후착 · 2-02·2-03 방면 연소 차단 [SOP 200]', 'level1', 6036, 869),
  ],
  west: [
    u('역삼펌프', 'pump', ST.yeoksam, '서측 공터에서 2-06·2-11 방면 연소 차단, 수관 연장 [SOP 200]', 'initial', 4333, 624),
    u('삼성탱크', 'tanker', ST.gangnam, '급수 지원 — 마을 안 소화전 부족 대비 중계 급수 [SOP 200 3.3]', 'level1', 6036, 869),
  ],
  east: [
    u('영동펌프', 'pump', ST.yeongdong, '동측 마을길 2-09·2-14 방면 경계 [SOP 200]', 'level1', 8063, 1161),
  ],
  south: [
    u('서초펌프', 'pump', ST.seochoC, '남측 구룡산 연접부 산불 확대 방어선 [SOP 200]', 'level2', 4386, 632, true),
    u('가락펌프', 'pump', ST.garak, '남측 방어선 보강 · 고물 창고(2-16) 경계', 'level2', 6883, 991, true),
    u('서초100', 'rescue', ST.seocho, '추가 구조대 · 위치 미상 1명 검색 [SOP 202 4.2]', 'level2', 8831, 1272, true),
  ],
  command: [
    u('강남10', 'command', ST.gangnam, '현장지휘소 — 마을 입구 (바람 불어오는 쪽) [SOP 101]', 'initial', 6036, 869),
    u('강남15', 'investigation', ST.gangnam, '화재조사 · 발화 지점 보존', 'initial', 6036, 869),
    u('세곡펌프', 'pump', ST.segok, '신속동료구조팀(RIT) · 지휘소 대기 [SOP 100 4.6]', 'level1', 5959, 858),
  ],
  medical: [
    u('개포구급', 'ambulance', ST.gaepo, '임시 현장응급의료소장 · 고령 연기 흡입자 우선 [SOP 402]', 'initial', 1065, 160),
    u('수서구급', 'ambulance', ST.suseo, '이송 · 와상 고령자', 'initial', 4758, 690),
    u('역삼구급', 'ambulance', ST.yeoksam, '이송 · 아동', 'level1', 4333, 630),
  ],
};
export const ALL_GURYONG_UNITS: ResponseUnit[] = Object.values(GURYONG_UNITS).flat();

const earliest = (units: ResponseUnit[]) => units.reduce<ResponseUnit | null>((b, x) => (!b || (x.routeDurationSeconds ?? 1e9) < (b.routeDurationSeconds ?? 1e9) ? x : b), null);

function staging(id: string, type: StagingCandidate['type'], label: string, coordinates: { lat: number; lng: number }, localPosition: [number, number, number], units: ResponseUnit[], risks: string[], outstandingChecks: string[]): StagingCandidate {
  const first = earliest(units);
  return {
    id,
    type,
    label,
    coordinates,
    localPosition,
    status: 'selected',
    placedBy: 'research_candidate',
    risks,
    outstandingChecks,
    routeDistanceMeters: first?.routeDistanceMeters,
    routeDurationSeconds: first?.routeDurationSeconds,
    stationName: units.map((x) => x.callSign).join(' · '),
    units,
    buildingRevision: REV,
  };
}

/**
 * 배치 위치별 도로·공간 정보 (차량 배치 안내용) — 시연용 가정값.
 * 양재대로는 왕복 8차로·보도 있음, 마을 안쪽 길은 좁고 보도 없음. 선착대가 무전으로 폭을 알려 주면 화면에서 고친다.
 */
export const GURYONG_SITES: Record<string, StagingSite> = {
  'stg-gr-entry': {
    road: { name: '마을 입구 진입로', roadClass: '길', widthM: 6, sidewalk: false, insideCordon: true },
    approach: { fromRoad: '양재대로', fromLanesEachWay: 4, turnDeg: 90, cornerRadiusM: 3 },
    side: 'north',
    distanceToBuildingM: 12,
    toEntranceM: 15,
    curbLengthM: 30,
    turnaround: false,
    note: '폭 약 6m (시연 가정) — 현장 확인',
  },
  'stg-gr-west': {
    road: { name: '서측 공터', roadClass: '광장', widthM: 12, sidewalk: false, insideCordon: true },
    approach: { fromRoad: '마을 입구 진입로', fromWidthM: 6, turnDeg: 90, cornerRadiusM: 2 },
    side: 'west',
    distanceToBuildingM: 8,
    toEntranceM: 12,
    curbLengthM: 22,
    turnaround: false,
    note: '공터 — 회차 공간 협소 (시연 가정)',
  },
  'stg-gr-east': {
    road: { name: '동측 마을길', roadClass: '길', widthM: 4, sidewalk: false, deadEnd: true, insideCordon: true },
    approach: { fromRoad: '마을 입구 진입로', fromWidthM: 6, turnDeg: 90, cornerRadiusM: 0 },
    side: 'east',
    distanceToBuildingM: 6,
    toEntranceM: 10,
    curbLengthM: 18,
    turnaround: false,
    note: '폭 약 4m 막다른 길 (시연 가정)',
  },
  'stg-gr-south': {
    road: { name: '구룡산 임도', roadClass: '길', widthM: 5, sidewalk: false, insideCordon: true },
    side: 'south',
    distanceToBuildingM: 15,
    toEntranceM: 25,
    curbLengthM: 30,
    turnaround: false,
    note: '산림 연접부 임도 (시연 가정)',
  },
  'stg-gr-command': {
    road: { name: '양재대로', lanesEachWay: 4, sidewalk: true, crosswalkNear: true },
    side: 'north',
    distanceToBuildingM: 35,
    toEntranceM: 45,
    curbLengthM: 60,
    turnaround: true,
    note: '왕복 8차로 — 바깥 차로만 사용 (시연 가정)',
  },
  'stg-gr-med': {
    road: { name: '양재대로', lanesEachWay: 4, sidewalk: true, busStopNear: true },
    side: 'north',
    distanceToBuildingM: 45,
    toEntranceM: 60,
    curbLengthM: 35,
    turnaround: true,
    note: '구룡마을 정류장 인근 (시연 가정)',
  },
};

export function createGuryongStaging(): StagingCandidate[] {
  return createGuryongStagingBase().map((s) => (GURYONG_SITES[s.id] ? { ...s, site: GURYONG_SITES[s.id] } : s));
}

function createGuryongStagingBase(): StagingCandidate[] {
  const c = GURYONG_COORDS;
  return [
    staging('stg-gr-entry', 'truck_staging', '마을 입구 진입로(출입구) — 양재대로 쪽, 소방차는 여기까지', { lat: c.lat + 0.0003, lng: c.lng + 0.00005 }, [5.5, 0, -24], GURYONG_UNITS.entry, ['골목 폭 약 2.5~3m — 소방차 마을 안 진입 불가, 수관 연장'], ['마을 안 소화전 사용 가능 여부 확인', '진입 대원 명단 기록 (SOP 201 3.7)']),
    staging('stg-gr-west', 'truck_staging', '서측 공터 진입로(출입구)', { lat: c.lat, lng: c.lng - 0.0004 }, [-31, 0, -2], GURYONG_UNITS.west, ['공터 회차 공간 협소'], ['중계 급수 위치']),
    staging('stg-gr-east', 'truck_staging', '동측 마을길 진입로(출입구)', { lat: c.lat - 0.00002, lng: c.lng + 0.0004 }, [31, 0, 2], GURYONG_UNITS.east, ['바람 아래쪽(남동) — 연기 유입'], ['2-10 빈집 확인']),
    staging('stg-gr-south', 'truck_staging', '남측 구룡산 연접부 — 산불 확대 방어선', { lat: c.lat - 0.0003, lng: c.lng }, [0, 0, 24], GURYONG_UNITS.south, ['산림으로 불 번질 우려 — 2026.10 화재 때도 구룡산 일부 연소'], ['산림청·헬기 지원 요청 여부']),
    staging('stg-gr-command', 'truck_staging', '현장지휘소 — 마을 입구 (바람 불어오는 쪽 북서)', { lat: c.lat + 0.00035, lng: c.lng - 0.0002 }, [-12, 0, -26], GURYONG_UNITS.command, ['양재대로 교통 통제 협조'], ['RIT 대기 위치 확인 (SOP 100 4.6)', '상황판단회의 (SOP 106)']),
    staging('stg-gr-med', 'medical_post', '임시응급의료소 — 양재대로변 (바람 불어오는 쪽)', { lat: c.lat + 0.0004, lng: c.lng - 0.0005 }, [-28, 0, -28], GURYONG_UNITS.medical, ['고령 연기 흡입자 다수 예상'], ['START 분류 · 특정 병원 집중 방지 (SOP 402)']),
  ];
}

export function guryongSceneForPhase(scene: SceneSpec, phase: GuryongPhase): SceneSpec {
  const limit = PHASE_ORDER[phase];
  const stagingCandidates = scene.stagingCandidates
    .map((stg) => {
      if (!stg.units) return stg;
      const units = stg.units.filter((x) => PHASE_ORDER[x.dispatchPhase] <= limit);
      if (!units.length) return null;
      const first = earliest(units);
      return { ...stg, units, stationName: units.map((x) => x.callSign).join(' · '), routeDistanceMeters: first?.routeDistanceMeters, routeDurationSeconds: first?.routeDurationSeconds };
    })
    .filter((x): x is StagingCandidate => x !== null);
  return { ...scene, stagingCandidates };
}

const km = (m: number) => `${(m / 1000).toFixed(1)}km`;
const min = (s: number) => `약 ${Math.max(1, Math.round(s / 60))}분`;
function station(id: string, name: string, address: string, lat: number, lng: number, dist: number, sec: number): NearbyFireStation {
  return { id, name, address: `${address} · 도로 ${km(dist)} · ${min(sec)} (추정)`, coordinates: { lat, lng }, distanceMeters: dist, durationSeconds: sec };
}
export function createGuryongStations(): NearbyFireStation[] {
  return [
    station('st-gaepo', '개포119안전센터 (개포펌프·개포구급)', '서울 강남구 논현로10길 19', 37.4747, 127.04989, 1065, 153),
    station('st-yeoksam', '역삼119안전센터 (역삼펌프·역삼구급)', '서울 강남구 역삼로 236', 37.49713, 127.04244, 4333, 624),
    station('st-seocho-c', '서초119안전센터 · 서초 (서초펌프)', '서울 서초구 효령로 400', 37.48803, 127.02759, 4386, 632),
    station('st-suseo', '수서119안전센터 (수서펌프·수서구급)', '서울 강남구 광평로31길 6', 37.48492, 127.09284, 4758, 685),
    station('st-segok', '세곡119안전센터 (세곡펌프)', '서울 강남구 밤고개로 268', 37.47045, 127.10716, 5959, 858),
    station('st-samseong', '강남소방서 (삼성펌프·삼성탱크·삼성100·지휘차·조사차)', '서울 강남구 테헤란로 629', 37.51029, 127.06694, 6036, 869),
    station('st-garak', '가락119안전센터 · 송파 (가락펌프)', '서울 송파구 양재대로 932', 37.4946, 127.10648, 6883, 991),
    station('st-yeongdong', '영동119안전센터 (영동펌프)', '서울 강남구 도산대로 320', 37.52214, 127.03692, 8063, 1161),
    station('st-seocho', '서초소방서 119구조대 (서초100)', '서울 서초구 사평대로 67', 37.49843, 126.99186, 8831, 1272),
  ];
}

export const GURYONG_RESPONSE_LEVELS: Record<'level1' | 'level2', ResponseLevelState> = {
  level1: { level: 1, label: '대응 1단계', basis: '화재 취약지역(판자촌) · 연소 확대 우려 — 강남소방서 전 소방력 · 지휘: 강남소방서장' },
  level2: { level: 2, label: '대응 2단계', basis: '구조대상자 20명 · 산림 연접부 확대 우려 — 2~5개 소방서 (강남·서초·송파) · 지휘: 강남소방서장' },
};

export function guryongDispatchTableMarkdown(phase: GuryongPhase | 'all' = 'all'): string {
  const KO: Record<GuryongPhase, string> = { initial: '최초', level1: '1단계', level2: '2단계' };
  const rows = ALL_GURYONG_UNITS.filter((x) => phase === 'all' || x.dispatchPhase === phase)
    .slice()
    .sort((a, b) => (a.routeDurationSeconds ?? 0) - (b.routeDurationSeconds ?? 0))
    .map((x) => `| **${x.callSign}** | ${KO[x.dispatchPhase]}${x.outOfJurisdiction ? ' · 타관할' : ''} | ${crewShort(x)} | ${x.role} | ${x.routeDurationSeconds ? min(x.routeDurationSeconds) : '-'} |`);
  return ['| 호출명 | 출동 | 탑승 | 임무 | 도착 예상 |', '| :--- | :--- | :--- | :--- | :--- |', ...rows].join('\n');
}

export const GURYONG_UNIT_COUNTS = {
  initial: ALL_GURYONG_UNITS.filter((x) => x.dispatchPhase === 'initial').length,
  level1: ALL_GURYONG_UNITS.filter((x) => x.dispatchPhase === 'level1').length,
  level2: ALL_GURYONG_UNITS.filter((x) => x.dispatchPhase === 'level2').length,
  total: ALL_GURYONG_UNITS.length,
};

/* ───────────── 장면 ───────────── */

export function createGuryongScene(now = Date.now()): SceneSpec {
  const fz = (id: string, roomId: string, label: string, x: number, z: number, r: number, flames: boolean, smoke: number, color: 'black' | 'gray' | 'white', note: string, ago: number) => ({
    id,
    floor: 1,
    roomId,
    areaLabel: label,
    position: [x, 1.4, z] as [number, number, number],
    radiusMeters: r,
    hasFlames: flames,
    flameIntensity: flames ? 0.9 : 0,
    smokeDensity: smoke,
    smokeColor: color,
    movementNote: note,
    provenance: 'observation' as const,
    reportedAt: new Date(now - ago).toISOString(),
    buildingRevision: REV,
  });
  return {
    buildingRevision: REV,
    envelopeId: 'env-guryong-2',
    units: 'meters',
    orientationDeg: 0,
    dimensions: { ...DIMS },
    facadeSummary: '떡솜·비닐·합판으로 지은 단층 판잣집이 처마를 맞대고 밀집 (시연용 단순화)',
    roofSummary: '보온용 떡솜·비닐 천막을 덮은 경량 지붕 — 불이 붙으면 빠르게 타고 내려앉음',
    structuralNotes: ['무허가 단층 가건물 밀집 — 집 사이 간격 거의 없음', '골목 폭 약 2~3m, 소방차는 마을 입구까지만 진입', '집 번호·배치는 시연용 가정이며 실제 도면이 아님'],
    floors: createGuryongFloors(),
    stairs: [],
    fireZones: [
      fz('fz-gr-0207', 'gr-2-07', '2-07호 판잣집 (화점 · 떡솜 지붕 화염)', -11, -6, 4.2, true, 0.95, 'black', '북서풍을 타고 남동쪽(2-08·2-13)으로 확대', 200000),
      fz('fz-gr-0208', 'gr-2-08', '2-08호 판잣집 (지붕으로 연소 확대)', -2, -6, 3.6, true, 0.85, 'black', '떡솜 지붕 위로 불이 건너감 — 붕괴 위험', 120000),
      fz('fz-gr-0202', 'gr-2-02', '2-02호 판잣집 (검은 연기 유입)', -11, -14, 3.2, false, 0.7, 'gray', '뒷벽 비닐이 녹으며 연기 유입', 90000),
      fz('fz-gr-alley', 'gr-alley-main', '마을 안길 (짙은 연기)', -4, 0, 4, false, 0.6, 'gray', '골목을 따라 동쪽으로 연기 흐름', 80000),
    ],
    stagingCandidates: createGuryongStaging(),
    quarantinedItems: [],
    scenarioAssumptions: {
      fuelAssumptions: '떡솜(보온용 솜)·비닐·합판·스티로폼과 집마다 있는 LPG통을 주 가연물로 가정합니다. 고물 창고(2-16)에는 폐지·고물이 쌓여 있습니다.',
      compartmentAssumptions: '집 사이에 방화 구획이 없고 처마가 맞닿아 지붕을 타고 옆집으로 번진다고 가정합니다.',
      openingsAssumptions: '문·창은 비닐·합판이라 열에 쉽게 뚫린다고 가정합니다.',
      ventilationAssumptions: '북서풍 약 5 m/s(18 km/h)가 불어 남동쪽(2-08·2-13 방향)으로 불과 연기가 번진다고 가정합니다.',
      suppressionAssumptions: '마을 안 소화전이 부족해 탱크차 중계 급수가 필요하다고 가정합니다. 진압하지 않을 경우를 보여주는 예상 시나리오입니다.',
    },
  };
}

function buildPlanSource(scene: SceneSpec): SourceDocument {
  const fl = scene.floors[0];
  const svg = buildSchematicPlanSvg(fl, '구룡마을 2지구 (시연용 배치도)', DIMS, []);
  const url = svgToDataUrl(svg);
  return {
    id: PLAN_ID,
    title: '구룡마을 2지구 주택 배치도 (시연용 가상)',
    originalTitle: 'GURYONG_2지구_시연용_배치도.svg',
    url,
    mimeType: 'image/svg+xml',
    status: 'applied',
    pageCount: 1,
    matchedFloor: 1,
    previewUrl: url,
    pages: [{ pageNumber: 1, label: fl.name, svgDataUrl: url, extractedSummary: '판잣집 17채(2-01~2-17), 마을 안길·남북 골목·서측 샛골목. 북쪽 마을 입구(양재대로 쪽), 남쪽 구룡산. (시연용 가정 배치)' }],
    extractedElements: fl.rooms.map((r) => r.id),
    buildingRevision: REV,
  };
}

/* ───────────── 사건 상태 ───────────── */

export function createGuryongIncidentState(): IncidentState {
  const now = Date.now();
  const tBase = now - 200000;
  const ts = (o: number) => new Date(tBase + o).toISOString();
  const scene = createGuryongScene(now);
  const plan = buildPlanSource(scene);

  const pe = (id: string, label: string, count: number, roomId: string | undefined, areaLabel: string, pos: [number, number, number] | undefined, mob: string, prov: PersonLocationEntry['provenance'] = 'relayed'): PersonLocationEntry => ({
    id,
    label,
    count,
    floor: roomId ? 1 : undefined,
    roomId,
    areaLabel,
    position: pos,
    mobilityOrInjury: mob,
    lastKnownTime: '19:42',
    provenance: prov,
    sourceId: roomId ? PLAN_ID : undefined,
    buildingRevision: REV,
  });
  const people: PersonLocationEntry[] = [
    pe('pe-gr-0206', '고령 부부 2명 (1명 거동 불편)', 2, 'gr-2-06', '2-06호', [-21, 0.8, -6], '80대 · 보행 보조 필요'),
    pe('pe-gr-0208', '가족 3명 (아동 1명)', 3, 'gr-2-08', '2-08호', [-2, 0.8, -7], '아동 1명 · 연기 흡입 우려', 'observation'),
    pe('pe-gr-0202', '거주자 2명', 2, 'gr-2-02', '2-02호', [-11, 0.8, -14], '연기 유입'),
    pe('pe-gr-0203', '와상 고령자 1명', 1, 'gr-2-03', '2-03호', [-2, 0.8, -14], '누워 지냄 · 들것 필요'),
    pe('pe-gr-0201', '거주자 1명', 1, 'gr-2-01', '2-01호', [-21, 0.8, -14], ''),
    pe('pe-gr-0209', '거주자 2명', 2, 'gr-2-09', '2-09호', [12, 0.8, -6], ''),
    pe('pe-gr-0211', '신고자 가족 2명', 2, 'gr-2-11', '2-11호', [-21, 0.8, 6], '신고자 포함', 'observation'),
    pe('pe-gr-0212', '거주자 2명', 2, 'gr-2-12', '2-12호', [-11, 0.8, 6], ''),
    pe('pe-gr-0213', '거주자 2명', 2, 'gr-2-13', '2-13호', [-2, 0.8, 6], '바람 아래쪽 — 연기'),
    pe('pe-gr-0204', '거주자 2명 (2-04·2-05)', 2, 'gr-2-04', '2-04호·2-05호', [12, 0.8, -14], ''),
    pe('pe-gr-unknown', '연락 안 되는 1명 (2-17호 거주자, 외출 여부 미상)', 1, undefined, '위치 미상', undefined, '연락 안 됨'),
  ];
  const peopleSummary = reconcilePeopleSummary(people, REV, 20);

  const trace: ResearchTraceData = {
    runId: 'trace-guryong-1',
    buildingRevision: REV,
    clueTrigger: '신고자가 "구룡마을 2지구 판잣집 지붕에서 불"을 신고',
    status: 'completed',
    startedAt: ts(12000),
    completedAt: ts(60000),
    branches: [
      {
        id: 'identity_geo',
        title: '위치·출동 경로',
        subagentName: '위치 조사 AI',
        status: 'completed',
        summary: `개포동 567-1 일원 (근사 좌표) · 개포119안전센터 도로 약 1.1km · 최초 출동 ${GURYONG_UNIT_COUNTS.initial}대`,
        sourceIds: [PLAN_ID],
        findings: [
          '위치: **구룡마을 2지구**, 서울 강남구 개포동 567-1 일원. 강남소방서 관할, 가장 가까운 **개포119안전센터** 선착.',
          '진입: 양재대로 쪽 **마을 입구 진입로**까지만 소방차 진입 가능 — 마을 안 골목 폭 약 2~3m라 **수관 연장**으로 진입.',
          `도착 시간은 ${GURYONG_ROUTE_NOTE}.`,
        ],
        steps: [{ id: 'st-gr-geo-1', label: '"구룡마을 2지구" 위치 확인', status: 'completed', toolName: 'maps.geocode', detail: '개포동 567-1 일원 (근사값)', timestamp: ts(15000) }],
      },
      {
        id: 'building_specs',
        title: '건물 구조·과거 화재',
        subagentName: '건물 정보 조사 AI',
        status: 'completed',
        summary: '떡솜·비닐·합판 단층 판잣집 밀집 · 2026년에만 두 차례 대응 2단계 화재',
        sourceIds: [PLAN_ID],
        findings: [
          '가건물 자재: **떡솜(보온용 솜)·비닐·합판·스티로폼** — 불이 지붕을 타고 옆집으로 빠르게 번짐. 집마다 **LPG통**, 노후 전선 얽힘.',
          '과거 화재: **2026.1.16 4지구**(대응 2단계, 주민 대피), **2026.10.27 2지구**(대응 2단계, 1·3·7지구와 구룡산 일부까지 확대) — 용수 부족·강풍으로 진압 장기화 보도.',
          '마을 안 소화전이 부족했다는 지적 → **탱크차 중계 급수** 미리 요청.',
        ],
        steps: [{ id: 'st-gr-bldg-1', label: '구룡마을 화재 이력·자재 조회', status: 'completed', toolName: 'argon.searchGrounding', detail: '2026년 보도 기준', timestamp: ts(22000) }],
      },
      {
        id: 'images_plans',
        title: '배치도',
        subagentName: '도면 분석 AI',
        status: 'completed',
        summary: '시연용 배치도 — 판잣집 17채 · 골목 3개',
        sourceIds: [PLAN_ID],
        findings: ['실제 배치도가 없어 **시연용 가정 배치도**(2-01~2-17호)로 3D를 만들었습니다. 실제 대응에는 SH·주민협의회 자료 확인이 필요합니다.'],
        steps: [{ id: 'st-gr-plan-1', label: '2지구 배치 가정', status: 'completed', toolName: 'planner', detail: '54m × 36m 블록', timestamp: ts(30000) }],
      },
      {
        id: 'materials_systems',
        title: '위험요소',
        subagentName: '위험요소 조사 AI',
        status: 'completed',
        summary: 'LPG통 폭발 · 떡솜 지붕 붕괴 · 산림 확대',
        sourceIds: [],
        findings: [
          '**LPG통 폭발** — 2026.10 화재 때 가스통 폭발음으로 추정되는 굉음 여러 차례 보도. 관창 엄호 거리 유지.',
          '**떡솜 지붕 붕괴** — 불탄 지붕이 내려앉아 진입 대원 퇴로 차단 위험 → **RIT 지정·진입 대원 명단 관리**.',
          '**구룡산 확대** — 남측 산림 연접부 방어선.',
        ],
        steps: [{ id: 'st-gr-haz-1', label: '판자촌 화재 위험요소', status: 'completed', toolName: 'argon.searchGrounding', detail: 'LPG·지붕·산림', timestamp: ts(35000) }],
      },
      {
        id: 'weather',
        title: '기상',
        subagentName: '기상 조사 AI',
        status: 'completed',
        summary: '영하 2°C · 습도 30% · 북서풍 18 km/h (시연용 가정값)',
        sourceIds: [],
        findings: ['개포동 **영하 2°C**, 습도 **30%**(건조), **북서풍 18 km/h** (시연용 가정값) → 불과 연기는 **남동쪽(2-08·2-13)**으로. 지휘소·의료소는 **북서쪽 마을 입구** 쪽.'],
        steps: [{ id: 'st-gr-wx-1', label: '개포동 현재 기상 조회', status: 'completed', toolName: 'weather.currentConditions', detail: '-2°C · 30% · NW 18 km/h', timestamp: ts(20000) }],
      },
    ],
  };

  return {
    id: GURYONG_INCIDENT_ID,
    shareToken: 'fs-guryong-2',
    shareExpiresAt: new Date(now + 4 * 3600 * 1000).toISOString(),
    revision: 5,
    buildingRevision: REV,
    title: '구룡마을 2지구 판잣집 화재 (구조대상자 20명)',
    status: 'monitoring',
    responseLevel: { ...GURYONG_RESPONSE_LEVELS.level2, issuedAt: ts(150000) },
    callState: { active: true, muted: false, startedAt: ts(0), callerLocation: '2-11호 앞 골목 → 마을 입구로 대피 중', callerRelationship: '이웃 주민 (직접 목격)', questionsAskedCount: 2 },
    building: {
      name: GURYONG_NAME,
      address: GURYONG_ADDRESS,
      coordinates: { ...GURYONG_COORDS },
      googleMapsUri: 'https://www.google.com/maps/search/?api=1&query=%EA%B5%AC%EB%A3%A1%EB%A7%88%EC%9D%84',
      use: '주거 (무허가 판자촌)',
      floorCount: 1,
      heightMeters: DIMS.height,
      constructionType: '떡솜·비닐·합판 단층 가건물 밀집 (시연용 단순화 모델)',
      renovationNotes: '집 번호·배치는 시연용 가정 — 실제 대응 시 주민협의회·SH 자료로 확인',
      nearbyStations: createGuryongStations(),
      accessRoads: ['양재대로 — 마을 입구 진입로 (소방차는 여기까지, 개포펌프·수서펌프·삼성100)', '서측 공터 진입로 (역삼펌프·삼성탱크)', '동측 마을길 (영동펌프)', '남측 구룡산 연접부 — 산불 방어선 (서초펌프·가락펌프)'],
    },
    facts: [
      { id: 'fact-gr-loc', category: 'location', statement: '구룡마을 2지구 2-07호 판잣집 (서울 강남구 개포동 567-1 일원).', provenance: 'observation', confidence: 'confirmed_report', floor: 1, roomId: 'gr-2-07', areaLabel: '2-07호', reportedBy: '신고자', createdAt: ts(4000), buildingRevision: REV },
      { id: 'fact-gr-fire', category: 'fire_smoke', statement: '2-07호 떡솜 지붕에서 불길, 옆집 2-08호 지붕으로 번지는 중. 검은 연기가 골목을 덮음.', provenance: 'observation', confidence: 'confirmed_report', floor: 1, roomId: 'gr-2-07', areaLabel: '2-07 → 2-08', reportedBy: '신고자', createdAt: ts(6000), buildingRevision: REV },
      { id: 'fact-gr-people', category: 'people_life_risk', statement: '구조대상자 20명: 고령자 다수(와상 1명, 거동 불편 1명), 아동 1명, 연락 안 되는 1명.', provenance: 'observation', confidence: 'confirmed_report', floor: 1, areaLabel: '2지구 일대', reportedBy: '신고자', createdAt: ts(35000), buildingRevision: REV },
      { id: 'fact-gr-haz', category: 'hazards', statement: '집마다 LPG통, 떡솜·비닐 지붕, 노후 전선. 마을 안 소화전 부족.', provenance: 'document', confidence: 'uncertain', floor: 1, sourceId: PLAN_ID, reportedBy: 'AI 위험요소 조사', createdAt: ts(60000), buildingRevision: REV },
    ],
    peopleSummary,
    sources: [plan],
    scene,
    weather: {
      temperatureCelsius: -2,
      relativeHumidity: 30,
      windSpeedKmh: 18,
      windGustKmh: 28,
      windDirectionFromDeg: 315,
      windCardinalFrom: 'NW',
      conditionText: '맑음 · 건조 (시연용 가정값)',
      conditionType: 'CLEAR',
      precipitationText: '강수 없음',
      placeName: '서울 강남구 개포동 (시연용 가정값)',
      observationTime: new Date(now - 300000).toISOString(),
      sourceName: '시연용 가정값',
      sourceUrl: null,
      buildingRevision: REV,
    },
    timeline: [
      { id: 'evt-gr-call-1', type: 'caller_utterance', speaker: '신고자', speakerRole: 'caller', text: '119죠? 구룡마을이에요, 2지구! 옆집 판잣집 지붕에서 불이 확 올라와요. 바람 때문에 옆집으로 막 번지고 있어요!', createdAt: ts(4000), buildingRevision: REV },
      { id: 'evt-gr-ct-1', type: 'call_taker_utterance', speaker: 'AI 접수요원', speakerRole: 'call_taker', text: '개포동 구룡마을 2지구 주택 화재로 접수했습니다. 소방차가 출동합니다. 지금 계신 곳은 안전한가요? 불난 집과 주변 집에 아직 사람이 있나요?', createdAt: ts(11000), buildingRevision: REV },
      {
        id: 'evt-gr-trace-1',
        type: 'research_trace',
        speaker: 'FireSight 조사 AI',
        speakerRole: 'research_orchestrator',
        text: '**구룡마을 2지구**(개포동 567-1 일원) 위치와 **마을 입구 진입로**를 확인하고, 떡솜·비닐 판잣집과 LPG통 위험, 2026년 두 차례 대형 화재 이력, 북서풍·건조 기상을 조사했습니다. 시연용 배치도로 **판잣집 17채** 3D를 만듭니다.',
        createdAt: ts(14000),
        buildingRevision: REV,
        traceData: trace,
      },
      { id: 'evt-gr-call-2', type: 'caller_utterance', speaker: '신고자', speakerRole: 'caller', text: '우리 골목에 스무 명쯤 살아요. 거의 다 할머니 할아버지예요. 2-03호 할머니는 누워만 계시고, 2-08호엔 애기 있는 가족 세 명이 있어요. 2-17호 아저씨는 전화를 안 받아요.', createdAt: ts(32000), buildingRevision: REV },
      { id: 'evt-gr-ct-2', type: 'call_taker_utterance', speaker: 'AI 접수요원', speakerRole: 'call_taker', text: '구조대상자 20명(와상 1명, 아동 1명, 연락 안 됨 1명)으로 기록했습니다. 바람이 북서쪽에서 불어요 — 연기 반대편인 **마을 입구 쪽**으로 대피하시고, 가스통 근처로는 가지 마세요.', createdAt: ts(42000), buildingRevision: REV },
      {
        id: 'evt-gr-model-1',
        type: 'model_update',
        speaker: 'FireSight 3D 모델러',
        speakerRole: 'firesight_ai',
        text: '**구룡마을 2지구** 3D를 만들고(시연용 배치도), 최초 출동대를 배치했습니다: 소방차는 **마을 입구까지만**, 북서쪽 바람 위로 **현장지휘소·임시응급의료소**.',
        createdAt: ts(70000),
        buildingRevision: REV,
        modelUpdate: {
          updateId: 'mu-gr-1',
          buildingRevision: REV,
          summary: '**구룡마을 2지구** 3D · 화점 **2-07호** → 2-08호 지붕 확대 · 소방차 마을 입구 배치 · **임시응급의료소** 양재대로변',
          focusElementId: 'gr-2-07',
          focusFloor: 1,
          sourceRefs: [{ sourceId: PLAN_ID, title: 'GURYONG_2지구_시연용_배치도.svg', page: 1 }],
          quarantinedCount: 0,
        },
      },
      {
        id: 'evt-gr-field-1',
        type: 'field_report',
        speaker: '개포펌프 · 선착대장',
        speakerRole: 'responder',
        text: '개포펌프 현장도착, 개포펌프 현장지휘. 골목 좁아 소방차 마을 안 진입 불가 — 마을 입구에서 수관 3선 연장. 2-07호 화염, 2-08호 지붕으로 확대 중. 집마다 LPG통 확인, 관창 엄호 거리 유지.',
        createdAt: ts(90000),
        captureTime: ts(86000),
        buildingRevision: REV,
        fieldReport: {
          reportId: 'fr-gr-1',
          reporterName: '개포펌프 · 선착대장',
          captureTime: ts(86000),
          publishedAt: ts(90000),
          floor: 1,
          roomId: 'gr-2-07',
          placeLabel: '2-07호 판잣집',
          humanDescription: '선착대장 지휘선언(SOP 100 1.1). 골목 폭 약 2.5m — 소방차 진입 불가, 수관 3선 연장. 2-07호 떡솜 지붕 화염 → 2-08호 지붕으로 확대. LPG통 다수.',
          aiVisualSummary: '보고 내용이 **2-07호(`gr-2-07`)** 화점과 일치합니다. 북서풍으로 **2-08·2-13호** 방향 확대 — 바람 아래쪽 집 구조를 먼저.',
          deliveryStatus: 'delivered',
          linkedElementId: 'gr-2-07',
          buildingRevision: REV,
        },
      },
      {
        id: 'evt-gr-dispatch-1',
        type: 'team_message',
        speaker: '강남소방서 현장대응단장',
        speakerRole: 'dispatcher',
        text: ['**대응 1단계 발령** — 화재 취약지역(판자촌), 연소 확대 우려.', '현장지휘소 마을 입구(바람 불어오는 쪽, SOP 101). **세곡펌프 RIT 지정**(SOP 100 4.6), 진입 대원 명단 관리(SOP 201 3.7):', '', guryongDispatchTableMarkdown('level1'), '', `최초 ${GURYONG_UNIT_COUNTS.initial}대 + 1단계 ${GURYONG_UNIT_COUNTS.level1}대. 도착 시간은 ${GURYONG_ROUTE_NOTE}.`].join('\n'),
        createdAt: ts(100000),
        buildingRevision: REV,
      },
      {
        id: 'evt-gr-ai-1',
        type: 'ai_answer',
        speaker: 'FireSight',
        speakerRole: 'firesight_ai',
        text: [
          '### 구룡마을 2지구 화재 — 구조 우선순위',
          '바람(북서풍) 아래쪽·거동 불편자부터 (SOP 202·203):',
          '',
          '| 순서 | 집 | 인원 | 이유 |',
          '| :--- | :--- | :--- | :--- |',
          '| 1 | **2-08호** (`gr-2-08`) | 3명 (아동 1) | 지붕으로 불 확대 중 — 바람 아래쪽 |',
          '| 2 | **2-06호** (`gr-2-06`) | 2명 (거동 불편) | 화점 바로 옆 |',
          '| 3 | **2-03호** (`gr-2-03`) | 1명 (와상) | 들것 필요 — 구조대 2명 |',
          '| 4 | **2-02·2-13호** | 4명 | 연기 유입 |',
          '| 5 | 나머지 집 | 9명 | 자력 대피 유도 |',
          '| - | **위치 미상** | 1명 (2-17호) | 서초100 도착 후 검색 |',
        ].join('\n'),
        createdAt: ts(110000),
        buildingRevision: REV,
        sourceCitations: [{ sourceId: PLAN_ID, title: '구룡마을 2지구 시연용 배치도', page: 1, elementId: 'gr-2-08' }],
        considerationsForDispatch: [
          '**LPG통**: 관창 엄호 거리 유지, 노출된 가스통은 냉각 또는 밖으로 이동.',
          '**지붕 붕괴**: 불탄 떡솜 지붕 아래로 진입 금지 — 진입 대원 2인 1조, **세곡펌프 RIT** 지휘소 대기.',
          '**용수**: 마을 안 소화전 부족 — **삼성탱크 중계 급수**.',
          '**산림**: 남측 구룡산 연접부 방어선 (2단계 시 서초펌프·가락펌프).',
        ],
      },
      {
        id: 'evt-gr-field-2',
        type: 'field_report',
        speaker: '삼성100 · 구조대장',
        speakerRole: 'responder',
        text: '삼성100 구조 진행 — 2-06호 고령 부부 2명, 2-03호 와상 할머니 들것으로 구조, 2-02호 2명·2-01호 1명 대피 완료. 현재 **9명 구조**, 2-08호 가족 3명 구조 중.',
        createdAt: ts(130000),
        captureTime: ts(126000),
        buildingRevision: REV,
        fieldReport: {
          reportId: 'fr-gr-2',
          reporterName: '삼성100 · 구조대장',
          captureTime: ts(126000),
          publishedAt: ts(130000),
          floor: 1,
          roomId: 'gr-2-03',
          placeLabel: '2-03호 판잣집',
          humanDescription: '2-06호 2명, 2-03호 와상 1명(들것), 2-02호 2명, 2-01호 1명, 2-11호 신고자 가족 2명 + 1명 자력 대피 — 9명 구조. 임시응급의료소 인계.',
          aiVisualSummary: '구조 **9명 / 20명**. 남은 11명 중 **2-08호 3명**이 가장 급합니다(지붕 화염).',
          deliveryStatus: 'delivered',
          linkedElementId: 'gr-2-03',
          buildingRevision: REV,
        },
      },
      {
        id: 'evt-gr-dispatch-2',
        type: 'team_message',
        speaker: '강남소방서장 · 긴급구조통제단장',
        speakerRole: 'dispatcher',
        text: ['**대응 2단계 발령** — 구조대상자 20명, 구룡산 연접부로 확대 우려. 강남소방서장 지휘권 인수(SOP 102).', '인접 **서초·송파** 소방력 출동:', '', guryongDispatchTableMarkdown('level2'), '', `총 ${GURYONG_UNIT_COUNTS.total}대. 1차 상황판단회의 소집(SOP 106).`].join('\n'),
        createdAt: ts(150000),
        buildingRevision: REV,
      },
      {
        id: 'evt-gr-field-3',
        type: 'field_report',
        speaker: '수서펌프 · 대장',
        speakerRole: 'responder',
        text: '수서펌프 2-08호 진입, 관창 엄호 중 — 삼성100이 가족 3명 구조, 마을 입구로 이동. 구조 **15명**. 2-08호 지붕 화염 강해짐, 관창수·관창보조 2-08호 뒤편 잔불 진압 중.',
        createdAt: ts(170000),
        captureTime: ts(166000),
        buildingRevision: REV,
        fieldReport: {
          reportId: 'fr-gr-3',
          reporterName: '수서펌프 · 대장',
          captureTime: ts(166000),
          publishedAt: ts(170000),
          floor: 1,
          roomId: 'gr-2-08',
          placeLabel: '2-08호 판잣집',
          humanDescription: '2-08호 가족 3명(아동 1) 구조 — 구조 15명. 관창수·관창보조 2-08호 뒤편 진입.',
          aiVisualSummary: '**2-08호 지붕**은 이미 불이 건너간 떡솜 지붕입니다 — **붕괴 위험**, 진입 대원 퇴로(마을 안길) 확인하세요.',
          deliveryStatus: 'delivered',
          linkedElementId: 'gr-2-08',
          buildingRevision: REV,
        },
      },
    ],
  };
}
