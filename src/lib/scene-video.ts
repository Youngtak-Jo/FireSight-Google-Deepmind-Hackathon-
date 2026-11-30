/**
 * 현장 영상 관제 — 현장영상 담당 휴대폰 실시간 영상과, 활동 후 올린 고프로 기록 영상을 AI가 판단하고,
 * 지휘관·관제 담당자가 무전으로 바로 재지휘할 수 있도록 경보와 무전 문구를 만든다.
 *
 * 진압·구조대원은 활동 중 기기를 볼 수 없으므로(공기호흡기·장갑·연기),
 * 전달은 지휘관 무전이 원칙이다 (SOP 103 2.2 음성(무선통신) 지시 원칙).
 *  - 지시는 수령자에게 확실히 전달하고 전달 여부 재확인 (SOP 103 2.1) → 무전 전달 → 복창 확인
 *  - 시간·수명자·전달방법·지시내용 기록 (SOP 103 2.14) → 지휘 기록
 *  - 긴급탈출『긴급탈출』5회 반복, 2분 이내 2차 전파, 그 후 5분 이내 인원점검 (SOP 104 2.2~2.3)
 *
 * 순수 함수 — 서버·화면·테스트가 같은 규칙을 쓴다.
 */
import { SIGN_LABELS, type SignId } from './fire-tactics.ts';

export type FeedRole = 'suppression_cam' | 'rescue_cam' | 'scene_video';

/** 현장영상 담당은 휴대폰으로 실시간 송출, 진압·구조대 고프로는 기록용(활동 후 업로드) */
export const FEED_ROLE_LABEL: Record<FeedRole, string> = {
  suppression_cam: '진압대 고프로 (기록)',
  rescue_cam: '구조대 고프로 (기록)',
  scene_video: '현장영상 담당 (휴대폰)',
};

export type Hazard = 'collapse' | 'structural_damage' | 'electric' | 'gas_cylinder' | 'hazmat';

export const HAZARD_LABEL: Record<Hazard, string> = {
  collapse: '붕괴 징후',
  structural_damage: '천장재·구조물 처짐·낙하',
  electric: '전기 설비·전선 노출',
  gas_cylinder: '가스 용기·배관',
  hazmat: '위험물 용기',
};

export interface FrameAnalysis {
  at: string;
  /** 한국어 한 문장 */
  summary: string;
  smokeDensity: number;
  smokeColor: 'none' | 'white' | 'gray' | 'black' | 'yellow';
  smokeLayerLow: boolean;
  flamesVisible: boolean;
  flameLocation: string;
  signs: SignId[];
  victimsVisible: number;
  victimNote: string;
  hazards: Hazard[];
  visibility: 'good' | 'reduced' | 'zero';
  confidence: number;
  source: 'gemini' | 'demo';
}

export interface VideoFeed {
  id: string;
  /** 촬영자 호출명 — 예: 영상담당, 삼성펌프 */
  unit: string;
  /** 이 영상이 비추는 진입대 (경보를 무전으로 받을 단위) — 예: 삼성펌프 */
  targetUnit?: string;
  role: FeedRole;
  member?: string;
  floor?: number;
  locationLabel: string;
  registeredAt: string;
  lastFrameAt?: string;
  frameCount: number;
  analysis?: FrameAnalysis;
  /** 시연용 피드 (실제 영상 아님) */
  demo?: boolean;
}

/** mayday = 대원 위급 (휴대폰 위치 추적 — crew-tracking.ts), 가장 먼저 처리 */
export type AlertPriority = 'mayday' | 'evacuate' | 'urgent' | 'important' | 'info';
export type AlertKind =
  | 'evacuate'
  | 'backdraft'
  | 'flashover'
  | 'fgi'
  | 'falling'
  | 'victim'
  | 'zero_visibility'
  | 'electric'
  | 'gas'
  | 'exterior_fire'
  | 'entry_briefing'
  | 'crew_mayday'
  | 'crew_down'
  | 'crew_lost';
export type AlertStatus = 'new' | 'relayed' | 'confirmed' | 'dismissed';

export interface CommandAlert {
  id: string;
  kind: AlertKind;
  priority: AlertPriority;
  feedId: string;
  /** 수명자 (지시 받을 단위) */
  unit: string;
  location: string;
  createdAt: string;
  lastSeenAt: string;
  title: string;
  /** AI가 영상에서 본 것 */
  observed: string;
  /** 권고 재지휘 (지휘관이 고쳐서 전달 가능) */
  command: string;
  /** 무전으로 그대로 읽을 문구 */
  radio: string;
  basis: string[];
  status: AlertStatus;
  relayedAt?: string;
  relayedBy?: string;
  confirmedAt?: string;
  /** 긴급탈출 후속 절차 (SOP 104 2.3) */
  evac?: { secondRelayAt?: string; rollCallAt?: string };
  frameAt?: string;
  demo?: boolean;
}

export const PRIORITY_LABEL: Record<AlertPriority, string> = {
  mayday: '대원 위급',
  evacuate: '긴급탈출',
  urgent: '긴급',
  important: '중요',
  info: '참고',
};

const PRIORITY_ORDER: Record<AlertPriority, number> = { mayday: -1, evacuate: 0, urgent: 1, important: 2, info: 3 };

/** 같은 영상·같은 종류 경보를 다시 만들지 않는 시간 */
export const ALERT_DEDUP_MS = 90_000;
/** 영상이 끊겼다고 보는 시간 */
export const FEED_STALE_MS = 15_000;
export const FEED_OFFLINE_MS = 60_000;
/** SOP 104 2.3 */
export const EVAC_SECOND_RELAY_MS = 2 * 60_000;
export const EVAC_ROLL_CALL_MS = 5 * 60_000;

export function feedStatus(feed: VideoFeed, now: number): 'live' | 'stale' | 'offline' {
  if (!feed.lastFrameAt) return 'offline';
  const age = now - Date.parse(feed.lastFrameAt);
  return age <= FEED_STALE_MS ? 'live' : age <= FEED_OFFLINE_MS ? 'stale' : 'offline';
}

const SIGN_SET = new Set(Object.keys(SIGN_LABELS));
const HAZARDS: Hazard[] = ['collapse', 'structural_damage', 'electric', 'gas_cylinder', 'hazmat'];
const clamp01 = (n: unknown) => (typeof n === 'number' && Number.isFinite(n) ? Math.max(0, Math.min(1, n)) : 0);

/** AI 응답(JSON)을 검증해 FrameAnalysis로 — 모르는 값은 버린다 */
export function normalizeAnalysis(raw: unknown, at: string, source: FrameAnalysis['source'] = 'gemini'): FrameAnalysis {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const str = (v: unknown, max = 200) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
  const color = ['none', 'white', 'gray', 'black', 'yellow'].includes(r.smokeColor as string) ? (r.smokeColor as FrameAnalysis['smokeColor']) : 'none';
  const vis = ['good', 'reduced', 'zero'].includes(r.visibility as string) ? (r.visibility as FrameAnalysis['visibility']) : 'reduced';
  const signs = Array.isArray(r.signs) ? [...new Set(r.signs.filter((s): s is SignId => typeof s === 'string' && SIGN_SET.has(s)))] : [];
  const hazards = Array.isArray(r.hazards) ? [...new Set(r.hazards.filter((h): h is Hazard => HAZARDS.includes(h as Hazard)))] : [];
  const victims = typeof r.victimsVisible === 'number' && Number.isFinite(r.victimsVisible) ? Math.max(0, Math.min(50, Math.round(r.victimsVisible))) : 0;
  return {
    at,
    summary: str(r.summary) || '판단 정보 없음',
    smokeDensity: clamp01(r.smokeDensity),
    smokeColor: color,
    smokeLayerLow: r.smokeLayerLow === true,
    flamesVisible: r.flamesVisible === true,
    flameLocation: str(r.flameLocation, 80),
    signs,
    victimsVisible: victims,
    victimNote: str(r.victimNote, 120),
    hazards,
    visibility: vis,
    confidence: clamp01(r.confidence ?? 0.5),
    source,
  };
}

/** Gemini에게 줄 지시문 */
export function analysisPrompt(feed: Pick<VideoFeed, 'unit' | 'role' | 'locationLabel'>): string {
  return [
    `소방 ${FEED_ROLE_LABEL[feed.role]} 영상의 한 장면이다. 촬영 ${feed.unit}, 위치 ${feed.locationLabel || '미상'}.`,
    '보이는 것만 객관적으로 판단하라. 보이지 않는 것은 추측하지 말고, 확신이 낮으면 confidence를 낮춰라.',
    'summary: 지휘관이 무전 전에 읽을 한국어 한 문장 (예: "식당 홀 안쪽 검은 연기 천장에서 허리 높이까지 하강, 주방 쪽 화염").',
    'smokeDensity 0~1, smokeColor, smokeLayerLow(연기층이 허리 아래로 내려옴), flamesVisible, flameLocation(한국어 짧게).',
    `signs: 보이는 위험 징후만 다음 값에서 고른다 — ${Object.entries(SIGN_LABELS)
      .map(([k, v]) => `${k}(${v})`)
      .join(', ')}.`,
    'victimsVisible: 화면에 보이는 구조가 필요한 사람 수 (소방대원 제외), victimNote: 위치·상태 한국어 짧게.',
    `hazards: ${HAZARDS.map((h) => `${h}(${HAZARD_LABEL[h]})`).join(', ')} 중 보이는 것만.`,
    'visibility: good / reduced / zero (손 앞도 안 보임). confidence 0~1.',
  ].join('\n');
}

interface Rule {
  kind: AlertKind;
  priority: AlertPriority;
  title: string;
  command: string;
  basis: string[];
  observed: string;
}

const signText = (a: FrameAnalysis, ids: SignId[]) => ids.filter((s) => a.signs.includes(s)).map((s) => SIGN_LABELS[s]);

/** 한 장면 판단에서 생길 수 있는 경보 규칙 */
export function rulesFor(feed: VideoFeed, a: FrameAnalysis): Rule[] {
  const out: Rule[] = [];
  const where = feed.locationLabel || '진입 구역';
  if (a.confidence < 0.35) return out;

  const collapse = a.hazards.includes('collapse') || (a.signs.includes('cracking') && a.signs.includes('spalling'));
  if (collapse) {
    out.push({
      kind: 'evacuate',
      priority: 'evacuate',
      title: '붕괴 징후 — 긴급탈출',
      observed: [HAZARD_LABEL.collapse, ...signText(a, ['cracking', 'spalling'])].join(', '),
      command: `${where} 진입대원 전원 즉시 철수, 집결 후 인원 보고`,
      basis: ['SOP 104 2.1~2.3', 'SOP 205 3.5'],
    });
  }
  if (a.signs.includes('thermal_350')) {
    out.push({
      kind: 'fgi',
      priority: 'urgent',
      title: '화재가스발화 위험 — 천장 350℃ 이상',
      observed: SIGN_LABELS.thermal_350,
      command: `${where}에서 신속히 후퇴, 배연 후 재진입`,
      basis: ['SOP 210 10.5.4'],
    });
  }
  const bd = signText(a, ['pulsing_smoke', 'whistling', 'stained_windows']);
  if (bd.length) {
    out.push({
      kind: 'backdraft',
      priority: 'urgent',
      title: '백드래프트 징후',
      observed: bd.join(', '),
      command: '문 개방 중지, 문 닫고 옆으로 비켜 대기. 상부 배연 후 3D 주수하며 천천히 개방',
      basis: ['SOP 210 4.5', 'SOP 217 2.3', 'SOP 210 10.4'],
    });
  }
  const fo = signText(a, ['rollover', 'smoke_lowering']);
  if (fo.length || (a.flamesVisible && a.smokeLayerLow)) {
    out.push({
      kind: 'flashover',
      priority: 'urgent',
      title: '플래시오버 전조',
      observed: fo.length ? fo.join(', ') : `연기층 하강 + 화염 (${a.flameLocation || '화점'})`,
      command: '자세 낮추고 천장 쪽 짧게 끊어 냉각. 징후 커지면 즉시 후퇴, 퇴로 확보',
      basis: ['SOP 210 1.3', 'SOP 210 3.4~3.5'],
    });
  }
  if (a.hazards.includes('structural_damage') && !collapse) {
    out.push({
      kind: 'falling',
      priority: 'urgent',
      title: '낙하물 위험',
      observed: HAZARD_LABEL.structural_damage,
      command: '해당 구역 아래 진입 중지, 우회하거나 낙하물 제거 후 진입',
      basis: ['SOP 205 1.1', 'SOP 205 3.1'],
    });
  }
  if (a.victimsVisible > 0) {
    out.push({
      kind: 'victim',
      priority: 'important',
      title: `구조대상자 ${a.victimsVisible}명 확인`,
      observed: `${a.victimsVisible}명${a.victimNote ? ` — ${a.victimNote}` : ''}`,
      command:
        feed.role === 'rescue_cam'
          ? `구조대상자 ${a.victimsVisible}명 구조 진행, 진압대 엄호주수 유지. 반출 경로 보고`
          : `구조대상자 ${a.victimsVisible}명 위치 확인, 구조대 투입 요청. 진압대는 엄호주수`,
      basis: ['SOP 203 2.1', 'SOP 203 1.4'],
    });
  }
  if (a.visibility === 'zero') {
    out.push({
      kind: 'zero_visibility',
      priority: 'important',
      title: '시야 없음',
      observed: '손 앞도 안 보이는 짙은 연기',
      command: '라이트라인·호스 따라 이동, 공기호흡기 잔압 보고',
      basis: ['SOP 217 2.1', 'SOP 204 1.2'],
    });
  }
  if (a.hazards.includes('electric') || a.signs.includes('electric_arc')) {
    out.push({
      kind: 'electric',
      priority: 'important',
      title: '감전 위험',
      observed: [a.hazards.includes('electric') ? HAZARD_LABEL.electric : '', ...signText(a, ['electric_arc'])].filter(Boolean).join(', '),
      command: '해당 설비 주수 중지, 전원 차단 확인 후 주수',
      basis: ['SOP 206 2.7'],
    });
  }
  if (a.hazards.includes('gas_cylinder') || a.signs.includes('gas_smell')) {
    out.push({
      kind: 'gas',
      priority: 'important',
      title: '가스 용기·배관',
      observed: [a.hazards.includes('gas_cylinder') ? HAZARD_LABEL.gas_cylinder : '', ...signText(a, ['gas_smell'])].filter(Boolean).join(', '),
      command: '용기·배관 주변 냉각, 밸브 차단 확인. 가스탐지기 확인 후 문 개방',
      basis: ['SOP 200 3.2.1', 'SOP 213 2.3.1'],
    });
  }
  if (feed.role === 'scene_video' && a.flamesVisible) {
    out.push({
      kind: 'exterior_fire',
      priority: 'info',
      title: '외부에서 화염 확인',
      observed: a.flameLocation || '화염',
      command: '확대 방향에 경계관창 배치, 인접 구역 확인',
      basis: ['SOP 214 2.4'],
    });
  }
  return out;
}

/** 경보를 받을 단위: 영상이 비추는 진입대, 없으면 촬영자 */
export function recipientOf(feed: Pick<VideoFeed, 'unit' | 'targetUnit'>): string {
  return feed.targetUnit?.trim() || feed.unit;
}

/** 무전 문구 — 표준 일상어로 간명하게 (SOP 103 2.19) */
export function radioScript(unit: string, rule: Pick<Rule, 'kind' | 'observed' | 'command'>, from = '현장지휘대'): string {
  if (rule.kind === 'evacuate') {
    return `긴급탈출, 긴급탈출, 긴급탈출, 긴급탈출, 긴급탈출. 전 진입대원 즉시 철수. ${rule.observed} 확인. 집결 후 단위대별 인원 보고.`;
  }
  return `${unit}, ${unit}, 여기 ${from}. ${rule.observed} 확인. ${rule.command}. 복창 바람.`;
}

/**
 * 새 판단으로 경보 목록을 갱신 — 같은 영상·같은 종류의 경보가 아직 처리 중이거나
 * 90초 안에 있었으면 새로 만들지 않고 마지막 확인 시각만 갱신한다.
 */
export function mergeAlerts(
  alerts: CommandAlert[],
  feed: VideoFeed,
  a: FrameAnalysis,
  now: number,
  makeId: () => string = () => `al-${now}-${Math.random().toString(36).slice(2, 7)}`
): { alerts: CommandAlert[]; created: CommandAlert[] } {
  const next = alerts.map((x) => ({ ...x }));
  const created: CommandAlert[] = [];
  for (const rule of rulesFor(feed, a)) {
    const same = next.find(
      (x) =>
        x.feedId === feed.id &&
        x.kind === rule.kind &&
        (x.status === 'new' || now - Date.parse(x.lastSeenAt) < ALERT_DEDUP_MS)
    );
    if (same) {
      same.lastSeenAt = new Date(now).toISOString();
      if (same.status === 'new') {
        same.observed = rule.observed;
        same.frameAt = a.at;
      }
      continue;
    }
    const unit = recipientOf(feed);
    const alert: CommandAlert = {
      id: makeId(),
      kind: rule.kind,
      priority: rule.priority,
      feedId: feed.id,
      unit,
      location: feed.locationLabel,
      createdAt: new Date(now).toISOString(),
      lastSeenAt: new Date(now).toISOString(),
      title: rule.title,
      observed: rule.observed,
      command: rule.command,
      radio: radioScript(unit, rule),
      basis: rule.basis,
      status: 'new',
      frameAt: a.at,
      demo: feed.demo,
    };
    next.push(alert);
    created.push(alert);
  }
  return { alerts: next, created };
}

/** 처리할 경보 먼저, 그 안에서 긴급도·시간 순 */
export function sortAlerts(alerts: CommandAlert[]): CommandAlert[] {
  const open = (s: AlertStatus) => (s === 'new' ? 0 : s === 'relayed' ? 1 : 2);
  return [...alerts].sort(
    (x, y) =>
      open(x.status) - open(y.status) ||
      PRIORITY_ORDER[x.priority] - PRIORITY_ORDER[y.priority] ||
      Date.parse(y.createdAt) - Date.parse(x.createdAt)
  );
}

/** 긴급탈출 후속 절차 상태 (SOP 104 2.3) */
export function evacuationSteps(alert: CommandAlert, now: number): Array<{ id: 'second' | 'rollcall'; label: string; done: boolean; dueAt?: string; overdue: boolean }> {
  if (alert.kind !== 'evacuate' || !alert.relayedAt) return [];
  const first = Date.parse(alert.relayedAt);
  const secondDue = first + EVAC_SECOND_RELAY_MS;
  const second = alert.evac?.secondRelayAt ? Date.parse(alert.evac.secondRelayAt) : null;
  const rollDue = second !== null ? second + EVAC_ROLL_CALL_MS : null;
  return [
    {
      id: 'second',
      label: '2차 전파 (1차 후 2분 이내)',
      done: second !== null,
      dueAt: new Date(secondDue).toISOString(),
      overdue: second === null && now > secondDue,
    },
    {
      id: 'rollcall',
      label: '인원점검 (2차 후 5분 이내)',
      done: !!alert.evac?.rollCallAt,
      dueAt: rollDue !== null ? new Date(rollDue).toISOString() : undefined,
      overdue: rollDue !== null && !alert.evac?.rollCallAt && now > rollDue,
    },
  ];
}

/** 진압 전술 분석에 넘길 최근 영상 징후 (기본 3분) */
export function recentVideoSigns(feeds: VideoFeed[], now: number, windowMs = 3 * 60_000): Array<{ sign: SignId; feedId: string; unit: string; at: string }> {
  const out: Array<{ sign: SignId; feedId: string; unit: string; at: string }> = [];
  for (const f of feeds) {
    const a = f.analysis;
    if (!a || a.confidence < 0.35 || now - Date.parse(a.at) > windowMs) continue;
    for (const s of a.signs) out.push({ sign: s, feedId: f.id, unit: f.unit, at: a.at });
  }
  return out;
}
