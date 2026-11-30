/**
 * 통신 두절 대비 — 마지막으로 받은 출동 지령과 경로를 이 단말기(브라우저)에 저장한다.
 * 2023-11 서울 소방 차량동태관리(MDT) 망 장애처럼 통신이 끊겨도 마지막 지령·경로·소화전 배정은 보이게.
 * 브라우저 저장소는 막혀 있거나 비어 있을 수 있으므로 모든 읽기·쓰기는 실패해도 조용히 넘어간다.
 */

const PREFIX = 'firesight.mdt.';

export interface DispatchCard {
  callSign: string;
  kind: string;
  role: string;
  stagingLabel: string;
  building: string;
  address: string;
  responseLevel?: string;
  fire?: string;
  people?: string;
  hydrant?: string;
  /** 탑승 구성 — 예: 팀장·운전·진압2 (4명) */
  crew?: string;
  trafficControl?: string;
  warnings: string[];
  savedAt: string;
}

export interface Cached<T> {
  savedAt: string;
  data: T;
}

function safeGet(key: string): string | null {
  try {
    return globalThis.localStorage?.getItem(key) ?? null;
  } catch {
    return null;
  }
}

function safeSet(key: string, value: string): boolean {
  try {
    globalThis.localStorage?.setItem(key, value);
    return true;
  } catch {
    return false;
  }
}

export function saveRoute<T>(callSign: string, mission: string, data: T): boolean {
  return safeSet(`${PREFIX}route.${callSign}.${mission}`, JSON.stringify({ savedAt: new Date().toISOString(), data }));
}

export function loadRoute<T>(callSign: string, mission: string): Cached<T> | null {
  const raw = safeGet(`${PREFIX}route.${callSign}.${mission}`);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as Cached<T>;
  } catch {
    return null;
  }
}

export function saveDispatchCards(cards: DispatchCard[]): boolean {
  return safeSet(`${PREFIX}cards`, JSON.stringify(cards));
}

export function loadDispatchCards(): DispatchCard[] {
  try {
    const raw = safeGet(`${PREFIX}cards`);
    return raw ? (JSON.parse(raw) as DispatchCard[]) : [];
  } catch {
    return [];
  }
}

/** 통신 문제로 볼 실패인지 (서버가 응답한 '차량 없음' 같은 오류는 아님) */
export function isNetworkFailure(status: number | null): boolean {
  return status === null || status === 0 || status === 502 || status === 503 || status === 504;
}

export function ageText(savedAt: string, now = Date.now()): string {
  const s = Math.max(0, Math.round((now - new Date(savedAt).getTime()) / 1000));
  if (s < 60) return `${s}초 전`;
  if (s < 3600) return `${Math.floor(s / 60)}분 전`;
  return `${Math.floor(s / 3600)}시간 전`;
}
