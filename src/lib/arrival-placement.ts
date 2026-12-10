/**
 * 선착대·후착대 차량 배치 안내 (도착 순서 기준)
 *
 * 가장 먼저 현장에 도착한 차량 = 선착대, 그 뒤에 도착하는 차량 = 후착대.
 * 도착 순서대로 차마다 세울 자리를 정해 주고, 차가 도착하면 그 자리를 고정한 뒤
 * 아직 오는 중인 후착대의 자리를 다시 계산한다.
 *
 * 자리를 고르는 순서
 *  1) 들어갈 수 있는가 — 연석 길이(차 길이+간격), 회전 진입(차종별 제원), 비워 둔 구조대 자리
 *  2) 활동에 유리한가 (최우선) — 임무별: 공격·구조는 진입구 가까이, 급수는 펌프차 옆·소화전,
 *     구급은 의료소·출구 확보, 지휘는 지휘소, 대기 차량은 진입구 앞을 막지 않는 곳
 *     + 안전: 배기측·바람 아래·붕괴 범위 피함 (SOP 200 3.1.1.1, SOP 205 3.5, SOP 216 2.9)
 *  3) 시민 통행 부담이 적은가 — 새 도로·차로를 막는 것보다 이미 통제한 구간에 모아 세우기,
 *     버스정류장·횡단보도·교차로·보도 없는 길은 부담 큼, 다른 차가 지나갈 3m 남기기
 *  4) 지휘관이 지령 때 미리 정한 위치는 조금 더 존중 (같은 조건이면 계획대로)
 *
 * 근거: SOP 200 3.1.1.1~3 (선착대 위치·물탱크차 급수·소화전 점령), 3.1.2.1~2 (후착대: 회차 가능,
 * 소화전 인근, 선착대 퇴각로·특수차 진입 장애 없는 곳), SOP 213 2.2 (굴절·사다리차 배치 공간 확보),
 * SOP 100 4.6 (RIT 지휘소 대기), 도로교통법 제32조 (소방용수시설 5m), 서울시 소방차 통행로 3m.
 * 최종 판단은 현장지휘관.
 */
import type {
  ResponseUnit,
  ResponseUnitKind,
  StagingCandidate,
} from "./incident-engine";
import {
  assessPlacement,
  canTurnInto,
  isDownwind,
  isUpwind,
  nearestHydrants,
  roadWidth,
  HOSE_LENGTH_M,
  PARKED_CAR_WIDTH_M,
  VEHICLE_SPECS,
  type HydrantLink,
  type PlacementAssessment,
  type SiteContext,
  type StagingSite,
} from "./vehicle-placement.ts";

export type ArrivalStatus = "en_route" | "arrived" | "placed";

/** 현장에서 기록한 도착·배치 (서버에 저장) */
export interface ArrivalRecord {
  callSign: string;
  status: "arrived" | "placed";
  arrivedAt: string;
  placedAt?: string;
  /** 실제로 세운 자리 */
  slotId?: string;
  /** 안내와 다른 자리에 세움 */
  offPlan?: boolean;
  /** MDT 위치로 자동 감지한 도착 */
  auto?: boolean;
}

export type Duty =
  | "attack"
  | "rescue"
  | "rit"
  | "hydrant"
  | "second_line"
  | "supply"
  | "medical"
  | "command"
  | "investigation"
  | "standby";

export const DUTY_KO: Record<Duty, string> = {
  attack: "선착 공격 — 화점 진압·지휘선언",
  rescue: "인명 검색·구조",
  rit: "신속동료구조팀(RIT) — 지휘소 대기",
  hydrant: "소화전 점령 — 수원 확보",
  second_line: "연소 확대 방지 — 다른 면 담당",
  supply: "급수 지원 — 펌프차에 물 공급",
  medical: "임시응급의료소·이송",
  command: "현장지휘소",
  investigation: "화재조사 — 발화 지점 보존, 대기",
  standby: "자원대기 — 지시 받으면 투입",
};

const DUTY_SHORT: Record<Duty, string> = {
  attack: "화점 진압",
  rescue: "인명 구조",
  rit: "RIT 대기",
  hydrant: "소화전 점령",
  second_line: "연소 확대 방지",
  supply: "펌프차 급수",
  medical: "응급의료·이송",
  command: "지휘소",
  investigation: "화재조사 대기",
  standby: "자원대기",
};

export interface GuideItem {
  callSign: string;
  kind: ResponseUnitKind;
  station: string;
  role: string;
  dispatchPhase: ResponseUnit["dispatchPhase"];
  /** 도착(예정) 순서, 1부터 */
  order: number;
  tag: "선착대" | "후착대";
  status: ArrivalStatus;
  arrivedAt?: string;
  /** 출동 지령 뒤 도착 예상 (초) */
  etaSeconds?: number;
  duty: Duty;
  dutyLabel: string;
  slotId: string | null;
  slotLabel: string;
  /** 배치 자리 위치 (자동 현장 도착 감지용) */
  slotCoordinates?: { lat: number; lng: number };
  /** 자동 도착 반경 (m) — 자원대기소는 위치가 대략이라 넓게 */
  arrivalRadiusM?: number;
  /** 자동 감지로 도착 기록됨 */
  autoArrived?: boolean;
  /** 자리 안에서 어디에 세우는지 */
  position: string;
  /** 지령 때 미리 정한 위치 */
  plannedSlotId?: string;
  plannedSlotLabel?: string;
  changedFromPlan: boolean;
  /** 비워 둘 곳 */
  keepClear: string[];
  /** 이 차 때문에 생기는 시민 통행 영향 */
  traffic: string;
  /** 이 차가 새로 도로·차로를 막는지 (이미 통제한 구간이면 false) */
  newClosure: boolean;
  hydrant?: HydrantLink;
  reasons: string[];
  cautions: string[];
  /** 무전 안내 문안 */
  radio: string;
  /** 안내 점수 (높을수록 좋음) — 비교용 */
  score: number;
}

export interface SlotUse {
  slotId: string;
  label: string;
  roadName: string;
  vehicles: string[];
  usedM: number;
  curbLengthM: number;
  trafficImpact: PlacementAssessment["trafficImpact"] | "미상";
  trafficControl: string;
  keepsPassage: boolean | null;
}

export interface ArrivalGuide {
  items: GuideItem[];
  /** 선착대 (도착했으면 실제, 아니면 선착 예정) */
  firstDue: string | null;
  firstDueArrived: boolean;
  /** 다음으로 도착할 차량 */
  nextUp: string | null;
  slots: SlotUse[];
  citizen: { roadsAffected: number; newClosures: number; lines: string[] };
  basis: string[];
  /** 도로 정보가 없는 자리를 썼는지 */
  missingRoadInfo: boolean;
}

const GAP_M = 1.5;
const PHASE_RANK: Record<ResponseUnit["dispatchPhase"], number> = {
  initial: 0,
  level1: 1,
  level2: 2,
};
const UNKNOWN_SITE_CURB_M = 40;

interface Slot {
  id: string;
  label: string;
  fullLabel: string;
  type: StagingCandidate["type"];
  isCommand: boolean;
  coordinates: { lat: number; lng: number };
  site?: StagingSite;
  hydrants: HydrantLink[];
  occupants: Array<{ u: ResponseUnit; duty: Duty }>;
  usedM: number;
  reservedM: number;
  /** 엔진이 만든 자원대기소 (지도 표시 없음) */
  virtual?: boolean;
}

export const STAGING_AREA_ID = "auto-staging-area";
const STAGING_AREA_BACK_M = 80;

/**
 * 자원대기소: 당장 필요 없는 차량이 진입구 앞을 막지 않고 기다리는 곳.
 * 통제선 밖 큰길(차로 많고 보도 있는 곳) 바깥 차로, 진입구에서 약 80m 뒤.
 */
function makeStagingArea(slots: Slot[], ctx: SiteContext): Slot | null {
  const base = slots
    .filter(
      (s) => s.site && s.type === "truck_staging" && !s.site.road.insideCordon,
    )
    .filter(
      (s) =>
        !ctx.exhaustSides.includes(s.site!.side) &&
        !isDownwind(s.site!.side, ctx.windFromDeg),
    )
    .map((s) => {
      const lanes = s.site!.road.lanesEachWay ?? 0;
      const rw = roadWidth(s.site!.road);
      return {
        s,
        rank:
          (rw.roadClass === "대로" ? 10 : rw.roadClass === "로" ? 5 : 0) +
          lanes +
          (s.site!.road.sidewalk ? 2 : 0),
      };
    })
    .sort((a, b) => b.rank - a.rank)[0]?.s;
  if (!base?.site) return null;
  const site: StagingSite = {
    ...base.site,
    road: {
      ...base.site.road,
      busStopNear: false,
      crosswalkNear: false,
      intersectionNear: false,
    },
    approach: undefined,
    distanceToBuildingM: base.site.distanceToBuildingM + STAGING_AREA_BACK_M,
    toEntranceM: base.site.toEntranceM + STAGING_AREA_BACK_M,
    curbLengthM: 80,
    turnaround: true,
    note: `${base.site.road.name} 바깥 차로, ${base.label}에서 약 ${STAGING_AREA_BACK_M}m 뒤 — 지휘관이 정확한 위치 지정`,
  };
  return {
    id: STAGING_AREA_ID,
    label: `자원대기소 (${base.site.road.name} 바깥 차로)`,
    fullLabel: `자원대기소 — ${site.note}`,
    type: "truck_staging",
    isCommand: false,
    coordinates: base.coordinates,
    site,
    hydrants: [],
    occupants: [],
    usedM: 0,
    reservedM: 0,
    virtual: true,
  };
}

function shortLabel(label: string): string {
  return label.split("—")[0].trim();
}

function curbOf(s: Slot): number {
  return s.site?.curbLengthM ?? UNKNOWN_SITE_CURB_M;
}

function effectiveWidth(site: StagingSite): number {
  const w = roadWidth(site.road).widthM;
  return Math.max(0, w - (site.road.parkedOneSide ? PARKED_CAR_WIDTH_M : 0));
}

/** 이 차가 이 자리로 꺾어 들어갈 수 있는지 (진입 도로가 따로 있는 자리만) */
function canEnter(s: Slot, kind: ResponseUnitKind): boolean {
  if (!s.site?.approach) return true;
  const from = roadWidth({
    name: s.site.approach.fromRoad,
    widthM: s.site.approach.fromWidthM,
    lanesEachWay: s.site.approach.fromLanesEachWay,
  }).widthM;
  return canTurnInto(
    VEHICLE_SPECS[kind],
    from,
    effectiveWidth(s.site),
    s.site.approach.cornerRadiusM ?? 0,
  ).ok;
}

function needM(s: Slot, kind: ResponseUnitKind): number {
  return VEHICLE_SPECS[kind].lengthM + (s.occupants.length ? GAP_M : 0);
}

function fits(s: Slot, kind: ResponseUnitKind, useReserved: boolean): boolean {
  const reserved = useReserved ? 0 : s.reservedM;
  return s.usedM + needM(s, kind) + reserved <= curbOf(s) + 1e-6;
}

const NO_HYDRANT_CTX = (ctx: SiteContext): SiteContext => ({
  ...ctx,
  hydrants: [],
});

function assessWith(
  s: Slot,
  units: ResponseUnit[],
  ctx: SiteContext,
): PlacementAssessment | null {
  if (!s.site) return null;
  return assessPlacement(
    {
      site: s.site,
      coordinates: s.coordinates,
      units,
      kind: s.type,
      isCommandPost: s.isCommand,
    },
    NO_HYDRANT_CTX(ctx),
  );
}

interface CitizenCost {
  cost: number;
  newClosure: boolean;
  text: string;
  keepsPassage: boolean | null;
}

/** 이 차를 이 자리에 더 세울 때 늘어나는 시민 통행 부담 */
function citizenCost(s: Slot, u: ResponseUnit, ctx: SiteContext): CitizenCost {
  const before = s.occupants.length
    ? assessWith(
        s,
        s.occupants.map((o) => o.u),
        ctx,
      )
    : null;
  const after = assessWith(s, [...s.occupants.map((o) => o.u), u], ctx);
  if (!after || !s.site) {
    return {
      cost: s.occupants.length ? 3 : 12,
      newClosure: !s.occupants.length,
      text: "도로 정보 없음 — 현장 확인 후 한쪽 차로만 사용",
      keepsPassage: null,
    };
  }
  const road = s.site.road;
  const rank = { 낮음: 0, 보통: 1, 높음: 2 } as const;
  let cost: number;
  const newClosure = !before;
  if (road.insideCordon) {
    // 통제선 안 — 일반 시민 통행은 이미 막혀 있음
    return {
      cost: newClosure ? 2 : 1,
      newClosure,
      text: after.trafficControl,
      keepsPassage: after.keepsPassage,
    };
  }
  if (!before) {
    cost = [6, 14, 26][rank[after.trafficImpact]];
    if (road.busStopNear) cost += 5;
    if (road.crosswalkNear) cost += 3;
    if (road.intersectionNear) cost += 4;
    if (!road.sidewalk) cost += 6;
  } else {
    // 이미 통제한 구간에 이어 세우면 부담이 거의 늘지 않는다
    cost =
      2 +
      8 * Math.max(0, rank[after.trafficImpact] - rank[before.trafficImpact]);
  }
  // 큰길을 완전히 막으면 시민 부담이 크다 (뒤차 진입 문제는 활동 점수에서 따로 본다)
  if (!after.keepsPassage) cost += before && !before.keepsPassage ? 2 : 10;
  return {
    cost,
    newClosure,
    text: after.trafficControl,
    keepsPassage: after.keepsPassage,
  };
}

function collapseZone(s: Slot, ctx: SiteContext): boolean {
  return (
    !!s.site &&
    ctx.fireAboveGround &&
    s.site.distanceToBuildingM < ctx.buildingHeightM
  );
}

/** 임무별 활동 점수 (최우선) */
function tacticalScore(
  s: Slot,
  u: ResponseUnit,
  duty: Duty,
  ctx: SiteContext,
  plan: PlanState,
  reasons: string[],
  cautions: string[],
): number {
  const site = s.site;
  const toEntrance = site?.toEntranceM ?? 40;
  const exhaust = !!site && ctx.exhaustSides.includes(site.side);
  const down = !!site && isDownwind(site.side, ctx.windFromDeg);
  const up = !!site && isUpwind(site.side, ctx.windFromDeg);
  const sensitive = duty === "medical" || duty === "command" || duty === "rit";
  let score = 0;

  if (exhaust) {
    score -= sensitive ? 50 : duty === "attack" || duty === "rescue" ? 35 : 15;
    cautions.push("배기측(연기 나오는 쪽) — 진입·장시간 대기 피함");
  }
  if (down) {
    score -= sensitive ? 30 : 6;
    cautions.push("바람 아래쪽 — 연기 영향");
  } else if (up) {
    score += sensitive ? 12 : 6;
    reasons.push("바람 불어오는 쪽 — 연기 영향 적음");
  }
  if (collapseZone(s, ctx)) {
    score -= 15;
    cautions.push(`건물 높이(${ctx.buildingHeightM}m) 안쪽 — 붕괴·낙하물 범위`);
  }

  const freeHydrant = s.hydrants.find(
    (h) => !plan.takenHydrants.has(h.hydrantId),
  );
  switch (duty) {
    case "attack":
      score -= 0.8 * toEntrance;
      reasons.push(
        `진입구까지 ${toEntrance}m${toEntrance <= 2 * HOSE_LENGTH_M ? " — 호스 2본 이내" : ""}`,
      );
      if (freeHydrant && freeHydrant.distanceM <= 60) score += 8;
      if (site?.turnaround) score += 3;
      break;
    case "rescue":
      score -= 1.0 * toEntrance;
      reasons.push(`진입구까지 ${toEntrance}m — 장비 운반 거리 짧음`);
      break;
    case "rit":
      if (s.isCommand) {
        score += 20;
        reasons.push("지휘소 옆 대기 — 지휘관 지시 즉시 투입 (SOP 100 4.6)");
      }
      score -= 0.3 * toEntrance;
      break;
    case "hydrant":
      if (freeHydrant) {
        score += 25 - 0.3 * freeHydrant.distanceM;
        reasons.push(
          `비어 있는 ${freeHydrant.kind} 소화전 ${freeHydrant.distanceM}m`,
        );
      } else score -= 20;
      score -= 0.2 * toEntrance;
      break;
    case "second_line": {
      const attackSides = plan.attackSides;
      if (site && attackSides.size && !attackSides.has(site.side)) {
        score += 15;
        reasons.push("선착대와 다른 면 — 연소 확대 방지·양면 진압");
      }
      if (s.occupants.some((o) => o.duty === "attack")) score -= 5;
      score -= 0.5 * toEntrance;
      break;
    }
    case "supply":
      if (s.occupants.some((o) => o.u.kind === "pump")) {
        score += 25;
        reasons.push(
          `펌프차(${s.occupants
            .filter((o) => o.u.kind === "pump")
            .map((o) => o.u.callSign)
            .join("·")}) 바로 뒤 — 급수 거리 짧음`,
        );
      } else {
        reasons.push(
          `진입구까지 ${toEntrance}m — 큰길에서 중계 급수 (호스 약 ${Math.max(1, Math.ceil(toEntrance / HOSE_LENGTH_M))}본)`,
        );
      }
      if (freeHydrant && freeHydrant.distanceM <= 60) score += 8;
      score -= 0.2 * toEntrance;
      break;
    case "medical":
      if (s.type === "medical_post") {
        score += 30;
        reasons.push("임시응급의료소 자리");
      } else score -= 10;
      if (site?.turnaround) score += 8;
      score -= 0.1 * toEntrance;
      break;
    case "command":
      if (s.isCommand) {
        score += 40;
        reasons.push("현장지휘소 자리 — 전체 상황이 보이는 곳");
      }
      score -= 0.05 * toEntrance;
      break;
    case "investigation":
    case "standby":
      // 급하지 않은 차량은 진입구 앞을 막지 않고, 의료소 자리도 쓰지 않는다
      if (s.occupants.some((o) => o.duty === "attack" || o.duty === "rescue"))
        score -= 12;
      if (s.type === "medical_post") score -= 25;
      if (s.isCommand) score -= 4;
      // 뒤에 올 펌프차·구조대의 지령 위치를 먼저 차지하지 않는다
      {
        const pending = plan.pendingPlanned.get(s.id) ?? 0;
        const left = curbOf(s) - s.usedM - needM(s, u.kind);
        if (pending > 0 && left < pending) {
          score -= 25;
          cautions.push("뒤에 올 진압·구조 차량 자리를 차지함");
        } else if (pending > 0) {
          score -= 4;
        } else {
          reasons.push("뒤에 올 진압·구조 차량 자리를 막지 않는 곳");
        }
      }
      if (site && toEntrance >= 30) {
        score += 6;
        reasons.push("진입구 앞을 비워 두는 뒤쪽 자리");
      }
      break;
  }
  return score;
}

interface PlanState {
  /** 아직 자리를 받지 않은 펌프차·구조대가 지령 받은 위치별 필요 연석 길이(m) */
  pendingPlanned: Map<string, number>;
  takenHydrants: Set<string>;
  attackSides: Set<string>;
  hasAttack: boolean;
  hasHydrant: boolean;
  hydrantsAvailable: boolean;
}

function dutyFor(u: ResponseUnit, plan: PlanState): Duty {
  switch (u.kind) {
    case "command":
      return "command";
    case "investigation":
      return "investigation";
    case "ambulance":
      return "medical";
    case "rescue":
      return "rescue";
    case "tanker":
      return "supply";
    default:
      break;
  }
  if (/RIT|신속동료/.test(u.role)) return "rit";
  if (!plan.hasAttack) return "attack";
  if (/방어|차단|경계|엄호|연소/.test(u.role)) return "second_line";
  if (!plan.hasHydrant && plan.hydrantsAvailable) return "hydrant";
  if (/진압|관창|수관/.test(u.role)) return "second_line";
  return "standby";
}

function ordinal(n: number): string {
  return (
    ["첫째", "둘째", "셋째", "넷째", "다섯째", "여섯째", "일곱째", "여덟째"][
      n - 1
    ] ?? `${n}번째`
  );
}

export interface GuideInput {
  stagingCandidates: StagingCandidate[];
  ctx: SiteContext;
  arrivals: Record<string, ArrivalRecord> | undefined | null;
  /** 무전 호출 시 지휘관 호출명 (없으면 지휘차 호출명 또는 '현장지휘관') */
  commanderCallSign?: string;
}

export function buildArrivalGuide(input: GuideInput): ArrivalGuide {
  const { stagingCandidates, ctx } = input;
  const arrivals = input.arrivals ?? {};

  const slots: Slot[] = stagingCandidates.map((s) => ({
    id: s.id,
    label: shortLabel(s.label),
    fullLabel: s.label,
    type: s.type,
    isCommand: /지휘/.test(s.label),
    coordinates: s.coordinates,
    site: s.site,
    hydrants: nearestHydrants(s.coordinates, ctx.hydrants),
    occupants: [],
    usedM: 0,
    reservedM: 0,
  }));
  const stagingArea = makeStagingArea(slots, ctx);
  if (stagingArea) slots.push(stagingArea);
  const slotById = new Map(slots.map((s) => [s.id, s]));

  // 출동한 모든 차량 (지령 때 정한 위치와 함께)
  const planned = new Map<string, string>();
  const unitsAll: ResponseUnit[] = [];
  for (const s of stagingCandidates) {
    for (const u of s.units ?? []) {
      if (planned.has(u.callSign)) continue;
      planned.set(u.callSign, s.id);
      unitsAll.push(u);
    }
  }
  const commander =
    input.commanderCallSign ??
    unitsAll.find((u) => u.kind === "command")?.callSign ??
    "현장지휘관";

  // 도착 순서: 도착한 차는 도착 시각 순, 오는 중인 차는 출동 단계·도착 예상 시간 순
  const arrived = unitsAll
    .filter((u) => arrivals[u.callSign])
    .sort((a, b) =>
      arrivals[a.callSign].arrivedAt.localeCompare(
        arrivals[b.callSign].arrivedAt,
      ),
    );
  const enRoute = unitsAll
    .filter((u) => !arrivals[u.callSign])
    .sort(
      (a, b) =>
        PHASE_RANK[a.dispatchPhase] - PHASE_RANK[b.dispatchPhase] ||
        (a.routeDurationSeconds ?? 9e9) - (b.routeDurationSeconds ?? 9e9),
    );
  const order = [...arrived, ...enRoute];

  const plan: PlanState = {
    pendingPlanned: new Map(),
    takenHydrants: new Set(),
    attackSides: new Set(),
    hasAttack: false,
    hasHydrant: false,
    hydrantsAvailable: ctx.hydrants.length > 0,
  };
  const items: GuideItem[] = [];
  let attackSlot: Slot | null = null;
  let missingRoadInfo = false;

  // 다음에 올 구조대 1대 자리만 비워 둔다. 다음 대응단계에 출동하는 구조대 때문에
  // 지금 오는 차가 밀리지 않도록, 같은 단계(또는 앞 단계) 구조대만 기다린다.
  const pendingRescueLen = (
    fromIdx: number,
    phase?: ResponseUnit["dispatchPhase"],
  ) => {
    const next = order
      .slice(fromIdx)
      .find(
        (x) =>
          x.kind === "rescue" &&
          !arrivals[x.callSign]?.slotId &&
          (phase == null || PHASE_RANK[x.dispatchPhase] <= PHASE_RANK[phase]),
      );
    return next ? VEHICLE_SPECS[next.kind].lengthM + GAP_M : 0;
  };

  for (const u of order) {
    if (u.kind !== "pump" && u.kind !== "rescue") continue;
    const p = planned.get(u.callSign);
    if (p)
      plan.pendingPlanned.set(
        p,
        (plan.pendingPlanned.get(p) ?? 0) +
          VEHICLE_SPECS[u.kind].lengthM +
          GAP_M,
      );
  }

  order.forEach((u, idx) => {
    const rec = arrivals[u.callSign];
    if (u.kind === "pump" || u.kind === "rescue") {
      const p = planned.get(u.callSign);
      if (p)
        plan.pendingPlanned.set(
          p,
          Math.max(
            0,
            (plan.pendingPlanned.get(p) ?? 0) -
              VEHICLE_SPECS[u.kind].lengthM -
              GAP_M,
          ),
        );
    }
    const duty = dutyFor(u, plan);
    const plannedSlot = slotById.get(planned.get(u.callSign) ?? "");

    // 구조대가 아직 오는 중이면 선착 공격 자리 앞쪽을 비워 둔다 (SOP 213 2.2)
    if (attackSlot)
      attackSlot.reservedM = Math.min(
        pendingRescueLen(idx, u.dispatchPhase),
        Math.max(0, curbOf(attackSlot) - attackSlot.usedM),
      );

    // tryPass 안에서 값을 바꾸므로 타입을 넓혀 둔다
    let chosen = null as Slot | null;
    let reasons: string[] = [];
    let cautions: string[] = [];
    let cc = null as CitizenCost | null;
    let best = -Infinity;
    const locked = rec?.slotId ? (slotById.get(rec.slotId) ?? null) : null;

    const waiting = duty === "standby" || duty === "investigation";
    const tryPass = (allowVirtual: boolean) => {
      const candidates = locked ? [locked] : slots;
      for (const s of candidates) {
        const r: string[] = [];
        const c: string[] = [];
        if (!locked) {
          if (s.virtual && !allowVirtual) continue;
          if (!fits(s, u.kind, duty === "rescue")) continue;
          if (!canEnter(s, u.kind)) continue;
          // 의료소 자리는 구급차만, 구급차가 아닌 차는 쓰지 않음
          if (s.type === "medical_post" && duty !== "medical") continue;
        }
        let score = tacticalScore(s, u, duty, ctx, plan, r, c);
        const cit = citizenCost(s, u, ctx);
        score -= 0.6 * cit.cost;
        // 이 차를 세우면 뒤로 차가 못 지나감 → 후착대 진입·선착대 퇴각로 문제 (SOP 200 3.1.2.1)
        if (cit.keepsPassage === false) score -= duty === "attack" ? 4 : 8;
        if (plannedSlot && s.id === plannedSlot.id) score += 12;
        if (s.virtual) {
          r.push("자원대기소 — 진입구 앞을 비우고 지시를 기다리는 곳");
          if (!waiting)
            c.push("정해진 배치 자리가 모두 차서 자원대기소로 보냄");
        }
        if (score > best) {
          best = score;
          chosen = s;
          reasons = r;
          cautions = c;
          cc = cit;
        }
      }
    };
    tryPass(waiting);
    if (!chosen && !waiting) tryPass(true);

    const status: ArrivalStatus = rec ? rec.status : "en_route";
    const tag: GuideItem["tag"] = idx === 0 ? "선착대" : "후착대";
    const keepClear: string[] = [];
    let position: string;
    let hydrant: HydrantLink | undefined;

    if (!chosen) {
      position =
        "정해진 배치 자리가 모두 찼거나 들어갈 수 없음 — 가까운 큰길 가장자리에 정차, 지휘관 지시 대기";
      cautions.push(
        "배치 자리 부족 — 지휘관이 자원대기소를 정해 무전으로 알려 주세요",
      );
      items.push({
        callSign: u.callSign,
        kind: u.kind,
        station: u.station,
        role: u.role,
        dispatchPhase: u.dispatchPhase,
        order: idx + 1,
        tag,
        status,
        arrivedAt: rec?.arrivedAt,
        etaSeconds: u.routeDurationSeconds,
        duty,
        dutyLabel: DUTY_KO[duty],
        slotId: null,
        slotLabel: "자원대기 (자리 지정 필요)",
        position,
        plannedSlotId: plannedSlot?.id,
        plannedSlotLabel: plannedSlot?.label,
        changedFromPlan: !!plannedSlot,
        keepClear: ["교차로·횡단보도·버스정류장 앞"],
        traffic: "큰길 바깥 차로 가장자리 — 일반 차량 통행 유지",
        newClosure: true,
        reasons: [],
        cautions,
        radio: `${u.callSign}, ${commander}. 배치 자리 없음. 가까운 큰길 가장자리에 정차 후 대기, 지시 받고 투입. 이상.`,
        score: -999,
      });
      return;
    }

    const slot: Slot = chosen;
    if (!slot.site) missingRoadInfo = true;
    const k = slot.occupants.length + 1;
    const front = slot.occupants[slot.occupants.length - 1]?.u.callSign;
    const rescuePending = duty === "attack" && pendingRescueLen(idx + 1) > 0;

    if (duty === "attack") {
      position = rescuePending
        ? "진입구 정면을 조금 지나서 정차 — 정면은 구조대·특수차 자리로 비움"
        : "진입구에 가장 가까운 첫째 자리";
      if (rescuePending)
        keepClear.push("진입구 정면 (후착 구조대·특수차 자리)");
      reasons.push(
        "선착대는 후착대가 들어올 공간을 남기고 정차 (SOP 200 3.1.1.1)",
      );
    } else if (duty === "rescue" && slot === attackSlot) {
      position = "비워 둔 진입구 정면 자리";
    } else if (duty === "medical") {
      position = `${k === 1 ? "첫째 자리" : `${front} 뒤 ${ordinal(k)} 자리`} — 출구 쪽으로 머리를 두고 정차 (이송로 확보)`;
      keepClear.push("구급차 출구·이송로");
    } else {
      position = k === 1 ? "첫째 자리" : `${front} 뒤 ${ordinal(k)} 자리`;
    }

    // 소화전: 공격·점령·급수 차량이 가까운 빈 소화전을 점령
    if (
      duty === "attack" ||
      duty === "hydrant" ||
      duty === "supply" ||
      duty === "second_line"
    ) {
      const h = slot.hydrants.find((x) => !plan.takenHydrants.has(x.hydrantId));
      if (h && (duty !== "second_line" || h.distanceM <= 60)) {
        hydrant = h;
        plan.takenHydrants.add(h.hydrantId);
        if (duty === "hydrant" || duty === "supply") plan.hasHydrant = true;
        position += ` · ${h.kind} 소화전 ${h.distanceM}m 점령 (호스 약 ${h.hoses}본)`;
      } else if (
        (duty === "hydrant" || duty === "supply") &&
        ctx.hydrants.length
      ) {
        cautions.push(
          "가까운 빈 소화전 없음 — 물탱크차 순환 급수 (SOP 200 3.1.1.3)",
        );
      } else if (duty === "attack" && !ctx.hydrants.length) {
        cautions.push(
          "소화전 자료 없음 — 출동 중 예비 소방용수 2곳 이상 직접 확인 (SOP 200 2.2)",
        );
      }
    }
    if (slot.hydrants.length)
      keepClear.push("소화전 5m 이내 (도로교통법 제32조)");
    const site = slot.site;
    if (site?.road.crosswalkNear) keepClear.push("횡단보도");
    if (site?.road.busStopNear) keepClear.push("버스정류장 앞");
    if (site?.road.intersectionNear) keepClear.push("교차로 안쪽");
    if (cc && cc.keepsPassage === false) {
      cautions.push(
        "세우면 다른 차가 지나갈 3m가 남지 않음 — 이 자리 뒤로는 후착대 진입 불가",
      );
    } else if (cc && cc.keepsPassage) {
      keepClear.push("후착대 통로 3m");
    }
    if (site && !site.turnaround)
      cautions.push("회차 공간 없음 — 후진 진입·유도 요원");
    if (!site)
      cautions.push(
        "이 자리의 도로 정보 없음 — 도착 후 폭·차로를 확인해 알려 주세요",
      );
    if (site?.approach && !locked)
      reasons.push(`${site.approach.fromRoad}에서 꺾어 들어갈 수 있는 차종`);

    const changedFromPlan = !!plannedSlot && plannedSlot.id !== slot.id;
    if (changedFromPlan && !locked) {
      const why = !fits(plannedSlot!, u.kind, duty === "rescue")
        ? "지령 위치가 이미 찼음"
        : !canEnter(plannedSlot!, u.kind)
          ? "지령 위치로 꺾어 들어가기 어려움"
          : plannedSlot!.type === "medical_post" && duty !== "medical"
            ? "의료소 자리는 비워 둠"
            : "활동·통행을 함께 보면 이 자리가 더 나음";
      cautions.unshift(`지령 위치(${plannedSlot!.label})에서 변경 — ${why}`);
    }
    if (rec?.offPlan)
      cautions.unshift(
        "안내와 다른 자리에 세움 — 남은 차량 안내를 다시 계산함",
      );

    const newClosure = !!cc?.newClosure;
    const traffic = cc
      ? `${newClosure ? "새로 통제: " : "이미 통제한 구간에 이어 세움 — "}${cc.text}`
      : "—";

    const spot =
      duty === "attack"
        ? rescuePending
          ? "진입구 정면은 비우고 조금 지나서"
          : "진입구 가까이"
        : duty === "rescue" && slot === attackSlot
          ? "비워 둔 진입구 정면에"
          : k === 1
            ? "첫째 자리에"
            : `${front} 뒤에 붙여`;
    const clearShort = keepClear
      .filter((x) => !/^진입구 정면/.test(x))
      .map((x) => x.replace(/\s*\(.*\)$/, ""))
      .slice(0, 2);
    const self = u.callSign === commander;
    const radio = [
      self ? `[${u.callSign} 자체 배치]` : `${u.callSign}, ${commander}.`,
      `${slot.label}, ${spot} 정차.`,
      `임무 ${DUTY_SHORT[duty]}.`,
      hydrant ? `${hydrant.kind} 소화전 ${hydrant.distanceM}m 점령.` : "",
      clearShort.length ? `${clearShort.join("·")} 비울 것.` : "",
      self ? "" : "이상.",
    ]
      .filter(Boolean)
      .join(" ");

    // 자리 차지
    if (duty === "rescue" && slot === attackSlot) {
      slot.reservedM = Math.max(
        0,
        slot.reservedM - VEHICLE_SPECS[u.kind].lengthM - GAP_M,
      );
    }
    slot.usedM += needM(slot, u.kind);
    slot.occupants.push({ u, duty });
    if (duty === "attack") {
      plan.hasAttack = true;
      attackSlot = slot;
      if (slot.site) plan.attackSides.add(slot.site.side);
    }

    items.push({
      callSign: u.callSign,
      kind: u.kind,
      station: u.station,
      role: u.role,
      dispatchPhase: u.dispatchPhase,
      order: idx + 1,
      tag,
      status,
      arrivedAt: rec?.arrivedAt,
      etaSeconds: u.routeDurationSeconds,
      duty,
      dutyLabel: DUTY_KO[duty],
      slotId: slot.id,
      slotLabel: slot.label,
      slotCoordinates: slot.coordinates,
      arrivalRadiusM: slot.virtual ? 100 : 50,
      autoArrived: rec?.auto || undefined,
      position,
      plannedSlotId: plannedSlot?.id,
      plannedSlotLabel: plannedSlot?.label,
      changedFromPlan,
      keepClear: [...new Set(keepClear)],
      traffic,
      newClosure,
      hydrant,
      reasons: [...new Set(reasons)],
      cautions: [...new Set(cautions)],
      radio,
      score: Math.round(best),
    });
  });

  // 자리별 사용 현황과 시민 통행 영향
  const slotUses: SlotUse[] = slots
    .filter((s) => s.occupants.length)
    .map((s) => {
      const a = assessWith(
        s,
        s.occupants.map((o) => o.u),
        ctx,
      );
      return {
        slotId: s.id,
        label: s.label,
        roadName: s.site?.road.name ?? "도로 정보 없음",
        vehicles: s.occupants.map((o) => o.u.callSign),
        usedM: Math.round(s.usedM * 10) / 10,
        curbLengthM: curbOf(s),
        trafficImpact: a?.trafficImpact ?? "미상",
        trafficControl: a?.trafficControl ?? "현장 확인 필요",
        keepsPassage: a ? a.keepsPassage : null,
      };
    });
  const roads = new Set(slotUses.map((s) => s.roadName));
  const citizen = {
    roadsAffected: roads.size,
    newClosures: slotUses.length,
    lines: slotUses.map(
      (s) => `${s.label} (${s.vehicles.length}대): ${s.trafficControl}`,
    ),
  };

  const firstDue = items[0]?.callSign ?? null;
  return {
    items,
    firstDue,
    firstDueArrived: !!(firstDue && arrivals[firstDue]),
    nextUp: items.find((i) => i.status === "en_route")?.callSign ?? null,
    slots: slotUses,
    citizen,
    basis: [
      "SOP 200 3.1.1.1~3 (선착대 위치·급수·소화전 점령)",
      "SOP 200 3.1.2.1~2 (후착대: 회차·소화전·퇴각로·특수차 진입로)",
      "SOP 213 2.2 (굴절·사다리차 배치 공간 확보)",
      "SOP 100 4.6 (RIT 지휘소 대기)",
      "도로교통법 제32조 (소방용수시설 5m)",
      "서울시 소방차 통행로 폭 3m",
    ],
    missingRoadInfo,
  };
}

/** 안내판 요약 (마크다운) — 타임라인 공유용 */
export function arrivalGuideMarkdown(g: ArrivalGuide): string {
  const rows = g.items.map(
    (i) =>
      `| ${i.order} | **${i.callSign}** ${i.tag === "선착대" ? "(선착대)" : ""} | ${i.status === "en_route" ? "오는 중" : i.status === "arrived" ? "도착" : "배치 완료"} | ${i.slotLabel} | ${DUTY_SHORT[i.duty]} | ${i.newClosure ? "새 통제" : "기존 구간"} |`,
  );
  return [
    "| 순서 | 차량 | 상태 | 배치 자리 | 임무 | 통행 |",
    "| :--- | :--- | :--- | :--- | :--- | :--- |",
    ...rows,
  ].join("\n");
}
