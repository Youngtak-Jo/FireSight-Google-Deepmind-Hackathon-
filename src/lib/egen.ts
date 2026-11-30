/**
 * 국립중앙의료원_전국 응급의료기관 정보 조회 서비스 (공공데이터포털 15000563, 응답 XML)
 *  End Point: https://apis.data.go.kr/B552657/ErmctInfoInqireService
 *  - getEgytLcinfoInqire: 경도·위도 기준 응급의료기관 위치 (WGS84_LON, WGS84_LAT)
 *  - getEmrrmRltmUsefulSckbdInfoInqire: 시도·시군구별 응급실 실시간 가용병상 (STAGE1, STAGE2)
 * 인증키(EGEN_API_KEY)는 공공데이터포털 활용신청으로 받는다 (사용자 계정).
 */

export const EGEN_BASE = 'https://apis.data.go.kr/B552657/ErmctInfoInqireService';

/** <item>…</item> 들을 {태그: 값} 으로 — 단순한 공공데이터 XML 전용 */
export function parseXmlItems(xml: string): Array<Record<string, string>> {
  const items: Array<Record<string, string>> = [];
  const decode = (s: string) =>
    s
      .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'")
      .replace(/&amp;/g, '&')
      .trim();
  for (const m of xml.matchAll(/<item>([\s\S]*?)<\/item>/g)) {
    const rec: Record<string, string> = {};
    for (const f of m[1].matchAll(/<([A-Za-z0-9_]+)>([\s\S]*?)<\/\1>/g)) rec[f[1]] = decode(f[2]);
    items.push(rec);
  }
  return items;
}

/** 오류 응답 (resultCode ≠ 00, 또는 OpenAPI_ServiceResponse) */
export function egenError(xml: string): string | null {
  const code = xml.match(/<resultCode>([^<]*)<\/resultCode>/)?.[1];
  if (code && code !== '00' && code !== '0') return `${code} ${xml.match(/<resultMsg>([^<]*)<\/resultMsg>/)?.[1] ?? ''}`.trim();
  const auth = xml.match(/<returnAuthMsg>([^<]*)<\/returnAuthMsg>/)?.[1];
  if (auth) return auth;
  return null;
}

export interface ErBeds {
  hpid: string;
  name: string;
  /** 응급실 가용 병상 (음수면 대기 환자가 많다는 뜻으로 보고됨) */
  erBeds: number | null;
  surgeryRooms: number | null;
  icuGeneral: number | null;
  ct: boolean | null;
  mri: boolean | null;
  angio: boolean | null;
  ventilator: boolean | null;
  erPhone?: string;
  updatedAt?: string;
}

const n = (v?: string) => (v == null || v === '' ? null : Number.isFinite(Number(v)) ? Number(v) : null);
const yn = (v?: string) => (v === 'Y' ? true : v === 'N' ? false : null);

/** hvidate: 'YYYYMMDDHHMMSS' → 'MM-DD HH:MM' */
export function formatHvidate(v?: string): string | undefined {
  if (!v || v.length < 12) return v;
  return `${v.slice(4, 6)}-${v.slice(6, 8)} ${v.slice(8, 10)}:${v.slice(10, 12)}`;
}

export function toErBeds(r: Record<string, string>): ErBeds {
  return {
    hpid: r.hpid,
    name: r.dutyName,
    erBeds: n(r.hvec),
    surgeryRooms: n(r.hvoc),
    icuGeneral: n(r.hvicc),
    ct: yn(r.hvctayn),
    mri: yn(r.hvmriayn),
    angio: yn(r.hvangioayn),
    ventilator: yn(r.hvventiayn),
    erPhone: r.dutyTel3 || undefined,
    updatedAt: formatHvidate(r.hvidate),
  };
}

export interface ErFacility {
  hpid: string;
  name: string;
  address: string;
  division?: string;
  lat: number;
  lng: number;
  distanceKm: number | null;
  phone?: string;
}

export function toErFacility(r: Record<string, string>): ErFacility {
  return {
    hpid: r.hpid,
    name: r.dutyName,
    address: r.dutyAddr ?? '',
    division: r.dutyDivName || undefined,
    lat: Number(r.latitude),
    lng: Number(r.longitude),
    distanceKm: n(r.distance),
    phone: r.dutyTel1 || undefined,
  };
}

/** '서울특별시 강남구 …' → ['서울특별시', '강남구'] */
export function stagesOf(address: string): [string, string] | null {
  const m = address.trim().match(/^(\S+(?:특별시|광역시|특별자치시|특별자치도|도))\s+(\S+(?:구|시|군))/);
  return m ? [m[1], m[2]] : null;
}

async function getXml(url: string): Promise<string> {
  const r = await fetch(url, { signal: AbortSignal.timeout(10000) });
  const text = await r.text();
  if (!r.ok) throw new Error(`응급의료 정보 HTTP ${r.status}`);
  const err = egenError(text);
  if (err) throw new Error(`응급의료 정보 오류: ${err}`);
  return text;
}

const keyParam = (key: string) => `serviceKey=${key.includes('%') ? key : encodeURIComponent(key)}`;

export interface ErWithBeds extends ErFacility {
  beds: ErBeds | null;
}

/** 사고 지점 근처 응급의료기관 + 실시간 가용병상 */
export async function fetchNearbyErWithBeds(key: string, at: { lat: number; lng: number }, limit = 10): Promise<ErWithBeds[]> {
  const loc = await getXml(`${EGEN_BASE}/getEgytLcinfoInqire?${keyParam(key)}&WGS84_LON=${at.lng}&WGS84_LAT=${at.lat}&pageNo=1&numOfRows=${limit}`);
  const facilities = parseXmlItems(loc).map(toErFacility).filter((f) => f.hpid && Number.isFinite(f.lat));
  const stages = new Map<string, [string, string]>();
  for (const f of facilities) {
    const s = stagesOf(f.address);
    if (s) stages.set(s.join('|'), s);
  }
  const beds = new Map<string, ErBeds>();
  await Promise.all(
    [...stages.values()].map(async ([s1, s2]) => {
      try {
        const xml = await getXml(
          `${EGEN_BASE}/getEmrrmRltmUsefulSckbdInfoInqire?${keyParam(key)}&STAGE1=${encodeURIComponent(s1)}&STAGE2=${encodeURIComponent(s2)}&pageNo=1&numOfRows=50`
        );
        for (const r of parseXmlItems(xml)) beds.set(r.hpid, toErBeds(r));
      } catch {
        /* 한 지역 실패는 건너뜀 */
      }
    })
  );
  return facilities.map((f) => ({ ...f, beds: beds.get(f.hpid) ?? null }));
}
