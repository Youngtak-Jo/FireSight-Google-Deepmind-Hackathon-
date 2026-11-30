/**
 * 구조대상자 위치 확률 추정 — 피난심리(귀소·지광·좌회·추종·퇴피 본능) 반영
 *
 * 소방학 이론에서 피난계획 때 고려하는 인간의 본능(귀소·지광·추종·퇴피·좌회)과
 * 아동·공포 상황의 은신, 연기 속 쓰러짐을 함께 넣어, 신고된 구조대상자가 지금 어디에
 * 있을 가능성이 높은지 방(구역) 단위 확률로 계산한다.
 *
 * 방법: 신고 위치(또는 위치 미상이면 그럴듯한 시작 위치)에서 가상 인원 수백 명을
 * 건물 연결 구조를 따라 30초 단위로 움직여 본다(몬테카를로). 자력으로 나간 경우는
 * 빼고(아직 안에 있다고 신고된 사람이므로) 남은 위치 분포를 확률로 쓴다.
 *
 * 탐색 순서·중점범위: SOP 202 3.1.2(화점실→인근실→연소층→직상층), 4.1~4.5,
 * SOP 200 3.4(인명검색 중점지역 — 막다른 통로·엘리베이터·화장실·창·출입구·계단).
 * 같은 입력이면 같은 결과(고정 난수) — 서버·화면·테스트가 같은 값을 본다.
 */
import type { IncidentState, SceneRoom } from './incident-engine.ts';

export type Instinct = 'homing' | 'light' | 'left' | 'follow' | 'avoid' | 'shelter' | 'incapacitated' | 'immobile';

export const INSTINCT_LABEL: Record<Instinct, string> = {
  homing: '귀소본능',
  light: '지광본능',
  left: '좌회본능',
  follow: '추종본능',
  avoid: '퇴피본능',
  shelter: '은신 (폐쇄공간)',
  incapacitated: '연기 속 쓰러짐',
  immobile: '자력 이동 불가',
};

export const INSTINCT_DESC: Record<Instinct, string> = {
  homing: '들어온 길·익숙한 출입구로 되돌아감 (낯선 비상계단보다 들어온 문)',
  light: '밝은 곳 — 출입구·광장·창·유도등 쪽으로 향함',
  left: '갈림길에서 왼쪽으로 도는 경향',
  follow: '많은 사람이 가는 쪽·넓은 통로를 따라감',
  avoid: '불·연기 반대쪽으로 피함',
  shelter: '아동·공포 시 화장실·구석·테이블 아래 등 닫힌 곳에 숨음',
  incapacitated: '연기 흡입으로 이동 중 쓰러짐 — 이동 경로 위',
  immobile: '부상·거동 불편으로 신고 위치에 머묾',
};

export interface VictimZone {
  roomId: string;
  name: string;
  floor: number;
  /** 아직 안에 있는 구조대상자 중 이 구역에 있을 확률 (0~1) */
  probability: number;
  /** 이 구역에 있을 것으로 기대되는 인원 */
  expected: number;
  reasons: Array<{ instinct: Instinct; share: number }>;
  /** 영상·현장 보고로 확인된 내용 */
  evidence?: string;
  /** 구역 안에서 먼저 볼 곳 */
  searchHint: string;
  /** 도면에 없는 추정 구역 (예: 화장실) */
  virtual?: boolean;
  center: { x: number; z: number };
  bounds?: SceneRoom['bounds'];
  smoke: number;
  fire: boolean;
}

export interface VictimSearchAssessment {
  generatedAt: string;
  /** 위치 확인이 필요한 구조대상자 수 (신고 합계) */
  totalReported: number;
  /** 시뮬레이션상 아직 안에 남아 있을 기대 인원 */
  stillInsideExpected: number;
  /** 자력으로 빠져나갔을 가능성 (0~1) */
  selfEvacuatedShare: number;
  zones: VictimZone[];
  /** SOP 202 기준 검색 순서 (우선순위 1부터) */
  searchOrder: Array<{ rank: number; roomId: string; text: string }>;
  rescueUnit: string;
  radio: string;
  method: string[];
  basis: string[];
}

/* ───────────── 난수 (고정 씨앗) ───────────── */
function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/* ───────────── 공간 그래프 ───────────── */
type ExitKind = 'outside' | 'stair' | 'station';

interface Node {
  id: string;
  name: string;
  floor: number;
  type: SceneRoom['type'] | 'restroom';
  center: { x: number; z: number };
  bounds?: SceneRoom['bounds'];
  /** 이 구역에 붙은 계단 이름 */
  stairName?: string;
  neighbors: string[];
  smoke: number;
  fire: boolean;
  exit: ExitKind | null;
  /** 밝음 (출입구·광장·창·유도등) 0~1 */
  light: number;
  /** 넓은 통로 (추종) 0~1 */
  width: number;
  deadEnd: boolean;
  virtual?: boolean;
  fireHops: number;
  homeHops: number;
  exitHops: number;
}

const has = (s: string, re: RegExp) => re.test(s);

function overlaps(b: SceneRoom['bounds'], p: { x: number; z: number; width: number; depth: number }) {
  return Math.abs(b.x - p.x) * 2 < b.width + p.width && Math.abs(b.z - p.z) * 2 < b.depth + p.depth;
}

function bfs(nodes: Map<string, Node>, sources: string[]): Map<string, number> {
  const d = new Map<string, number>();
  const q = [...sources];
  for (const s of sources) d.set(s, 0);
  while (q.length) {
    const cur = q.shift()!;
    for (const n of nodes.get(cur)?.neighbors ?? []) {
      if (!d.has(n)) {
        d.set(n, d.get(cur)! + 1);
        q.push(n);
      }
    }
  }
  return d;
}

function buildGraph(state: IncidentState, needRestroomFloor: number | null): { nodes: Map<string, Node>; fireFloor: number | null } {
  const nodes = new Map<string, Node>();
  const zones = state.scene.fireZones;
  const smokeBy = new Map<string, number>();
  const fireRooms = new Set<string>();
  for (const z of zones) {
    if (!z.roomId) continue;
    smokeBy.set(z.roomId, Math.max(smokeBy.get(z.roomId) ?? 0, z.smokeDensity));
    if (z.hasFlames) fireRooms.add(z.roomId);
  }
  const origin = [...zones].filter((z) => z.hasFlames).sort((a, b) => b.flameIntensity - a.flameIntensity)[0] ?? zones[0];
  const fireFloor = origin ? origin.floor : null;
  const groundLevel = Math.min(...state.scene.floors.filter((f) => f.level >= 1).map((f) => f.level), 1);

  for (const f of state.scene.floors) {
    for (const r of f.rooms) {
      const name = r.name;
      let exit: ExitKind | null = null;
      if (has(name, /역\s*연결|연결통로|지하철/)) exit = 'station';
      else if (f.level === groundLevel && (has(name, /GATE|출입구|정문|후문|[동서남북]문/) || (r.type === 'lobby' && (r.doors.length > 0 || r.windows.length > 0))))
        exit = 'outside';
      const stair = state.scene.stairs.find((s) => s.fromFloor <= f.level && s.toFloor >= f.level && overlaps(r.bounds, s.position));
      if (!exit && stair) exit = 'stair';
      const big = r.bounds.width * r.bounds.depth;
      nodes.set(r.id, {
        id: r.id,
        name,
        floor: f.level,
        type: has(name, /화장실/) ? 'restroom' : r.type,
        center: { x: r.bounds.x, z: r.bounds.z },
        bounds: r.bounds,
        stairName: stair?.name,
        neighbors: [...new Set(r.connectedRoomIds)],
        smoke: smokeBy.get(r.id) ?? 0,
        fire: fireRooms.has(r.id),
        exit,
        light: Math.min(
          1,
          (exit ? 0.6 : 0) + (r.type === 'lobby' ? 0.4 : 0) + (r.windows.length ? 0.3 : 0) + (exit === 'stair' ? 0.1 : 0) + (big > 150 ? 0.1 : 0)
        ),
        width: r.type === 'corridor' || r.type === 'lobby' ? 1 : big > 150 ? 0.5 : 0.2,
        deadEnd: false,
        fireHops: 0,
        homeHops: 0,
        exitHops: 0,
      });
    }
  }
  // 연결을 양방향으로
  for (const n of nodes.values()) for (const m of n.neighbors) nodes.get(m)?.neighbors.includes(n.id) === false && nodes.get(m)!.neighbors.push(n.id);
  for (const n of nodes.values()) n.neighbors = n.neighbors.filter((m) => nodes.has(m));

  // 도면에 화장실이 없는데 '화장실'로 간 사람이 있으면 화재층 통로에 추정 화장실을 붙인다
  if (needRestroomFloor !== null && ![...nodes.values()].some((n) => n.type === 'restroom' && n.floor === needRestroomFloor)) {
    const host =
      [...nodes.values()].filter((n) => n.floor === needRestroomFloor && n.type === 'corridor').sort((a, b) => b.neighbors.length - a.neighbors.length)[0] ??
      [...nodes.values()].find((n) => n.floor === needRestroomFloor);
    if (host) {
      const id = `virtual-restroom-${needRestroomFloor}`;
      nodes.set(id, {
        id,
        name: `화장실 (도면 미확인 · ${needRestroomFloor < 0 ? `지하${-needRestroomFloor}층` : `${needRestroomFloor}층`})`,
        floor: needRestroomFloor,
        type: 'restroom',
        center: { ...host.center },
        neighbors: [host.id],
        smoke: Math.min(1, host.smoke * 0.8),
        fire: false,
        exit: null,
        light: 0,
        width: 0.1,
        deadEnd: true,
        virtual: true,
        fireHops: 0,
        homeHops: 0,
        exitHops: 0,
      });
      host.neighbors.push(id);
    }
  }
  for (const n of nodes.values()) {
    if (!n.virtual) n.deadEnd = n.neighbors.length <= 1 && !n.exit;
  }
  const fireIds = [...nodes.values()].filter((n) => n.fire).map((n) => n.id);
  const fh = bfs(nodes, fireIds.length ? fireIds : origin?.roomId ? [origin.roomId] : []);
  // 귀소: 사람들이 들어온 출입구 = 계단이 아닌 출입구(평소 동선). 없으면 아무 출구
  const homes = [...nodes.values()].filter((n) => n.exit === 'outside' || n.exit === 'station').map((n) => n.id);
  const exits = [...nodes.values()].filter((n) => n.exit).map((n) => n.id);
  const hh = bfs(nodes, homes.length ? homes : exits);
  const eh = bfs(nodes, exits);
  for (const n of nodes.values()) {
    n.fireHops = fh.get(n.id) ?? 6;
    n.homeHops = hh.get(n.id) ?? 8;
    n.exitHops = eh.get(n.id) ?? 8;
  }
  return { nodes, fireFloor };
}

/* ───────────── 가상 인원 ───────────── */
type Kind = 'adult' | 'child' | 'staff' | 'immobile';

interface Agent {
  kind: Kind;
  /** 신고자가 정확한 위치를 알려 온 사람 — 그 자리에 머물(구조 요청·대기) 가능성이 큼 */
  anchored: boolean;
  weight: number;
  at: string;
  prev?: string;
  state: 'moving' | 'shelter' | 'down' | 'out';
  why: Partial<Record<Instinct, number>>;
}

const OCCUPANCY: Partial<Record<Node['type'], number>> = { dining: 3, retail: 3, lobby: 2, office: 2, corridor: 1, kitchen: 1, restroom: 1 };

function splitGroups(label: string, count: number, mobility = ''): Array<{ kind: Kind; n: number }> {
  const text = `${label} ${mobility}`;
  if (has(text, /거동\s*불|휠체어|의식\s*(없|저하)|쓰러|골절|고립/)) return [{ kind: 'immobile', n: count }];
  const kids = Math.min(count, Number(text.match(/(?:아동|어린이|아이)\s*(\d+)/)?.[1] ?? (has(text, /아동|어린이|아이/) ? 1 : 0)));
  const staff = has(text, /직원|종업원|근무자|관계자/);
  const out: Array<{ kind: Kind; n: number }> = [];
  if (kids) out.push({ kind: 'child', n: kids });
  if (count - kids > 0) out.push({ kind: staff ? 'staff' : 'adult', n: count - kids });
  return out;
}

/* ───────────── 시뮬레이션 ───────────── */
const W = {
  avoid: 1.1,
  smoke: 1.6,
  light: 0.9,
  homing: { adult: 1.1, child: 0.6, staff: 0.5, immobile: 0 },
  exitKnow: { adult: 0.3, child: 0.1, staff: 1.2, immobile: 0 },
  follow: 0.7,
  left: 0.45,
  stay: -0.4,
};

function leftness(nodes: Map<string, Node>, prev: string | undefined, cur: string, next: string): number {
  if (!prev) return 0;
  const a = nodes.get(prev)!.center;
  const b = nodes.get(cur)!.center;
  const c = nodes.get(next)!.center;
  const hx = b.x - a.x;
  const hz = b.z - a.z;
  const dx = c.x - b.x;
  const dz = c.z - b.z;
  const hl = Math.hypot(hx, hz);
  const dl = Math.hypot(dx, dz);
  if (hl < 0.5 || dl < 0.5) return 0;
  // x = 동쪽, z = 남쪽(화면 아래) 기준: 진행 방향의 왼쪽 = (hz, -hx)
  return (dx * hz - dz * hx) / (hl * dl);
}

export interface VictimSearchOptions {
  now?: number;
  agentsPerPerson?: number;
  seed?: number;
}

export function assessVictimSearch(state: IncidentState, opts: VictimSearchOptions = {}): VictimSearchAssessment | null {
  const people = state.peopleSummary;
  if (!state.building || !people || people.totalReported <= 0 || state.scene.floors.length === 0) return null;
  const now = opts.now ?? Date.now();
  const rand = mulberry32(opts.seed ?? 20261130);
  const N = opts.agentsPerPerson ?? 240;

  const zones = state.scene.fireZones;
  const origin = [...zones].filter((z) => z.hasFlames).sort((a, b) => b.flameIntensity - a.flameIntensity)[0] ?? zones[0];
  const fireFloor = origin ? origin.floor : null;
  const needRestroom = people.entries.some((e) => has(`${e.label} ${e.areaLabel ?? ''}`, /화장실/)) ? (fireFloor ?? null) : null;
  const { nodes } = buildGraph(state, needRestroom);
  if (nodes.size === 0) return null;
  const list = [...nodes.values()];

  // 시작 위치
  const agents: Agent[] = [];
  const pick = (cands: Array<[string, number]>) => {
    const total = cands.reduce((s, [, w]) => s + w, 0);
    let r = rand() * total;
    for (const [id, w] of cands) if ((r -= w) <= 0) return id;
    return cands[cands.length - 1][0];
  };
  const floorCands = (floor: number, kind: Kind, label: string): Array<[string, number]> =>
    list
      .filter((n) => n.floor === floor && !n.exit)
      .map((n): [string, number] => [n.id, (OCCUPANCY[n.type] ?? 1) * (kind === 'staff' && n.type === 'kitchen' ? 4 : 1) * (has(label, /화장실/) && n.type === 'restroom' ? 8 : 1)]);
  let totalPeople = 0;
  for (const e of people.entries) {
    if (e.count <= 0) continue;
    totalPeople += e.count;
    for (const g of splitGroups(e.label, e.count, e.mobilityOrInjury)) {
      for (let i = 0; i < N; i++) {
        let start: string | undefined;
        if (e.roomId && nodes.has(e.roomId)) start = e.roomId;
        else if (typeof e.floor === 'number') start = pick(floorCands(e.floor, g.kind, e.label).length ? floorCands(e.floor, g.kind, e.label) : list.map((n) => [n.id, 1]));
        else {
          // 위치 미상: 화장실이면 화재층 추정 화장실, 아니면 화재층 위주
          const fl = fireFloor ?? list[0].floor;
          const c = floorCands(fl, g.kind, e.label);
          const near = list.filter((n) => Math.abs(n.floor - fl) === 1 && !n.exit).map((n): [string, number] => [n.id, 0.3]);
          start = pick([...c, ...near].length ? [...c, ...near] : list.map((n) => [n.id, 1]));
        }
        agents.push({ kind: g.kind, anchored: !!(e.roomId && nodes.has(e.roomId)), weight: g.n / N, at: start!, state: g.kind === 'immobile' ? 'down' : 'moving', why: g.kind === 'immobile' ? { immobile: 1 } : {} });
      }
    }
  }
  if (!agents.length) return null;

  // 신고 후 경과 시간만큼 30초 단위로 (최소 2, 최대 10단계)
  const reported = people.entries.map((e) => (e.lastKnownTime ? Date.parse(e.lastKnownTime) : NaN)).filter(Number.isFinite);
  const zoneTimes = zones.map((z) => Date.parse(z.reportedAt)).filter(Number.isFinite);
  const t0 = Math.min(...(reported.length ? reported : zoneTimes.length ? zoneTimes : [now]));
  const steps = Math.max(2, Math.min(10, Math.round((now - t0) / 30000)));

  const flow = new Map<string, number>();
  for (let step = 0; step < steps; step++) {
    const moves = new Map<string, number>();
    for (const a of agents) {
      if (a.state !== 'moving') continue;
      const cur = nodes.get(a.at)!;
      // 연기 속 쓰러짐
      const tox = Math.min(1, cur.smoke + (cur.fire ? 0.3 : 0));
      const k = a.kind === 'child' ? 1.3 : 0.8;
      if (rand() < 1 - Math.exp(-k * tox * tox * 0.5)) {
        a.state = 'down';
        a.why.incapacitated = (a.why.incapacitated ?? 0) + 2;
        continue;
      }
      // 출구에 닿으면 대부분 빠져나감
      if (cur.exit && rand() < (cur.exit === 'stair' ? 0.65 : 0.8) * (1 - cur.smoke * 0.4)) {
        a.state = 'out';
        continue;
      }
      // 아동·공포: 연기가 차면 닫힌 곳에 숨음
      const shelterP = ((a.kind === 'child' ? 0.4 : 0.08) + (a.anchored && a.prev === undefined ? 0.25 : 0)) * (cur.smoke >= 0.4 ? 1 : 0.5);
      if ((cur.deadEnd || cur.type === 'restroom' || cur.type === 'dining') && rand() < shelterP) {
        a.state = 'shelter';
        a.why.shelter = (a.why.shelter ?? 0) + 2;
        continue;
      }
      // 이웃 구역 고르기 (점수 + 무작위)
      const opts2: Array<{ id: string; s: number; parts: Partial<Record<Instinct, number>> }> = [
        {
          id: cur.id,
          s: W.stay + (a.kind === 'child' && (cur.deadEnd || cur.type === 'restroom') ? 0.6 : 0) + (a.anchored && a.prev === undefined ? 1.4 : 0),
          parts: {},
        },
      ];
      for (const nid of cur.neighbors) {
        const n = nodes.get(nid)!;
        const parts: Partial<Record<Instinct, number>> = {
          avoid: W.avoid * Math.max(-1.5, Math.min(1.5, n.fireHops - cur.fireHops)) - W.smoke * (n.smoke - cur.smoke) - (n.fire ? 2 : 0),
          light: W.light * (n.light - cur.light),
          homing: W.homing[a.kind] * (cur.homeHops - n.homeHops) + W.exitKnow[a.kind] * (cur.exitHops - n.exitHops),
          follow: W.follow * (n.width * 0.5 + Math.min(1, (flow.get(`${cur.id}>${nid}`) ?? 0) / Math.max(1, agents.length * 0.1))),
          left: W.left * leftness(nodes, a.prev, cur.id, nid),
        };
        if (a.kind === 'child' && n.deadEnd) parts.shelter = 0.5 * (cur.smoke >= 0.4 ? 1 : 0.3);
        const s = Object.values(parts).reduce((x, y) => x + (y ?? 0), 0);
        opts2.push({ id: nid, s, parts });
      }
      let best = opts2[0];
      let bestV = -Infinity;
      for (const o of opts2) {
        const g = -Math.log(-Math.log(Math.max(1e-9, rand()))) * 0.7;
        if (o.s + g > bestV) {
          bestV = o.s + g;
          best = o;
        }
      }
      if (best.id !== cur.id) {
        const top = (Object.entries(best.parts) as Array<[Instinct, number]>).filter(([, v]) => v > 0).sort((x, y) => y[1] - x[1])[0];
        if (top) a.why[top[0]] = (a.why[top[0]] ?? 0) + 1;
        moves.set(`${cur.id}>${best.id}`, (moves.get(`${cur.id}>${best.id}`) ?? 0) + 1);
        a.prev = cur.id;
        a.at = best.id;
      }
    }
    for (const [k2, v] of moves) flow.set(k2, (flow.get(k2) ?? 0) * 0.5 + v);
  }

  // 결과: 아직 안에 있는 가상 인원의 위치 분포
  const inside = agents.filter((a) => a.state !== 'out');
  const insideW = inside.reduce((s, a) => s + a.weight, 0);
  const outW = agents.filter((a) => a.state === 'out').reduce((s, a) => s + a.weight, 0);
  const byRoom = new Map<string, { w: number; why: Partial<Record<Instinct, number>> }>();
  for (const a of inside) {
    const r = byRoom.get(a.at) ?? { w: 0, why: {} };
    r.w += a.weight;
    const tot = Object.values(a.why).reduce((x, y) => x + (y ?? 0), 0);
    if (tot === 0) {
      r.why.immobile = (r.why.immobile ?? 0) + (a.kind === 'immobile' ? a.weight : 0);
    }
    for (const [k3, v] of Object.entries(a.why) as Array<[Instinct, number]>) r.why[k3] = (r.why[k3] ?? 0) + (a.weight * v) / Math.max(1, tot);
    byRoom.set(a.at, r);
  }

  // 영상·고프로에서 확인된 사람 → 해당 구역에 근거로 표시
  const evidence = videoEvidence(state, nodes);

  const zonesOut: VictimZone[] = [...byRoom.entries()]
    .map(([id, r]) => {
      const n = nodes.get(id)!;
      const whyTot = Object.values(r.why).reduce((x, y) => x + (y ?? 0), 0) || 1;
      const reasons = (Object.entries(r.why) as Array<[Instinct, number]>)
        .map(([instinct, v]) => ({ instinct, share: v / whyTot }))
        .filter((x) => x.share >= 0.08)
        .sort((x, y) => y.share - x.share)
        .slice(0, 3);
      return {
        roomId: id,
        name: n.name,
        floor: n.floor,
        probability: insideW > 0 ? r.w / insideW : 0,
        expected: r.w,
        reasons,
        evidence: evidence.get(id),
        searchHint: searchHint(n, reasons),
        virtual: n.virtual,
        center: n.center,
        bounds: n.bounds,
        smoke: n.smoke,
        fire: n.fire,
      };
    })
    .filter((z) => z.probability >= 0.01 || z.evidence)
    .sort((a, b) => b.probability - a.probability);
  // 영상으로 본 구역이 목록에 없으면 추가
  for (const [id, text] of evidence) {
    if (zonesOut.some((z) => z.roomId === id)) continue;
    const n = nodes.get(id)!;
    zonesOut.push({ roomId: id, name: n.name, floor: n.floor, probability: 0, expected: 0, reasons: [], evidence: text, searchHint: searchHint(n, []), virtual: n.virtual, center: n.center, bounds: n.bounds, smoke: n.smoke, fire: n.fire });
  }

  // 검색 순서: 영상 확인 → 확률 × 위험(화점·연기) — SOP 202 3.1.2 화점실·인근실 먼저
  const urgency = (z: VictimZone) => (z.evidence ? 2 : 0) + z.probability * (1 + (z.fire ? 0.6 : 0) + z.smoke * 0.5 + (nodes.get(z.roomId)!.fireHops <= 1 ? 0.3 : 0));
  const ordered = [...zonesOut].sort((a, b) => urgency(b) - urgency(a)).slice(0, 5);
  const searchOrder = ordered.map((z, i) => ({
    rank: i + 1,
    roomId: z.roomId,
    text: `${z.name} — ${z.evidence ? '영상 확인 · ' : ''}${Math.round(z.probability * 100)}% · ${z.searchHint}`,
  }));
  const rescueUnit = firstRescueUnit(state);
  const radioTop = ordered
    .slice(0, 3)
    .map((z, i) => `${'①②③'[i]} ${shortName(z.name)} ${z.searchHint.replace(/\s*\(.*?\)/g, '').split(' · ')[0]}${z.evidence ? ' (영상 확인)' : ` 약 ${Math.round(z.probability * 100)}%`}`)
    .join(', ');
  const radio = `${rescueUnit}, ${rescueUnit}, 여기 현장지휘대. 구조대상자 우선 검색 구역 ${radioTop}. 검색 완료 구역은 무전 보고 바람.`;

  return {
    generatedAt: new Date(now).toISOString(),
    totalReported: totalPeople,
    stillInsideExpected: insideW,
    selfEvacuatedShare: totalPeople > 0 ? outW / totalPeople : 0,
    zones: zonesOut,
    searchOrder,
    rescueUnit,
    radio,
    method: [
      `신고 ${totalPeople}명 × 가상 인원 ${N}명씩, 30초 단위 ${steps}단계 이동 시뮬레이션 (아직 안에 있다고 보고 빠져나간 경우는 제외)`,
      '본능 가중치: 퇴피(불·연기 반대) > 귀소(들어온 출입구) > 지광(밝은 곳) > 추종(넓은 통로·다수 흐름) > 좌회(갈림길 왼쪽)',
      '아동은 연기가 차면 닫힌 곳에 숨을 가능성↑, 연기 농도가 높을수록 이동 중 쓰러질 가능성↑',
    ],
    basis: ['SOP 202 3.1.2 (화점실→인근실→연소층→직상층)', 'SOP 202 4.1~4.5 (인명탐색 중점범위)', 'SOP 200 3.4 (인명검색 중점지역)', 'SOP 203 1.4 (위험 절박·노약자 우선)'],
  };
}

function shortName(name: string): string {
  return name.replace(/\(.*?\)/g, '').replace(/식당가 B-12 /, '').replace(/지하1층 /, '').trim();
}

function searchHint(n: Node, reasons: Array<{ instinct: Instinct }>): string {
  const r = new Set(reasons.map((x) => x.instinct));
  if (n.type === 'restroom') return '칸막이 안·세면대 아래 (아동 은신)';
  if (n.fire) return '화염 반대쪽 구석·막힌 곳·급기구 쪽 (SOP 202 4.1)';
  if (n.exit === 'stair') return `${n.stairName ?? '계단실'} 입구·첫 계단참 (출구 직전 쓰러짐)`;
  if (n.exit) return '출입문 바로 안쪽·문 앞 (귀소·지광 — 출구 직전)';
  if (n.type === 'corridor') return r.has('left') ? '진행 방향 왼쪽 벽 따라·갈림길' : '벽 따라·출입구·계단 앞';
  if (n.type === 'kitchen') return '뒷문·창고·냉장실 쪽';
  if (n.deadEnd || r.has('shelter')) return '출입구 반대쪽 안쪽 구석·테이블 아래 (SOP 202 4.5)';
  return '출입구 → 바닥 → 벽 → 집기 아래 순 (SOP 202 4.5)';
}

function firstRescueUnit(state: IncidentState): string {
  const units = state.scene.stagingCandidates.flatMap((c) => c.units ?? []);
  const rescue = units.filter((u) => u.kind === 'rescue').sort((a, b) => (a.routeDurationSeconds ?? 1e9) - (b.routeDurationSeconds ?? 1e9))[0];
  return rescue?.callSign ?? '구조대';
}

const TYPE_WORDS: Partial<Record<Node['type'], string[]>> = {
  dining: ['홀', '좌석', '식당'],
  kitchen: ['주방'],
  corridor: ['통로', '복도'],
  lobby: ['광장', '로비'],
  retail: ['매장'],
  restroom: ['화장실'],
};

/** 현장 영상·고프로에서 사람을 본 위치 → 구역 */
function videoEvidence(state: IncidentState, nodes: Map<string, Node>): Map<string, string> {
  const out = new Map<string, string>();
  const seen: Array<{ text: string; floor?: number; n: number; who: string }> = [];
  for (const f of state.videoFeeds ?? []) {
    const a = f.analysis;
    if (a && a.victimsVisible > 0 && a.confidence >= 0.35) seen.push({ text: `${a.victimNote} ${f.locationLabel}`, floor: f.floor, n: a.victimsVisible, who: `영상·${f.unit}` });
  }
  for (const c of state.clipReviews ?? []) {
    const v = c.briefing?.victims;
    if (v && v.max > 0) seen.push({ text: `${v.note ?? ''} ${c.entryLabel}`, n: v.max, who: `고프로·${c.unit}` });
  }
  for (const s of seen) {
    let best: { id: string; score: number } | null = null;
    for (const n of nodes.values()) {
      if (s.floor !== undefined && n.floor !== s.floor && s.floor !== 1) continue;
      const tokens = n.name.replace(/[()·—-]/g, ' ').split(/\s+/).filter((t) => t.length >= 2);
      let score = tokens.filter((t) => s.text.includes(t)).length + (TYPE_WORDS[n.type] ?? []).filter((w) => s.text.includes(w)).length * 1.5;
      if (n.virtual) score *= 0.5;
      if (score > 0 && (!best || score > best.score)) best = { id: n.id, score };
    }
    if (best) out.set(best.id, `${s.who}: ${s.n}명 목격`);
  }
  return out;
}

/** 브리핑용 짧은 글 */
export function victimSearchLines(v: VictimSearchAssessment, max = 3): string[] {
  return [
    `구조대상자 ${v.totalReported}명 중 안에 남았을 기대 ${v.stillInsideExpected.toFixed(1)}명 (자력 대피 가능성 ${Math.round(v.selfEvacuatedShare * 100)}%)`,
    ...v.searchOrder.slice(0, max).map((s) => `${s.rank}. ${s.text}`),
  ];
}
