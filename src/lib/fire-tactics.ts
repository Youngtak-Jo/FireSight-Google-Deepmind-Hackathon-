/**
 * 진압 전술·대원 위험요인 분석 (지휘관 보고용)
 *
 * 건물 밀폐도, 구조대상자, 날씨, 화재 성상, 내부 가연물, 추정 발화 원인을 묶어
 *  - 진압대: SOP 100 3.2 전략(공격·공격적 방어·방어적 공격·방어)과 진압 기법 추천
 *  - 구조대: 플래시오버·백드래프트 등 SOP 210 특수현상과 붕괴·감전·가스 위험요인
 * 을 정리한다. 모든 항목에 근거 조항을 붙이고, 판단은 현장지휘관이 한다.
 *
 * 근거: 소방청 재난현장 표준작전절차(SOP) 100·200~217·221·232·238
 * 순수 함수 — 서버·화면·테스트가 같은 결과를 본다.
 */
import type { IncidentState, SceneRoom } from './incident-engine.ts';
import type { VictimSearchAssessment } from './victim-search.ts';

export type EnclosureLevel = 'open' | 'partial' | 'sealed';
export type FireStage = 'smoldering' | 'incipient' | 'growth' | 'fully_developed' | 'decay';
export type Strategy = 'offensive' | 'offensive_defense' | 'defensive_offense' | 'defensive';
export type RiskLevel = 'high' | 'medium' | 'low';
export type Team = '진압' | '구조' | '공통';

/** 현장 대원이 눈으로 확인해 보고하는 위험 징후 */
export const SIGN_LABELS = {
  pulsing_smoke: '연기가 틈으로 들락날락 (맥동)',
  whistling: '틈새 휘파람 소리·진동',
  stained_windows: '유리창 안쪽 검은 그을음·기름막',
  hot_door: '문·손잡이가 뜨거움',
  rollover: '천장 쪽 불꽃 (롤오버)',
  smoke_lowering: '고온의 짙은 연기층이 빠르게 내려옴',
  thermal_350: '열화상 천장 온도 350℃ 이상',
  cracking: '균열음·폭음·건물 진동',
  spalling: '콘크리트 박리·벽체 균열',
  gas_smell: '가스 냄새',
  electric_arc: '전기 불꽃·아크',
} as const;
export type SignId = keyof typeof SIGN_LABELS;
export const SIGN_IDS = Object.keys(SIGN_LABELS) as SignId[];
/** 징후 보고로 사건 기록에 남기는 메시지 id 앞부분 */
export const TACTICS_EVENT_PREFIX = 'evt-tactics-';

export interface TacticsObservations {
  signs: SignId[];
  /** 현장에서 직접 판단한 밀폐도 (없으면 자동 추정) */
  enclosure?: EnclosureLevel;
  /** 현장에서 직접 판단한 화재 단계 (없으면 자동 추정) */
  stage?: FireStage;
  /** 구조대상자 수 정정 (없으면 신고 집계) */
  victims?: number;
  note?: string;
  updatedAt?: string;
  reportedBy?: string;
  /** 웨어러블캠·현장영상 AI가 최근 본 징후 (scene-video.ts) */
  videoSigns?: Array<{ sign: SignId; feedId: string; unit: string; at: string }>;
}

export interface Judgement<T> {
  value: T;
  label: string;
  reasons: string[];
  /** 'field' = 현장 보고, 'estimate' = 자동 추정 */
  source: 'field' | 'estimate';
}

export interface FuelItem {
  label: string;
  fireClass: 'A' | 'B' | 'C' | 'D' | 'K' | '가스';
  where: string;
  note?: string;
}

export interface TacticItem {
  id: string;
  team: Team;
  title: string;
  detail: string;
  priority: 1 | 2 | 3;
  basis: string[];
}

export interface CrewRisk {
  id: string;
  name: string;
  level: RiskLevel;
  why: string[];
  /** 대원이 지켜볼 징후 */
  watchFor: string[];
  /** 현장에서 이미 보고된 징후 */
  observed: string[];
  actions: string[];
  basis: string[];
}

export interface TacticsAssessment {
  generatedAt: string;
  location: string;
  enclosure: Judgement<EnclosureLevel>;
  stage: Judgement<FireStage>;
  victims: { count: number; unknownLocation: number; notes: string[]; source: 'field' | 'estimate' };
  fuels: FuelItem[];
  fuelLoad: '낮음' | '보통' | '높음';
  toxicGases: string[];
  cause: { summary: string; reasons: string[]; caution: string };
  weather: { summary: string; notes: string[] };
  strategy: Judgement<Strategy> & { basis: string };
  tactics: TacticItem[];
  crewRisks: CrewRisk[];
  observedSigns: SignId[];
  assumptions: string[];
}

export const ENCLOSURE_LABEL: Record<EnclosureLevel, string> = {
  open: '개방 (공기 유입 충분)',
  partial: '부분 밀폐',
  sealed: '밀폐 (공기 부족)',
};

export const STAGE_LABEL: Record<FireStage, string> = {
  smoldering: '훈소 (환기 부족, 불꽃 없이 연기)',
  incipient: '초기',
  growth: '성장기 (플래시오버 이전)',
  fully_developed: '최성기',
  decay: '감퇴기',
};

export const STRATEGY_LABEL: Record<Strategy, string> = {
  offensive: '공격',
  offensive_defense: '공격적 방어',
  defensive_offense: '방어적 공격',
  defensive: '방어',
};

const STRATEGY_MEANING: Record<Strategy, string> = {
  offensive: '신속한 문제해결을 위한 적극적 공격 중심 (화점 진압)',
  offensive_defense: '진압 위주로 우선, 동시에 방어활동을 위한 예비 수단 준비',
  defensive_offense: '화재확산 방지 위주로 우선, 동시에 화점공격 진압자원 배치',
  defensive: '화재 확산을 방지하는 것에 한정하여 자원 활용',
};

const RISK_ORDER: Record<RiskLevel, number> = { high: 0, medium: 1, low: 2 };

const has = (text: string, re: RegExp) => re.test(text);

/** 방향(도)을 한국어 16방위로 (0 = 북) */
export function compass16(deg: number): string {
  const names = ['북', '북북동', '북동', '동북동', '동', '동남동', '남동', '남남동', '남', '남남서', '남서', '서남서', '서', '서북서', '북서', '북북서'];
  return names[Math.round((((deg % 360) + 360) % 360) / 22.5) % 16];
}

const floorName = (f: number) => (f < 0 ? `지하${-f}층` : `${f}층`);

function roomsById(state: IncidentState): Map<string, SceneRoom> {
  const m = new Map<string, SceneRoom>();
  for (const f of state.scene.floors) for (const r of f.rooms) m.set(r.id, r);
  return m;
}

/** 판단에 쓰는 글(사실·현장보고·대원 메시지·가정)을 한데 모은다 */
function reportText(state: IncidentState): string {
  const parts: string[] = [];
  for (const f of state.facts) if (!f.supersededById) parts.push(f.statement);
  for (const z of state.scene.fireZones) parts.push(z.areaLabel, z.movementNote ?? '');
  for (const e of state.timeline) {
    // 징후 체크로 만든 기록은 제외 (체크를 풀면 바로 반영되도록 — 징후는 observations로 받는다)
    if (e.obsoleteBuildingRevision || e.id.startsWith(TACTICS_EVENT_PREFIX)) continue;
    if (e.type === 'field_report' || e.type === 'team_message' || e.type === 'caller_utterance') {
      parts.push(e.text, e.fieldReport?.humanDescription ?? '');
    }
  }
  return parts.join('\n');
}

/** 현장 보고 글에서 위험 징후를 찾아낸다 (대원이 체크하지 않아도 보고에 있으면 반영) */
export function signsFromText(text: string): SignId[] {
  const out = new Set<SignId>();
  if (has(text, /연기[가는]?\s*(들락날락|맥동|빨려)/)) out.add('pulsing_smoke');
  if (has(text, /휘파람|쉭쉭/)) out.add('whistling');
  if (has(text, /유리(창)?[^.\n]{0,8}(그을|검게|기름막)/)) out.add('stained_windows');
  if (has(text, /(문|손잡이)[^.\n]{0,6}(뜨겁|고온)/)) out.add('hot_door');
  if (has(text, /롤\s?오버|천장[^.\n]{0,6}불꽃/)) out.add('rollover');
  if (has(text, /연기[^.\n]{0,6}(하강|내려|깔리)/)) out.add('smoke_lowering');
  if (has(text, /(3[5-9]\d|[4-9]\d\d)\s*℃/)) out.add('thermal_350');
  if (has(text, /균열음|폭음|진동/)) out.add('cracking');
  if (has(text, /박리|벽[^.\n]{0,4}균열/)) out.add('spalling');
  if (has(text, /가스\s*냄새|가스\s*누출/)) out.add('gas_smell');
  if (has(text, /아크|스파크|전기\s*불꽃/)) out.add('electric_arc');
  return [...out];
}

interface Context {
  state: IncidentState;
  text: string;
  fireFloor: number | null;
  underground: boolean;
  fireRoom?: SceneRoom;
  nearRooms: SceneRoom[];
  flames: boolean;
  maxFlame: number;
  maxSmoke: number;
  blackSmoke: boolean;
  smokeOnlySpaces: number;
  elapsedMin: number | null;
  signs: Set<SignId>;
  /** 영상으로만 확인된 징후 → 본 단위 */
  videoOnly: Map<SignId, string[]>;
}

function buildContext(state: IncidentState, obs: TacticsObservations | undefined, now: number): Context {
  const zones = state.scene.fireZones;
  const flameZones = zones.filter((z) => z.hasFlames);
  const origin = flameZones.sort((a, b) => b.flameIntensity - a.flameIntensity)[0] ?? zones[0];
  const rooms = roomsById(state);
  const fireRoom = origin?.roomId ? rooms.get(origin.roomId) : undefined;
  const nearRooms = fireRoom
    ? [fireRoom, ...fireRoom.connectedRoomIds.map((id) => rooms.get(id)).filter((r): r is SceneRoom => !!r)]
    : [];
  const reported = zones.map((z) => Date.parse(z.reportedAt)).filter(Number.isFinite);
  const text = reportText(state);
  const manual = new Set<SignId>([...signsFromText(text), ...(obs?.signs ?? [])]);
  const videoOnly = new Map<SignId, string[]>();
  for (const v of obs?.videoSigns ?? []) {
    if (manual.has(v.sign)) continue;
    const units = videoOnly.get(v.sign) ?? [];
    if (!units.includes(v.unit)) units.push(v.unit);
    videoOnly.set(v.sign, units);
  }
  const signs = new Set<SignId>([...manual, ...videoOnly.keys()]);
  return {
    state,
    text,
    fireFloor: origin ? origin.floor : null,
    underground: origin ? origin.floor < 0 : false,
    fireRoom,
    nearRooms,
    flames: flameZones.length > 0,
    maxFlame: Math.max(0, ...zones.map((z) => (z.hasFlames ? z.flameIntensity : 0))),
    maxSmoke: Math.max(0, ...zones.map((z) => z.smokeDensity)),
    blackSmoke: zones.some((z) => z.smokeColor === 'black' && z.smokeDensity >= 0.6),
    smokeOnlySpaces: zones.filter((z) => !z.hasFlames && z.smokeDensity >= 0.5).length,
    elapsedMin: reported.length ? Math.max(0, (now - Math.min(...reported)) / 60000) : null,
    signs,
    videoOnly,
  };
}

/* ───────────── 상황 판단 ───────────── */

export function judgeEnclosure(c: Context, obs?: TacticsObservations): Judgement<EnclosureLevel> {
  if (obs?.enclosure) {
    return { value: obs.enclosure, label: ENCLOSURE_LABEL[obs.enclosure], reasons: ['현장 대원 판단'], source: 'field' };
  }
  let score = 0;
  const reasons: string[] = [];
  const b = c.state.building;
  const assume = c.state.scene.scenarioAssumptions;
  if (c.underground) {
    score += 45;
    reasons.push(`${floorName(c.fireFloor!)} 화재 — 외부 개구부가 적고 출입구가 배연구 역할 (SOP 217 1.1~1.2)`);
  }
  if (c.fireRoom) {
    if (c.fireRoom.windows.length === 0) {
      score += 15;
      reasons.push(`화점 공간(${c.fireRoom.name})에 창문 없음`);
    } else if (!c.underground) {
      score -= 15;
      reasons.push(`화점 공간에 창문 ${c.fireRoom.windows.length}개`);
    }
  }
  if (b && has(`${b.use} ${b.constructionType}`, /창고|물류|냉동|샌드위치|무창/)) {
    score += 20;
    reasons.push('창고·무창 구조 — 개구부가 거의 없음 (SOP 210 10.2)');
  }
  if (has(c.text, /밀폐|창문[^.\n]{0,4}닫|개구부[^.\n]{0,4}없/)) {
    score += 15;
    reasons.push('보고: 밀폐·창문 닫힘');
  }
  if (has(c.text, /창문[^.\n]{0,6}(깨|파손|열려)|유리[^.\n]{0,4}파손/)) {
    score -= 15;
    reasons.push('보고: 창문 파손·개방');
  }
  if (has(assume.openingsAssumptions, /열려|막힘 없이/)) {
    score -= 10;
    reasons.push('출입구가 열려 큰 공간과 이어져 있음 (가정)');
  }
  if (has(c.text, /제연설비\s*(가동|작동)/)) {
    score -= 10;
    reasons.push('제연설비 가동 중 (방재센터 확인)');
  }
  const value: EnclosureLevel = score >= 60 ? 'sealed' : score >= 30 ? 'partial' : 'open';
  return { value, label: ENCLOSURE_LABEL[value], reasons, source: 'estimate' };
}

export function judgeStage(c: Context, enclosure: EnclosureLevel, obs?: TacticsObservations): Judgement<FireStage> {
  if (obs?.stage) return { value: obs.stage, label: STAGE_LABEL[obs.stage], reasons: ['현장 대원 판단'], source: 'field' };
  const reasons: string[] = [];
  let value: FireStage;
  if (has(c.text, /불길[^.\n]{0,6}(약해|잦아)|잔화/)) {
    value = 'decay';
    reasons.push('보고: 불길 약해짐·잔화');
  } else if (has(c.text, /전면\s*연소|최성기|창[^.\n]{0,8}화염\s*분출|건물\s*전체/) || c.maxFlame >= 0.95) {
    value = 'fully_developed';
    reasons.push('전면 연소·개구부 화염 분출');
  } else if (!c.flames) {
    if (enclosure !== 'open' && c.blackSmoke) {
      value = 'smoldering';
      reasons.push('불꽃은 안 보이고 짙은 검은 연기 — 산소 부족 상태일 수 있음');
    } else {
      value = 'incipient';
      reasons.push('불꽃 보고 없음, 연기만 보고');
    }
  } else if (c.maxFlame < 0.4) {
    value = 'incipient';
    reasons.push('국부적 화염');
  } else {
    value = 'growth';
    reasons.push(`화염 세기 ${Math.round(c.maxFlame * 100)}% — 국부 화재에서 확대 중`);
    if (c.signs.has('smoke_lowering') || c.signs.has('rollover')) reasons.push('연기층 하강·롤오버 — 플래시오버 전조 (SOP 210 1.2·3.3)');
  }
  if (c.elapsedMin !== null) reasons.push(`최초 보고 후 약 ${Math.round(c.elapsedMin)}분 경과`);
  return { value, label: STAGE_LABEL[value], reasons, source: 'estimate' };
}

const FUEL_RULES: Array<{ re: RegExp; label: string; fireClass: FuelItem['fireClass']; note?: string; gas?: string[] }> = [
  { re: /식용유|튀김/, label: '식용유', fireClass: 'K', note: '물 직사주수 시 기름 비산·화염 확대' },
  { re: /기름때|덕트/, label: '배기 덕트 기름때', fireClass: 'K', note: '덕트 따라 천장 속·다른 점포로 확대' },
  { re: /도시가스|LPG|LNG|가스\s*(배관|화구|용기)/, label: '가스 배관·화구', fireClass: '가스', note: '누출 시 폭발 — 차단 확인 전 주의' },
  { re: /의류|잡화|섬유|침구|매트리스/, label: '의류·섬유', fireClass: 'A', note: '연소 빠르고 연기 많음', gas: ['일산화탄소(CO)', '시안화수소(HCN)'] },
  { re: /목재|가구|테이블|합판/, label: '목재 가구', fireClass: 'A', gas: ['일산화탄소(CO)'] },
  { re: /흡음재|우레탄|스티로폼|EPS|샌드위치\s*패널|단열재/, label: '천장 흡음재·단열재', fireClass: 'A', note: '열분해 가스가 천장에 쌓임 — 롤오버·연기폭발', gas: ['시안화수소(HCN)', '일산화탄소(CO)'] },
  { re: /플라스틱|PVC|전선|케이블/, label: '플라스틱·전선 피복', fireClass: 'A', gas: ['염화수소(HCl)'] },
  { re: /종이|서적|도서/, label: '종이·서적', fireClass: 'A' },
  { re: /리튬|배터리|ESS|UPS|전기차/, label: '리튬이온 배터리', fireClass: 'C', note: '재발화·폭발, 냉각 장기화 (SOP 238)', gas: ['불화수소(HF)'] },
  { re: /서버|전산|분전반|변전|수배전|화재\s*수신기|방송\s*설비/, label: '전기·통신 설비', fireClass: 'C', note: '전원 차단 확인 전 주수 금지 (SOP 206 2.7)' },
  { re: /유류|휘발유|경유|인화성\s*액체|위험물|시너|페인트/, label: '인화성 액체', fireClass: 'B', note: '포 소화, 풀 파이어 (SOP 210 5)' },
  { re: /금속분|나트륨|마그네슘|알루미늄\s*분|칼륨/, label: '금수성 물질', fireClass: 'D', note: '주수 금지 (SOP 206 2.4·SOP 221)' },
];

export function judgeFuels(c: Context): { fuels: FuelItem[]; load: TacticsAssessment['fuelLoad']; gases: string[] } {
  const found = new Map<string, FuelItem>();
  const gases = new Set<string>(['일산화탄소(CO)']);
  const scan = (text: string, where: string) => {
    for (const r of FUEL_RULES) {
      if (r.re.test(text) && !found.has(r.label)) {
        found.set(r.label, { label: r.label, fireClass: r.fireClass, where, note: r.note });
        for (const g of r.gas ?? []) gases.add(g);
      }
    }
  };
  for (const r of c.nearRooms) scan([...(r.materials ?? []), ...(r.hazards ?? [])].join(' '), r.name);
  // 같은 층에서 연기가 퍼진 공간 (확대 시 가연물)
  const rooms = roomsById(c.state);
  for (const z of c.state.scene.fireZones) {
    const r = z.roomId ? rooms.get(z.roomId) : undefined;
    if (r) scan([...(r.materials ?? []), ...(r.hazards ?? [])].join(' '), r.name);
  }
  if (c.fireFloor !== null) {
    const floor = c.state.scene.floors.find((f) => f.level === c.fireFloor);
    for (const r of floor?.rooms ?? []) scan([...(r.materials ?? []), ...(r.hazards ?? [])].join(' '), `${r.name} (확대 시)`);
  }
  scan(c.state.scene.scenarioAssumptions.fuelAssumptions, '가정');
  for (const f of c.state.facts) if (f.category === 'hazards' && !f.supersededById) scan(f.statement, '현장 정보');
  const fuels = [...found.values()];
  const heavy = fuels.filter((f) => ['K', 'B', 'D', '가스'].includes(f.fireClass) || /의류|흡음재|배터리/.test(f.label)).length;
  const load = heavy >= 3 || fuels.length >= 6 ? '높음' : fuels.length >= 2 ? '보통' : '낮음';
  return { fuels, load, gases: [...gases] };
}

export function judgeCause(c: Context, fuels: FuelItem[]): TacticsAssessment['cause'] {
  const caution = '진압 전술 판단을 위한 추정입니다. 발화 원인은 화재조사관이 감식으로 확정합니다 — 발화 지점 주변 과잉 주수·파괴 자제.';
  const labels = new Set(fuels.map((f) => f.label));
  const where = c.fireRoom?.name ?? '화점';
  const reasons: string[] = [];
  if (c.fireRoom?.type === 'kitchen' || labels.has('식용유')) {
    if (labels.has('식용유')) reasons.push('주방 튀김기 식용유');
    if (labels.has('배기 덕트 기름때')) reasons.push('배기 덕트 기름때 · 연기가 덕트를 따라 이동');
    if (labels.has('가스 배관·화구')) reasons.push('도시가스 화구');
    return {
      summary: labels.has('배기 덕트 기름때')
        ? `${where} — 조리 중 식용유 과열 → 배기 덕트 기름때 착화 추정`
        : `${where} — 조리 중 식용유 과열 추정`,
      reasons,
      caution,
    };
  }
  if (labels.has('리튬이온 배터리')) return { summary: `${where} — 배터리 열폭주 추정`, reasons: ['리튬이온 배터리 보관·충전'], caution };
  if (labels.has('전기·통신 설비') && c.fireRoom && /server|mechanical/.test(c.fireRoom.type))
    return { summary: `${where} — 전기적 요인 추정`, reasons: ['전기·통신 설비 집중'], caution };
  if (has(c.text, /방화|인화성\s*액체\s*냄새|기름\s*냄새/)) return { summary: '방화 의심 — 현장 보존·경찰 통보', reasons: ['인화성 액체 냄새 보고'], caution };
  return { summary: '원인 정보 부족 — 관계자·방재센터 확인 필요', reasons: [], caution };
}

export function judgeWeather(c: Context): TacticsAssessment['weather'] {
  const w = c.state.weather;
  const notes: string[] = [];
  const windKmh = w.windSpeedKmh ?? null;
  const parts: string[] = [];
  if (w.windDirectionFromDeg !== null && windKmh !== null) parts.push(`${compass16(w.windDirectionFromDeg)}풍 ${Math.round(windKmh)}km/h`);
  if (w.relativeHumidity !== null) parts.push(`습도 ${Math.round(w.relativeHumidity)}%`);
  if (w.temperatureCelsius !== null) parts.push(`${Math.round(w.temperatureCelsius)}℃`);
  if (c.underground) {
    notes.push('지하 화재 — 바깥 바람 영향은 작고 건물 안 급기·배기 흐름이 진입 방향을 정함 (SOP 216 2.9)');
  } else if (w.windDirectionFromDeg !== null) {
    const up = compass16(w.windDirectionFromDeg);
    const down = compass16(w.windDirectionFromDeg + 180);
    notes.push(`바람을 등지는 ${up}쪽에서 진입·주수, 바람이 가는 ${down}쪽 인접 건물 연소 확대 경계 (SOP 214 2.4.4)`);
  }
  const gust = Math.max(windKmh ?? 0, w.windGustKmh ?? 0);
  if (gust >= 30) notes.push(`돌풍 ${Math.round(gust)}km/h — 비화 경계, 고가·굴절차 붐 풍압 주의 (SOP 214 2.4.3·SOP 209 1.3)`);
  if (w.relativeHumidity !== null && w.relativeHumidity < 35) notes.push('건조 — 불씨 날림(비화)으로 주변 착화 쉬움');
  if (w.temperatureCelsius !== null && w.temperatureCelsius <= 0) notes.push('영하 — 호스·노면 결빙, 대원 미끄럼 주의');
  if (w.temperatureCelsius !== null && w.temperatureCelsius >= 30) notes.push('고온 — 대원 열 스트레스, 교대·휴식처 운영 (SOP 201 3.5)');
  return { summary: parts.join(' · ') || '날씨 정보 없음', notes };
}

function judgeVictims(c: Context, obs?: TacticsObservations): TacticsAssessment['victims'] {
  const p = c.state.peopleSummary;
  if (typeof obs?.victims === 'number') {
    return { count: obs.victims, unknownLocation: 0, notes: ['현장 대원 정정'], source: 'field' };
  }
  const notes = p.entries
    .filter((e) => e.count > 0)
    .map((e) => `${e.label} ${e.count}명${e.mobilityOrInjury ? ` (${e.mobilityOrInjury})` : ''}`);
  return { count: p.totalReported, unknownLocation: p.unknownLocationCount, notes, source: 'estimate' };
}

/* ───────────── 대원 위험요인 (SOP 210 등) ───────────── */

function observedOf(c: Context, ids: SignId[]): string[] {
  return ids
    .filter((s) => c.signs.has(s))
    .map((s) => (c.videoOnly.has(s) ? `${SIGN_LABELS[s]} (영상·${c.videoOnly.get(s)!.join('·')})` : SIGN_LABELS[s]));
}

function raise(level: RiskLevel, observed: string[]): RiskLevel {
  return observed.length ? 'high' : level;
}

export function judgeCrewRisks(
  c: Context,
  enc: EnclosureLevel,
  stage: FireStage,
  fuels: FuelItem[],
  load: TacticsAssessment['fuelLoad'],
  gases: string[]
): CrewRisk[] {
  const risks: CrewRisk[] = [];
  const labels = new Set(fuels.map((f) => f.label));
  const ceilingFuel = labels.has('천장 흡음재·단열재') || labels.has('배기 덕트 기름때');

  // 1. 플래시오버 (SOP 210 1·3)
  {
    const obs = observedOf(c, ['rollover', 'smoke_lowering', 'hot_door']);
    let level: RiskLevel = 'low';
    const why: string[] = [];
    if (stage === 'growth') {
      level = load === '높음' || enc !== 'open' ? 'high' : 'medium';
      why.push('성장기 화재 — 최성기로 넘어가는 과도기 직전');
    } else if (stage === 'incipient') {
      level = 'medium';
      why.push('초기 화재지만 가연물이 많으면 빠르게 성장');
    }
    if (load === '높음') why.push('주변 가연물 많음');
    if (ceilingFuel) why.push('천장 속 가연물·덕트 — 롤오버가 플래시오버 전조');
    if (stage !== 'fully_developed' && stage !== 'decay') {
      risks.push({
        id: 'flashover',
        name: '플래시오버',
        level: raise(level, obs),
        why,
        watchFor: ['천장 쪽 불꽃(롤오버)', '고온의 짙은 연기·연기층 급하강', '방수모 위로 열이 급격히 오름'],
        observed: obs,
        actions: [
          '복도 대기 중 천장 상태 관찰, 롤오버 징후 시 화재실 출입문을 닫음 (SOP 210 3.4~3.5)',
          '천장 쪽 짧게 끊어 분무주수로 연기층 냉각 후 전진 (SOP 206 2.2)',
          '자세를 낮추고 대피로 확보, 징후가 커지면 즉시 후퇴 (SOP 210 1.3)',
        ],
        basis: ['SOP 210 1', 'SOP 210 3'],
      });
    }
  }

  // 2. 백드래프트 (SOP 210 4, SOP 217 2.2~2.3)
  {
    const obs = observedOf(c, ['pulsing_smoke', 'whistling', 'stained_windows', 'hot_door']);
    const why: string[] = [];
    let level: RiskLevel = 'low';
    if (enc === 'sealed') {
      level = 'high';
      why.push('밀폐 공간 — 산소 부족으로 불완전 연소 가스가 쌓임');
    } else if (enc === 'partial') {
      level = 'medium';
      why.push('부분 밀폐 — 닫힌 점포·구획 안에 연소 가스 축적 가능');
    }
    if (stage === 'smoldering') {
      level = 'high';
      why.push('불꽃 없이 짙은 연기 — 문을 여는 순간 폭발적으로 연소할 수 있음');
    }
    if (c.underground) why.push('지하층 — 급격한 공기 유입 시 백드래프트 (SOP 217 2.2)');
    risks.push({
      id: 'backdraft',
      name: '백드래프트',
      level: raise(level, obs),
      why,
      watchFor: ['틈으로 연기가 들락날락(맥동)', '틈새 휘파람 소리·진동', '유리창 안쪽 검은 그을음·기름막', '문·손잡이 고온'],
      observed: obs,
      actions: [
        '닫힌 문·비상구는 화재 성상 확인 후 천천히 개방, 급기측으로 진입 (SOP 217 2.3)',
        '아래쪽 개구부 개방 금지, 상부(지붕·천장)를 먼저 열어 배연 (SOP 210 4.5)',
        '문을 열기 전 3D 주수로 완충지대를 만들고 문 옆에서 대기 (SOP 210 10.4)',
        '폭발적 화염에 대비한 대피로 확보 (SOP 210 4.5)',
      ],
      basis: ['SOP 210 4', 'SOP 217 2.2~2.3'],
    });
  }

  // 3. 화재가스발화 FGI (SOP 210 10)
  {
    const obs = observedOf(c, ['thermal_350']);
    const why: string[] = [];
    let level: RiskLevel = 'low';
    const bigSpace = c.state.scene.floors.some((f) => f.rooms.some((r) => /층고|대형|아트리움|광장/.test((r.materials ?? []).join(' '))));
    if (ceilingFuel) {
      level = 'medium';
      why.push('천장 속·덕트에 화재가스가 쌓이기 쉬움');
    }
    if (bigSpace) {
      level = 'medium';
      why.push('층고 높은 큰 공간 — 천장 아래 화재가스 축적');
    }
    if (c.smokeOnlySpaces >= 1 && c.flames) {
      why.push(`화염 없이 연기만 찬 공간 ${c.smokeOnlySpaces}곳 — 연기 영역 전체가 착화될 수 있음`);
      if (level === 'low') level = 'medium';
    }
    if (why.length) {
      risks.push({
        id: 'fgi',
        name: '화재가스발화 (FGI)',
        level: raise(level, obs),
        why,
        watchFor: ['열화상카메라 천장 온도 350℃ 이상', '천장·빈 공간·가벽 주변 연기 정체'],
        observed: obs,
        actions: [
          '열화상카메라로 천장 온도 확인, 350℃ 이상이면 신속히 대피 (SOP 210 10.5.4)',
          '장비 마찰·파괴·충격 불꽃 등 점화원 관리 (SOP 210 10.5.1)',
          '화재가스 농도를 낮추도록 배연, 높은 천장·빈 공간은 위험 징후로 간주 (SOP 210 10.5.2~3)',
        ],
        basis: ['SOP 210 10'],
      });
    }
  }

  // 4. 연기폭발 (SOP 210 11)
  if (enc !== 'open' && (c.smokeOnlySpaces >= 1 || ceilingFuel)) {
    const obs = observedOf(c, ['pulsing_smoke']);
    risks.push({
      id: 'smoke_explosion',
      name: '연기폭발',
      level: raise(enc === 'sealed' ? 'high' : 'medium', obs),
      why: ['화점과 떨어진 구획에 연기가 유입됨', labels.has('천장 흡음재·단열재') ? '흡음재·단열재 열분해 가스' : '밀폐 구획'].filter(Boolean),
      watchFor: ['화점이 아닌 구획에 짙은 연기가 차 있음', '연기 맥동'],
      observed: obs,
      actions: [
        '연기가 유입된 구획 진입 전 충분히 환기해 가연성 가스를 희석 (SOP 210 11.3)',
        '환기로 산소가 들어가면 폭발할 수 있으므로 진입대원과 환기 시점 공유 (SOP 210 11.4)',
      ],
      basis: ['SOP 210 11'],
    });
  }

  // 5. 플레임오버 — 통로 고립 (SOP 210 2)
  if (c.state.scene.fireZones.some((z) => /통로|복도/.test(z.areaLabel)) || c.nearRooms.some((r) => r.type === 'corridor')) {
    risks.push({
      id: 'flameover',
      name: '플레임오버 · 통로 고립',
      level: c.flames ? 'medium' : 'low',
      why: ['연기가 통로를 따라 이동 — 대원 뒤쪽에서 연소 확대 시 퇴로 차단'],
      watchFor: ['통로 벽·바닥 마감재로 화염이 빠르게 번짐', '뒤쪽 연기 농도 증가'],
      observed: [],
      actions: [
        '진입 경로에 라이트라인·로프 설치 (SOP 217 2.1)',
        '공기호흡기 잔압·무전 감도 수시 확인, 고립 시 호스 따라 탈출 (SOP 204)',
      ],
      basis: ['SOP 210 2', 'SOP 204', 'SOP 217 2.1'],
    });
  }

  // 6. 가스 폭발
  const lpgCans = has(c.text, /LPG\s*통|가스통/);
  if (labels.has('가스 배관·화구') || c.signs.has('gas_smell') || lpgCans) {
    const obs = observedOf(c, ['gas_smell']);
    const shut = has(c.text, /가스[^.\n]{0,8}(차단\s*완료|차단됨|잠금\s*확인)/);
    risks.push({
      id: 'gas',
      name: lpgCans ? 'LPG통 폭발' : '가스 누출·폭발',
      level: raise(lpgCans ? 'high' : shut ? 'low' : 'medium', obs),
      why: [lpgCans ? '집마다 LPG통 — 열을 받으면 폭발·화염 분출 (판자촌 화재 때 폭발음 다수 보도)' : shut ? '가스 차단 보고됨' : '도시가스·LPG 배관 — 차단 확인 안 됨'],
      watchFor: ['가스 냄새', '배관·화구 주변 불꽃이 꺼지지 않음'],
      observed: obs,
      actions: [
        '관계자·도시가스사에 중간밸브·메인 차단 확인 (SOP 200 3.2.1)',
        '문 개방 전 가스탐지기 작동 (SOP 213 2.3.1)',
      ],
      basis: ['SOP 200 3.2.1', 'SOP 213 2.3.1', 'SOP 214 2.2'],
    });
  }

  // 7. 감전
  if (labels.has('전기·통신 설비') || labels.has('리튬이온 배터리') || c.signs.has('electric_arc')) {
    const obs = observedOf(c, ['electric_arc']);
    risks.push({
      id: 'electric',
      name: '감전',
      level: raise(labels.has('리튬이온 배터리') ? 'high' : 'medium', obs),
      why: ['전기 설비·배터리 — 전원 차단 전 주수 시 감전'],
      watchFor: ['전기 불꽃·아크', '물이 고인 곳의 전선'],
      observed: obs,
      actions: [
        '전원 "Off" 확인 전 특고압·전기설비 주수 금지 (SOP 206 2.7)',
        labels.has('리튬이온 배터리') ? '배터리는 항상 충전된 것으로 가정, 한전에 메인 전원 차단 요청 (SOP 238 1.6·2.2.2)' : '관계자에게 해당 구역 전원 차단 요청 (SOP 200 3.2.1)',
      ],
      basis: ['SOP 206 2.7', ...(labels.has('리튬이온 배터리') ? ['SOP 238'] : [])],
    });
  }

  // 8. 낙하물·붕괴 (SOP 205)
  {
    const obs = observedOf(c, ['cracking', 'spalling']);
    const why: string[] = [];
    let level: RiskLevel = 'low';
    const ctype = `${c.state.building?.constructionType ?? ''} ${c.state.building?.renovationNotes ?? ''}`;
    if (stage === 'fully_developed') {
      level = 'medium';
      why.push('최성기 — 콘크리트 폭열·박리 (SOP 205 2.1)');
    }
    if (has(ctype, /트러스|샌드위치|벽돌|조적|목조|가연성\s*외장/)) {
      level = 'medium';
      why.push('붕괴에 약한 구조');
    }
    if (has(ctype, /떡솜|판잣집|가건물|비닐/)) {
      level = 'high';
      why.push('떡솜·비닐 경량 지붕 — 불타면 바로 내려앉아 진입 대원 퇴로 차단 (SOP 204)');
    }
    if (c.elapsedMin !== null && c.elapsedMin >= 30 && c.flames) {
      level = 'medium';
      why.push('장시간 연소');
    }
    if (c.fireRoom && /천장|흡음재/.test((c.fireRoom.materials ?? []).join(' ')) || ceilingFuel) why.push('천장재·덕트 낙하 가능');
    risks.push({
      id: 'collapse',
      name: '낙하물·붕괴',
      level: raise(level, obs),
      why: why.length ? why : ['현재 큰 징후 없음 — 계속 관찰'],
      watchFor: ['폭음·균열음·건물 진동', '콘크리트 박리·균열', '천장재 처짐'],
      observed: obs,
      actions: [
        '전등·선반·천장재 등 낙하 위험물 사전 제거 (SOP 205 1.1)',
        '구조물에 충격 주는 불필요한 직사주수 금지, 소화수 최소화·배수 (SOP 205 3.1~3.2)',
        '붕괴 우려 시 건물 높이만큼 떨어진 곳까지 철수 (SOP 205 3.5)',
      ],
      basis: ['SOP 205'],
    });
  }

  // 9. 유독가스·시야 상실
  risks.push({
    id: 'toxic',
    name: '유독가스 · 시야 상실',
    level: c.maxSmoke >= 0.7 || c.underground ? 'high' : c.maxSmoke >= 0.4 ? 'medium' : 'low',
    why: [`예상 가스: ${gases.join(', ')}`, ...(c.underground ? ['지하 — 짙은 연기·열기 충만, 방향감각 상실 (SOP 217 1.1~1.2)'] : [])],
    watchFor: ['공기호흡기 잔압', '연기 농도·시야', '무전 감도'],
    observed: [],
    actions: [
      '2인 1조 진입, 지휘부가 진입대원 현황 관리 (SOP 201 3.7)',
      '공기호흡기 잔압 확인·교대 시점 지정 (SOP 204 1.2)',
      ...(c.underground ? ['무선통신 보조설비·간이중계기로 통신 유지 (SOP 216 2.4)'] : []),
    ],
    basis: ['SOP 201 3.7', 'SOP 204', ...(c.underground ? ['SOP 216 2.4'] : [])],
  });

  return risks.sort((a, b) => RISK_ORDER[a.level] - RISK_ORDER[b.level]);
}

/* ───────────── 전략·진압 기법 ───────────── */

export function judgeStrategy(
  c: Context,
  stage: FireStage,
  victims: number,
  risks: CrewRisk[]
): TacticsAssessment['strategy'] {
  const reasons: string[] = [];
  const collapseHigh = risks.some((r) => r.id === 'collapse' && r.level === 'high');
  const explosive = risks.some((r) => ['backdraft', 'smoke_explosion'].includes(r.id) && r.level === 'high' && r.observed.length > 0);
  // SOP 100 3.1 — 대응 우선순위 질문 순서대로
  reasons.push(collapseHigh || explosive ? '① 대원 안전 위협: 있음 (징후 보고)' : '① 대원 안전 위협: 관리 가능한 수준');
  reasons.push(victims > 0 ? `② 구조대상자: ${victims}명 — 인명구조 최우선 (RECEO)` : '② 구조대상자: 보고 없음');
  reasons.push(
    stage === 'fully_developed' || c.smokeOnlySpaces >= 2
      ? '③④ 외부·내부 확대 위험: 큼'
      : '③④ 확대 위험: 연기 이동 경로 차단 필요'
  );
  let value: Strategy;
  if (collapseHigh) {
    value = victims > 0 ? 'defensive_offense' : 'defensive';
    reasons.push('붕괴 징후 — 내부 진입 최소화');
  } else if (victims > 0) {
    value = explosive ? 'offensive_defense' : 'offensive';
    reasons.push(explosive ? '구조 진입은 하되 폭발 징후가 있어 엄호·후퇴 수단을 함께 준비' : '⑤ 화점 진압 가능 — 구조와 진압을 동시에');
  } else if (stage === 'fully_developed') {
    value = 'defensive_offense';
    reasons.push('구조대상자 없이 최성기 — 확대 방지 우선, 화점 공격은 여건 확인 후');
  } else {
    value = explosive ? 'offensive_defense' : 'offensive';
    reasons.push('⑤ 화점 진압 가능');
  }
  return {
    value,
    label: `${STRATEGY_LABEL[value]} — ${STRATEGY_MEANING[value]}`,
    reasons,
    source: 'estimate',
    basis: 'SOP 100 3.1~3.2',
  };
}

export function recommendTactics(
  c: Context,
  enc: EnclosureLevel,
  stage: FireStage,
  victims: number,
  fuels: FuelItem[],
  strategy: Strategy
): TacticItem[] {
  const t: TacticItem[] = [];
  const labels = new Set(fuels.map((f) => f.label));
  const add = (x: TacticItem) => t.push(x);

  if (victims > 0) {
    add({
      id: 'rescue_cover',
      team: '공통',
      title: '인명구조 우선 진입 + 엄호주수',
      detail: '구조대 진입로에 진압대 관창을 배치해 엄호주수·배연을 동시에 실시. 위험이 절박한 곳·자력 피난 불능자 우선 (SOP 203 1.4·2.1)',
      priority: 1,
      basis: ['SOP 203 1.4', 'SOP 203 2.1', 'SOP 208 1.1 (RECEO)'],
    });
  }
  if (c.underground) {
    add({
      id: 'supply_side',
      team: '공통',
      title: '급기측 진입 · 라이트라인',
      detail: '급기·배기 흐름을 확인하고 급기측으로 진입, 진입 경로에 라이트라인 설치. 배기측(연기가 나가는 쪽)은 차단·대피 유도만 (SOP 216 2.9·SOP 217 2.1)',
      priority: 1,
      basis: ['SOP 216 2.9', 'SOP 217 2.1'],
    });
  }
  if (enc !== 'open' || stage === 'smoldering') {
    add({
      id: 'door_control',
      team: '진압',
      title: '출입문 통제 + 3D 주수 후 개방',
      detail: '닫힌 문은 문 옆에 붙어 천천히 열고, 열기 전 3D 주수(천장 쪽 짧게 끊어 분무)로 연기층을 식혀 완충지대 확보. 개방 후 필요 없으면 다시 닫아 공기 유입 통제 (SOP 210 10.4·SOP 217 2.2~2.3)',
      priority: 1,
      basis: ['SOP 210 10.4', 'SOP 217 2.2~2.3', 'SOP 210 3.5'],
    });
  }
  if (stage === 'growth' || stage === 'incipient') {
    add({
      id: 'direct_attack',
      team: '진압',
      title: stage === 'growth' ? '화점 직접 공격 (플래시오버 전 제압)' : '초기 화점 직접 공격',
      detail: '연소되지 않은 쪽에서 연소 중인 쪽으로 주수. 화점이 안 보이면 천장→벽면→수용물→바닥 순 (SOP 206 2.2~2.3). 화점 위치는 수신반·열화상카메라로 확인 (SOP 202 1)',
      priority: 1,
      basis: ['SOP 206 2.2~2.3', 'SOP 202 1'],
    });
  }
  if (stage === 'smoldering') {
    add({
      id: 'vertical_vent',
      team: '진압',
      title: '상부 배연 먼저, 하부 개방 금지',
      detail: '아래쪽 개구부는 열지 말고 지붕·천장 등 상부를 먼저 열어 수직배연, 폭발적 화염 대비 대피로 확보 (SOP 210 4.5)',
      priority: 1,
      basis: ['SOP 210 4.5'],
    });
  }
  if (labels.has('식용유')) {
    add({
      id: 'k_class',
      team: '진압',
      title: '식용유 화재 — 직사주수 금지',
      detail: '튀김기 식용유에 물을 직접 쏘면 기름이 튀며 화염이 커짐. 주방 자동소화장치(K급) 작동 확인, 기름 표면은 K급 소화기·덮개로 질식, 주변은 분무로 냉각',
      priority: 1,
      basis: ['일반 소방 원칙 (K급 식용유 화재)', 'SOP 206 2.1'],
    });
  }
  if (labels.has('배기 덕트 기름때')) {
    add({
      id: 'duct',
      team: '진압',
      title: '배기 덕트 경로 추적 · 천장 개방',
      detail: '덕트·샤프트·배선관 경로를 따라 옆 점포·윗층 천장 속을 확인하고, 필요하면 천장을 뜯어 소화. 열화상카메라로 덕트 표면 온도 확인 (SOP 212 2.3·SOP 232 2.3)',
      priority: 2,
      basis: ['SOP 212 2.3', 'SOP 232 2.3'],
    });
  }
  if (labels.has('가스 배관·화구')) {
    add({
      id: 'gas_shut',
      team: '공통',
      title: '가스 차단 확인',
      detail: '관계자·도시가스사에 중간밸브·메인 차단 요청, 차단 전 배관 화염은 끄지 말고 주변 냉각 (SOP 200 3.2.1·SOP 210 9.6)',
      priority: 1,
      basis: ['SOP 200 3.2.1', 'SOP 210 9.6'],
    });
  }
  if (labels.has('전기·통신 설비') || labels.has('리튬이온 배터리')) {
    add({
      id: 'power_off',
      team: '공통',
      title: '전원 차단 후 주수',
      detail: labels.has('리튬이온 배터리')
        ? '배터리실은 한전·관계자에게 전원 차단 요청, 보호된 위치에서 다량 분무주수로 장시간 냉각 (SOP 238 2.2·2.5~2.6)'
        : '전기 설비 "Off" 확인 전 주수 금지, 관계자에게 구역 전원 차단 요청 (SOP 206 2.7)',
      priority: 1,
      basis: labels.has('리튬이온 배터리') ? ['SOP 238 2.2', 'SOP 238 2.5~2.6'] : ['SOP 206 2.7'],
    });
  }
  if (labels.has('금수성 물질')) {
    add({ id: 'no_water', team: '진압', title: '금수성 물질 — 주수 금지', detail: '마른모래·팽창질석 등 금속화재용 약제 사용 (SOP 206 2.4·SOP 221)', priority: 1, basis: ['SOP 206 2.4', 'SOP 221'] });
  }
  if (labels.has('인화성 액체')) {
    add({ id: 'foam', team: '진압', title: '인화성 액체 — 포 소화', detail: '포 살포·복사열 차단·냉각, 위험반경 내 대원 대피 방안 준비 (SOP 210 5.3)', priority: 1, basis: ['SOP 210 5.3'] });
  }
  if (c.smokeOnlySpaces >= 1 || has(c.text, /방화셔터[^.\n]{0,8}미작동/)) {
    add({
      id: 'confine',
      team: '진압',
      title: '연기·연소 확대 차단',
      detail: `방연·방화셔터와 방화문을 닫고, 작동하지 않는 곳은 관창을 배치해 차단${c.underground ? '. 지상층으로 연기 유입 차단 (SOP 217 2.5)' : ''} (SOP 216 2.5)`,
      priority: 2,
      basis: ['SOP 216 2.5', ...(c.underground ? ['SOP 217 2.5'] : [])],
    });
  }
  if (has(c.text, /스프링클러|연결송수관|옥내소화전|연결살수/) || c.underground) {
    add({
      id: 'systems',
      team: '진압',
      title: '건물 소방시설 활용',
      detail: '스프링클러 작동 유지·송수구 급수, 연결송수관·옥내소화전 활용. 화점 진입이 어려우면 연결살수설비 사용 (SOP 200 3.3.1·SOP 216 2.6·SOP 235)',
      priority: 2,
      basis: ['SOP 200 3.3.1', 'SOP 216 2.6', 'SOP 235'],
    });
  }
  if (c.underground && victims === 0) {
    add({
      id: 'high_expansion',
      team: '진압',
      title: '진입 곤란 시 고발포·가스계 약제 주입',
      detail: '구조대상자가 없음이 확인된 경우에만 급기구로 고발포 주입 질식소화 (SOP 216 2.8·SOP 217 2.6)',
      priority: 3,
      basis: ['SOP 216 2.8', 'SOP 217 2.6'],
    });
  } else if (c.underground && victims > 0) {
    add({
      id: 'mist_not_foam',
      team: '진압',
      title: '고발포 주입 보류 — 구조대상자 있음',
      detail: '구조대상자가 있을 것으로 예상되면 고발포·가스계 약제 대신 미분무·살수설비로 진화 (SOP 217 2.7)',
      priority: 2,
      basis: ['SOP 217 2.7'],
    });
  }
  if (c.underground) {
    add({
      id: 'ppv',
      team: '진압',
      title: '배연 — 자연 기류 유지 + 송·배풍기',
      detail: '형성된 기류를 거스르지 않고 배연차·송배풍기로 급·배기. 배연 시점은 진입대원과 공유 (SOP 215 2.4·SOP 210 11.4)',
      priority: 2,
      basis: ['SOP 215 2.4', 'SOP 210 11.4'],
    });
  }
  if (strategy === 'defensive' || strategy === 'defensive_offense' || stage === 'fully_developed') {
    add({
      id: 'exposure',
      team: '진압',
      title: '외부 확대 방지 · 방수포',
      detail: '인접 건물·상층으로 확대 차단, 화염 분출 개구부에 경계관창. 방수포는 내부 진입대원이 없을 때만 (SOP 214 2.4·SOP 207 1.1)',
      priority: strategy === 'defensive' ? 1 : 2,
      basis: ['SOP 214 2.4', 'SOP 207 1.1'],
    });
  }
  if (!c.underground && c.state.weather.windDirectionFromDeg !== null) {
    const up = compass16(c.state.weather.windDirectionFromDeg);
    add({
      id: 'upwind',
      team: '진압',
      title: `바람을 등진 ${up}쪽에서 공격`,
      detail: `${compass16(c.state.weather.windDirectionFromDeg + 180)}쪽(풍하) 인접 건물에 소방력 보강 (SOP 214 2.4.4)`,
      priority: 2,
      basis: ['SOP 214 2.4.4'],
    });
  }
  add({
    id: 'rit',
    team: '공통',
    title: '진입대원 관리 · 신속동료구조팀(RIT) 대기',
    detail: '2인 1조 진입, 진입 현황·교대 시점 관리, 긴급탈출 시 집결장소 공지 (SOP 201 3.7·SOP 100 3.3.5)',
    priority: 2,
    basis: ['SOP 201 3.7', 'SOP 100 3.3.5'],
  });
  return t.sort((a, b) => a.priority - b.priority);
}

/* ───────────── 종합 ───────────── */

export function assessTactics(state: IncidentState, obs?: TacticsObservations, now = Date.now()): TacticsAssessment | null {
  if (!state.building || state.scene.fireZones.length === 0) return null;
  const c = buildContext(state, obs, now);
  const enclosure = judgeEnclosure(c, obs);
  const stage = judgeStage(c, enclosure.value, obs);
  const { fuels, load, gases } = judgeFuels(c);
  const victims = judgeVictims(c, obs);
  const cause = judgeCause(c, fuels);
  const weather = judgeWeather(c);
  const crewRisks = judgeCrewRisks(c, enclosure.value, stage.value, fuels, load, gases);
  const strategy = judgeStrategy(c, stage.value, victims.count, crewRisks);
  const tactics = recommendTactics(c, enclosure.value, stage.value, victims.count, fuels, strategy.value);
  const a = state.scene.scenarioAssumptions;
  const room = c.fireRoom?.name ?? state.scene.fireZones[0]?.areaLabel ?? '';
  return {
    generatedAt: new Date(now).toISOString(),
    location: `${state.building.name} ${c.fireFloor !== null ? floorName(c.fireFloor) : ''} ${room}`.replace(/\s+/g, ' ').trim(),
    enclosure,
    stage,
    victims,
    fuels,
    fuelLoad: load,
    toxicGases: gases,
    cause,
    weather,
    strategy,
    tactics,
    crewRisks,
    observedSigns: [...c.signs],
    assumptions: [a.compartmentAssumptions, a.suppressionAssumptions].filter(Boolean),
  };
}

const RISK_MARK: Record<RiskLevel, string> = { high: '높음', medium: '중간', low: '낮음' };

/** 지휘관에게 보낼 브리핑 (네이버웍스 메시지·복사용 일반 텍스트) */
export function briefingText(
  a: TacticsAssessment,
  opts: { maxTactics?: number; maxRisks?: number } = {},
  victim?: VictimSearchAssessment | null
): string {
  const time = new Date(a.generatedAt).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Asia/Seoul' });
  const L: string[] = [];
  L.push(`[FireSight 진압·구조 전술 브리핑] ${time}`);
  L.push(a.location);
  L.push('');
  L.push('■ 상황 판단');
  L.push(`- 화재 단계: ${a.stage.label}${a.stage.source === 'field' ? ' (현장 판단)' : ''}`);
  L.push(`- 밀폐도: ${a.enclosure.label}${a.enclosure.source === 'field' ? ' (현장 판단)' : ''}`);
  L.push(`- 구조대상자: ${a.victims.count}명${a.victims.unknownLocation ? ` (위치 미상 ${a.victims.unknownLocation})` : ''}`);
  L.push(`- 가연물(${a.fuelLoad}): ${a.fuels.slice(0, 6).map((f) => f.label).join(', ') || '정보 없음'}`);
  L.push(`- 예상 유독가스: ${a.toxicGases.join(', ')}`);
  L.push(`- 추정 원인: ${a.cause.summary}`);
  L.push(`- 날씨: ${a.weather.summary}${a.weather.notes[0] ? ` — ${a.weather.notes[0]}` : ''}`);
  L.push('');
  L.push(`■ 전략: ${STRATEGY_LABEL[a.strategy.value]} (${a.strategy.basis})`);
  L.push('');
  L.push('■ 진압대 권고');
  const tac = a.tactics.filter((x) => x.team !== '구조').slice(0, opts.maxTactics ?? 6);
  tac.forEach((x, i) => L.push(`${i + 1}. ${x.title} — ${x.basis.join('·')}`));
  L.push('');
  L.push('■ 구조대 위험요인');
  const risks = a.crewRisks.filter((r) => r.level !== 'low').slice(0, opts.maxRisks ?? 5);
  for (const r of risks) {
    L.push(`${r.level === 'high' ? '⚠' : '·'} ${r.name} [${RISK_MARK[r.level]}]${r.observed.length ? ` — 징후 보고: ${r.observed.join(', ')}` : ''}`);
    L.push(`   대응: ${r.actions[0]}`);
  }
  if (!risks.length) L.push('- 특이 위험 낮음 — 계속 관찰');
  if (victim && victim.searchOrder.length) {
    L.push('');
    L.push('■ 구조대 우선 검색 (피난심리 추정)');
    L.push(`- 안에 남았을 기대 ${victim.stillInsideExpected.toFixed(1)}명 / 신고 ${victim.totalReported}명`);
    for (const s of victim.searchOrder.slice(0, 3)) L.push(`${s.rank}. ${s.text.replace(/\s*\(SOP[^)]*\)/g, '')}`);
  }
  L.push('');
  L.push('※ AI 보조 판단(SOP 근거). 최종 결정은 현장지휘관.');
  return L.join('\n');
}
