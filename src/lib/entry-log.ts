/**
 * 대원군 진입 기록 (SOP 201 3.7 "지휘부에서는 진입대원 현황 파악 및 관리")
 *
 * 현장에서는 지휘관·통신담당이 "영동펌프 지하1층 서측계단 진입" 처럼 대원군(차량 단위)의 진입·위치·탈출을
 * 기록하고 네이버웍스에도 올리며, 무전은 녹음된다. 이 기록을 한 곳에 모아
 *  - 대원군별 진입 현황판 (안에 있는지, 몇 분째, 마지막 보고 위치)
 *  - 휴대전화 번호 위치 조회의 '투입 층·진입 지점·마지막 무전 위치'를 자동으로 채운다 (phone-locate.ts)
 *
 * 글 해석은 규칙 기반 (호출명·층·계단·방 이름·진입/탈출 낱말). 애매하면 '확인 필요'로 남긴다.
 */
import type { SceneSpec, SceneRoom } from './incident-engine.ts';
import type { CrewEntryPoint } from './crew-tracking.ts';
import type { CrewPhone } from './phone-locate.ts';

export type EntryKind = 'enter' | 'report' | 'exit';
export type EntrySource = 'manual' | 'naverworks' | 'radio' | 'timeline';

export const ENTRY_KIND_LABEL: Record<EntryKind, string> = { enter: '진입', report: '위치 보고', exit: '탈출' };
export const ENTRY_SOURCE_LABEL: Record<EntrySource, string> = { manual: '직접 기록', naverworks: '네이버웍스', radio: '무전 녹음', timeline: '사건 기록 글' };

export interface ParsedEntry {
  unit: string;
  kind: EntryKind;
  /** 지시(강남10 → 영동펌프)인지 보고(영동펌프 → 강남10)인지 */
  voice: 'report' | 'order' | 'note';
  count?: number;
  floor?: number;
  entryId?: string;
  entryLabel?: string;
  entryX?: number;
  entryZ?: number;
  roomId?: string;
  roomLabel?: string;
  x?: number;
  z?: number;
  /** 단위·동작·위치가 모두 잡히면 high */
  confidence: 'high' | 'low';
  missing: string[];
}

export interface EntryLogItem extends ParsedEntry {
  id: string;
  at: string;
  source: EntrySource;
  text: string;
  recordedBy?: string;
  /** 자동 인식(네이버웍스·무전·글)으로 들어와 아직 사람이 확인 안 함 */
  auto: boolean;
  postedToNaverWorks?: string;
  demo?: boolean;
}

const norm = (s: string) => s.replace(/\s+/g, '').replace(/[.,·:;!?"'()[\]]/g, '');
const shortRoom = (n: string) => n.replace(/\s*\(.*?\)/g, '').trim();

/** 방 이름에서 찾을 열쇠말: 전체, 마지막 두 낱말, 마지막 낱말(2글자 이상·흔한 말 제외) */
function roomKeys(r: SceneRoom): string[] {
  const name = shortRoom(r.name).replace(/^지하\d층\s*|^\d층\s*/, '');
  const words = name.split(/\s+/).filter(Boolean);
  const keys = new Set<string>([norm(name)]);
  if (words.length >= 2) keys.add(norm(words.slice(-2).join('')));
  const last = words[words.length - 1];
  if (last && last.length >= 2 && !/^(홀|구역|통로|매장|광장|주택|판잣집|창고|골목)$/.test(last)) keys.add(norm(last));
  return [...keys].filter((k) => k.length >= 2);
}

const SIDE: Record<string, string[]> = { 서측: ['서측', '서쪽'], 동측: ['동측', '동쪽'], 남측: ['남측', '남쪽'], 북측: ['북측', '북쪽'] };

function matchEntry(textN: string, floor: number | undefined, entries: CrewEntryPoint[]): CrewEntryPoint | undefined {
  let best: { e: CrewEntryPoint; s: number } | undefined;
  for (const e of entries) {
    if (floor !== undefined && e.floor !== floor) continue;
    let s = 0;
    const labelN = norm(e.label.replace(/^지하\d층\s*|^\d층\s*/, ''));
    if (e.kind === 'stair') {
      if (!/계단/.test(textN)) continue;
      const side = Object.entries(SIDE).find(([k]) => labelN.includes(k));
      if (side && side[1].some((w) => textN.includes(w))) s += 3;
      else if (side) continue;
      if (/특별피난/.test(labelN) && /특별피난|특피/.test(textN)) s += 1;
      const num = labelN.match(/(\d+)$/)?.[1];
      if (num && new RegExp(`계단${num}|${num}번계단`).test(textN)) s += 1;
    } else {
      // 출입구: 'GATE 4' '북문' 등 라벨 핵심 낱말
      const key = norm(e.label.replace(/^지하\d층\s*|^\d층\s*/, '').split(/[—(]/)[0]);
      const gate = key.match(/GATE\d+/i)?.[0];
      if (gate && textN.toUpperCase().includes(gate.toUpperCase())) s += 3;
      else if (key && textN.includes(key)) s += 3;
      else continue;
    }
    if (!best || s > best.s) best = { e, s };
  }
  return best?.e;
}

function matchRoom(textN: string, floor: number | undefined, scene: SceneSpec): { room: SceneRoom; floor: number } | undefined {
  let best: { room: SceneRoom; floor: number; len: number } | undefined;
  for (const f of scene.floors) {
    if (floor !== undefined && f.level !== floor) continue;
    for (const r of f.rooms) {
      for (const k of roomKeys(r)) {
        if (textN.includes(k) && (!best || k.length > best.len)) best = { room: r, floor: f.level, len: k.length };
      }
    }
  }
  return best && { room: best.room, floor: best.floor };
}

export function parseEntryText(text: string, ctx: { scene: SceneSpec; units: string[]; entryPoints: CrewEntryPoint[]; commandCall?: string }): ParsedEntry | null {
  const t = text.trim();
  if (!t) return null;
  const textN = norm(t);
  // 호출명: '여기는 X' 가 있으면 말한 쪽(보고), 맨 앞 'X,' 은 받는 쪽(지시)
  const units = [...ctx.units].sort((a, b) => b.length - a.length);
  const speaker = t.match(/여기는\s*([가-힣A-Za-z0-9]+)/)?.[1];
  let unit: string | undefined;
  let voice: ParsedEntry['voice'] = 'note';
  if (speaker && ctx.commandCall && norm(speaker) === norm(ctx.commandCall)) {
    // 지휘차가 말함 → 받는 쪽이 대원군 (지시)
    unit = units.find((u) => textN.startsWith(norm(u)) || textN.includes(norm(u)));
    voice = 'order';
  } else if (speaker) {
    unit = units.find((u) => norm(speaker).startsWith(norm(u)));
    voice = 'report';
  }
  unit ??= units.find((u) => textN.includes(norm(u)) && norm(u) !== norm(ctx.commandCall ?? '@@'));
  if (!unit) return null;

  let kind: EntryKind | undefined;
  if (/탈출|퇴출|철수|빠져나|나왔|밖으로|외부로|복귀완료|진입대원전원나옴/.test(textN)) kind = 'exit';
  else if (/진입|투입|들어감|들어갑|내부로/.test(textN)) {
    // '진입 대기·준비·예정'은 아직 밖에 있음 → 진입 기록 아님
    if (/진입(대기|준비|예정|전)|대기중|준비중|투입대기/.test(textN)) return null;
    kind = 'enter';
  }
  else if (/도착|위치|검색|수색|진압중|방수중|있음|있습니다|이동|확인중/.test(textN)) kind = 'report';

  let floor: number | undefined;
  const fb = t.match(/지하\s*(\d+)\s*층/) ?? t.match(/\bB\s*(\d+)\b/i);
  if (fb) floor = -Number(fb[1]);
  else {
    const fu = t.match(/(?:지상\s*)?(\d+)\s*층/);
    if (fu) floor = Number(fu[1]);
  }
  const count = Number(t.match(/(\d+)\s*명/)?.[1]) || undefined;
  const entry = matchEntry(textN, floor, ctx.entryPoints);
  const room = matchRoom(textN, floor ?? entry?.floor, ctx.scene);
  if (!kind && room) kind = 'report';
  if (!kind) return null;

  const out: ParsedEntry = { unit, kind, voice, count, floor: floor ?? entry?.floor ?? room?.floor, confidence: 'low', missing: [] };
  if (entry) Object.assign(out, { entryId: entry.id, entryLabel: entry.label, entryX: entry.x, entryZ: entry.z, x: entry.x, z: entry.z });
  if (room) Object.assign(out, { roomId: room.room.id, roomLabel: shortRoom(room.room.name), x: room.room.bounds.x, z: room.room.bounds.z });
  if (kind !== 'exit') {
    if (out.floor === undefined) out.missing.push('층');
    if (kind === 'enter' && !entry) out.missing.push('진입 지점');
    if (kind === 'report' && !room) out.missing.push('위치(방)');
  }
  out.confidence = out.missing.length === 0 ? 'high' : 'low';
  return out;
}

/** 네이버웍스에 올릴 한 줄 */
export function entryLogText(it: EntryLogItem, recordedBy?: string): string {
  const time = new Date(it.at).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Asia/Seoul' });
  const where =
    it.kind === 'exit'
      ? '탈출 완료'
      : it.kind === 'enter'
        ? `${it.entryLabel ?? (it.floor !== undefined ? floorText(it.floor) : '')} 진입${it.roomLabel ? ` → ${it.roomLabel}` : ''}`
        : `${it.floor !== undefined ? `${floorText(it.floor)} ` : ''}${it.roomLabel ?? it.entryLabel ?? ''} 위치`;
  return `[진입기록 ${time}] ${it.unit}${it.count ? `(${it.count}명)` : ''} ${where}${recordedBy ?? it.recordedBy ? ` — 기록 ${recordedBy ?? it.recordedBy}` : ''}`;
}
const floorText = (f: number) => (f < 0 ? `지하${-f}층` : `${f}층`);

/** 같은 내용이 짧은 시간에 두 번 들어오면(네이버웍스+무전 등) 하나로 */
export function isDuplicate(log: EntryLogItem[], p: ParsedEntry, atMs: number, windowMs = 90_000): EntryLogItem | undefined {
  return log.find(
    (x) =>
      x.unit === p.unit &&
      x.kind === p.kind &&
      Math.abs(Date.parse(x.at) - atMs) <= windowMs &&
      (x.entryId ?? '') === (p.entryId ?? '') &&
      (x.roomId ?? '') === (p.roomId ?? '')
  );
}

export interface UnitBoardRow {
  unit: string;
  state: 'inside' | 'exited';
  enteredAt?: string;
  exitedAt?: string;
  count?: number;
  floor?: number;
  entryLabel?: string;
  lastLabel?: string;
  lastAt?: string;
  minutesInside?: number;
}

/** 대원군별 진입 현황판 */
export function unitBoard(log: EntryLogItem[], now = Date.now()): UnitBoardRow[] {
  const rows = new Map<string, UnitBoardRow>();
  for (const it of [...log].sort((a, b) => Date.parse(a.at) - Date.parse(b.at))) {
    const r = rows.get(it.unit) ?? { unit: it.unit, state: 'inside' as const };
    if (it.kind === 'enter') {
      if (r.state === 'exited' || !r.enteredAt) {
        r.enteredAt = it.at;
        r.exitedAt = undefined;
      }
      r.state = 'inside';
      r.entryLabel = it.entryLabel ?? r.entryLabel;
    } else if (it.kind === 'exit') {
      r.state = 'exited';
      r.exitedAt = it.at;
    } else if (r.state === 'exited' || !r.enteredAt) {
      // 진입 기록 없이 위치 보고가 오면 그때부터 안에 있다고 본다
      r.state = 'inside';
      r.enteredAt ??= it.at;
    }
    if (it.count) r.count = it.count;
    if (it.floor !== undefined) r.floor = it.floor;
    if (it.kind !== 'exit') {
      r.lastLabel = it.roomLabel ?? it.entryLabel ?? r.lastLabel;
      r.lastAt = it.at;
    }
    rows.set(it.unit, r);
  }
  return [...rows.values()]
    .map((r) => ({ ...r, minutesInside: r.state === 'inside' && r.enteredAt ? Math.max(0, Math.floor((now - Date.parse(r.enteredAt)) / 60_000)) : undefined }))
    .sort((a, b) => (a.state === b.state ? a.unit.localeCompare(b.unit) : a.state === 'inside' ? -1 : 1));
}

/**
 * 진입 기록을 휴대전화 명단에 반영 — 같은 대원군(차량 호출명)의 대원 모두.
 * 진입: 투입 층·진입 지점·마지막 위치(진입 지점) / 위치 보고: 마지막 위치(방) / 탈출: 탈출 처리
 */
export function applyToRoster(members: CrewPhone[], it: EntryLogItem): number {
  let n = 0;
  for (const m of members) {
    if (m.unit !== it.unit) continue;
    n++;
    if (it.kind === 'exit') {
      if (m.status !== 'missing') m.status = 'exited';
      continue;
    }
    if (m.status === 'exited') m.status = 'ok';
    if (it.floor !== undefined) m.assignedFloor = it.floor;
    if (it.kind === 'enter' && it.entryLabel) Object.assign(m, { entryLabel: it.entryLabel, entryX: it.entryX, entryZ: it.entryZ });
    if (it.x !== undefined && it.z !== undefined && it.floor !== undefined) {
      m.lastReport = { x: it.x, z: it.z, floor: it.floor, label: it.roomLabel ? `${it.roomLabel} (${ENTRY_SOURCE_LABEL[it.source]})` : `${it.entryLabel ?? ''} 진입`, at: it.at };
    }
  }
  return n;
}
