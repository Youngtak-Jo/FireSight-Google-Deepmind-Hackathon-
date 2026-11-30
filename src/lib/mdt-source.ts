/**
 * 서버 전용: MDT 경로 안내에 필요한 외부 자료
 *  - 서울시 버스전용차로 위치(OA-22396) zip을 한 번 내려받아 .data/ 에 저장
 *  - 카카오모빌리티 길찾기(대안 경로 포함), 카카오 로컬 응급실 검색
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { BusLaneIndex, parseBusLaneZip, type BusLaneType } from './bus-lanes.ts';
import { kakaoCarType, type VehicleKind } from './emergency-routing.ts';

const DATASET_ID = 'OA-22396';
const DOWNLOAD_URL = 'https://datafile.seoul.go.kr/bigfile/iot/inf/nio_download.do?useCache=false';

export interface BusLaneDb {
  status: 'idle' | 'loading' | 'ok' | 'error';
  index: BusLaneIndex | null;
  counts?: Record<BusLaneType, number>;
  fields?: string[];
  sample?: Record<string, string>[];
  valueCounts?: Record<string, Record<string, number>>;
  prj?: string;
  message?: string;
}

export const busLaneDb: BusLaneDb = { status: 'idle', index: null };

export async function loadBusLanes(dataDir: string, env: NodeJS.ProcessEnv = process.env): Promise<BusLaneDb> {
  if (busLaneDb.status === 'loading') return busLaneDb;
  busLaneDb.status = 'loading';
  const file = path.join(dataDir, 'seoul-bus-lanes.zip');
  try {
    let buf: Uint8Array;
    let from = '저장본';
    try {
      buf = new Uint8Array(await fs.readFile(file));
    } catch {
      const r = await fetch(DOWNLOAD_URL, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          Referer: `https://data.seoul.go.kr/dataList/${DATASET_ID}/F/1/datasetView.do`,
          'User-Agent': 'Mozilla/5.0 FireSight',
        },
        body: new URLSearchParams({ infId: DATASET_ID, seqNo: '', seq: env.SEOUL_BUSLANE_FILE_SEQ?.trim() || '2', infSeq: '1' }),
        signal: AbortSignal.timeout(60000),
      });
      if (!r.ok) throw new Error(`내려받기 실패 HTTP ${r.status}`);
      buf = new Uint8Array(await r.arrayBuffer());
      if (buf[0] !== 0x50 || buf[1] !== 0x4b) throw new Error('받은 파일이 zip이 아님');
      await fs.mkdir(dataDir, { recursive: true });
      await fs.writeFile(file, buf);
      from = '방금 내려받음';
    }
    const parsed = parseBusLaneZip(buf);
    if (!parsed.lanes.length) throw new Error(`좌표를 읽지 못함 (속성: ${parsed.fields.join(', ')})`);
    Object.assign(busLaneDb, {
      status: 'ok',
      index: new BusLaneIndex(parsed.lanes),
      counts: parsed.counts,
      fields: parsed.fields,
      sample: parsed.sample,
      valueCounts: parsed.valueCounts,
      prj: parsed.prj?.slice(0, 160),
      message: `${parsed.lanes.length}개 선 (중앙 ${parsed.counts['중앙']} · 가로변 ${parsed.counts['가로변']} · 미상 ${parsed.counts['미상']}, ${from})`,
    });
  } catch (err: any) {
    Object.assign(busLaneDb, { status: 'error', index: null, message: String(err?.message || err) });
  }
  return busLaneDb;
}

/**
 * 카카오가 대안 경로를 한 개만 줄 때가 많아, 우선순위(빠른 길·추천·짧은 길)를 바꿔 세 번 받아 합친다.
 * 같은 경로(거리·시간이 같으면)는 하나로 친다.
 */
export async function fetchKakaoAlternatives(
  key: string,
  origin: { lat: number; lng: number },
  destination: { lat: number; lng: number },
  kind: VehicleKind
): Promise<{ routes: unknown[] }> {
  const one = async (priority: string) => {
    const url =
      `https://apis-navi.kakaomobility.com/v1/directions?origin=${origin.lng},${origin.lat}` +
      `&destination=${destination.lng},${destination.lat}&priority=${priority}&alternatives=true&road_details=true&summary=false` +
      `&car_type=${kakaoCarType(kind)}`;
    const r = await fetch(url, { headers: { Authorization: `KakaoAK ${key}` }, signal: AbortSignal.timeout(12000) });
    if (!r.ok) throw new Error(`카카오 길찾기 HTTP ${r.status}`);
    const j: any = await r.json();
    return (j?.routes ?? []) as any[];
  };
  const results = await Promise.allSettled(['TIME', 'RECOMMEND', 'DISTANCE'].map(one));
  const seen = new Set<string>();
  const routes: unknown[] = [];
  for (const res of results) {
    if (res.status !== 'fulfilled') continue;
    for (const r of res.value) {
      if (r?.result_code !== 0) continue;
      const sig = `${r?.summary?.distance}:${r?.summary?.duration}`;
      if (seen.has(sig)) continue;
      seen.add(sig);
      routes.push(r);
    }
  }
  if (!routes.length) {
    const firstErr = results.find((x) => x.status === 'rejected') as PromiseRejectedResult | undefined;
    throw new Error(firstErr ? String(firstErr.reason?.message || firstErr.reason) : '카카오에서 경로를 받지 못함');
  }
  return { routes };
}

export interface HospitalHit {
  name: string;
  address: string;
  phone?: string;
  lat: number;
  lng: number;
  distanceM: number;
}

/**
 * 사고 지점 주변 응급실(병원 분류) — 수용 가능 여부·병상은 별도 확인 필요.
 * 카카오 장소 이름에 '응급실'이 잘 안 들어가서 여러 검색어 결과를 합친다.
 */
export async function searchEmergencyRooms(key: string, at: { lat: number; lng: number }): Promise<HospitalHit[]> {
  const one = async (query: string) => {
    const url =
      `https://dapi.kakao.com/v2/local/search/keyword.json?query=${encodeURIComponent(query)}` +
      `&category_group_code=HP8&x=${at.lng}&y=${at.lat}&radius=10000&sort=distance&size=15`;
    const r = await fetch(url, { headers: { Authorization: `KakaoAK ${key}` }, signal: AbortSignal.timeout(8000) });
    if (!r.ok) throw new Error(`카카오 장소 검색 HTTP ${r.status}`);
    const j: any = await r.json();
    return (j?.documents ?? []) as any[];
  };
  const results = await Promise.allSettled(['응급의료센터', '응급실', '종합병원', '대학병원'].map(one));
  const byName = new Map<string, HospitalHit>();
  for (const res of results) {
    if (res.status !== 'fulfilled') continue;
    for (const d of res.value) {
      const h: HospitalHit = {
        name: String(d.place_name),
        address: String(d.road_address_name || d.address_name || ''),
        phone: d.phone || undefined,
        lat: Number(d.y),
        lng: Number(d.x),
        distanceM: Number(d.distance) || 0,
      };
      // 장례식장·주차장 등 병원 부속 장소는 뺀다
      // 동물병원·치과·한의원·의원급과 장례식장 등 부속 장소는 뺀다 (응급실 있는 병원급만)
      if (!Number.isFinite(h.lat) || /동물|애견|펫|치과|한의|장례|주차|약국|매점|카페|의원$/.test(h.name)) continue;
      if (!/병원|의료원|의료센터|응급/.test(h.name)) continue;
      if (!byName.has(h.name)) byName.set(h.name, h);
    }
  }
  if (!byName.size) {
    const err = results.find((x) => x.status === 'rejected') as PromiseRejectedResult | undefined;
    if (err) throw new Error(String(err.reason?.message || err.reason));
  }
  return [...byName.values()].sort((a, b) => a.distanceM - b.distanceM);
}
