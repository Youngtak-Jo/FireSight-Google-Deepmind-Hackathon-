/**
 * 서버 전용: 서울시 소방용수시설 현황 CSV를 한 번 내려받아 .data/ 에 저장하고 메모리에 올린다.
 * - 직접 받은 파일을 쓰려면 .data/seoul-hydrants.csv 에 두면 된다 (내려받기 생략).
 * - 열린데이터광장에서 파일 순번이 바뀌면 SEOUL_HYDRANT_FILE_SEQ 로 바꾼다.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { decodeCsv, parseHydrantCsv, hydrantsNear, HYDRANT_SOURCE_LABEL } from './hydrants.ts';
import type { HydrantPoint, HydrantState } from './vehicle-placement.ts';

const DATASET_ID = 'OA-21306';
const DOWNLOAD_URL = 'https://datafile.seoul.go.kr/bigfile/iot/inf/nio_download.do?useCache=false';
const REFERER = `https://data.seoul.go.kr/dataList/${DATASET_ID}/S/1/datasetView.do`;

export interface HydrantDb {
  status: 'idle' | 'loading' | 'ok' | 'error';
  items: HydrantPoint[];
  basisDate?: string;
  header?: string[];
  message?: string;
  loadedFrom?: 'cache' | 'download';
}

export const hydrantDb: HydrantDb = { status: 'idle', items: [] };

function cachePath(dataDir: string) {
  return path.join(dataDir, 'seoul-hydrants.csv');
}

async function download(seq: string): Promise<Uint8Array> {
  const body = new URLSearchParams({ infId: DATASET_ID, seqNo: '', seq, infSeq: '1' });
  const r = await fetch(DOWNLOAD_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Referer: REFERER, 'User-Agent': 'Mozilla/5.0 FireSight' },
    body,
    signal: AbortSignal.timeout(60000),
  });
  if (!r.ok) throw new Error(`내려받기 실패 HTTP ${r.status}`);
  const buf = new Uint8Array(await r.arrayBuffer());
  if (buf.length < 1000) throw new Error(`내려받은 파일이 너무 작음 (${buf.length}B)`);
  return buf;
}

export async function loadHydrants(dataDir: string, env: NodeJS.ProcessEnv = process.env): Promise<HydrantDb> {
  if (hydrantDb.status === 'loading') return hydrantDb;
  hydrantDb.status = 'loading';
  try {
    const file = cachePath(dataDir);
    let buf: Uint8Array | null = null;
    try {
      buf = new Uint8Array(await fs.readFile(file));
      hydrantDb.loadedFrom = 'cache';
    } catch {
      buf = await download(env.SEOUL_HYDRANT_FILE_SEQ?.trim() || '6');
      await fs.mkdir(dataDir, { recursive: true });
      await fs.writeFile(file, buf);
      hydrantDb.loadedFrom = 'download';
    }
    const parsed = parseHydrantCsv(decodeCsv(buf));
    if (!parsed.items.length) {
      throw new Error(`위경도 열을 찾지 못함 (머리글: ${parsed.header.slice(0, 12).join(', ')})`);
    }
    Object.assign(hydrantDb, {
      status: 'ok',
      items: parsed.items,
      basisDate: parsed.basisDate,
      header: parsed.header,
      message: `${parsed.items.length.toLocaleString()}개 (${hydrantDb.loadedFrom === 'cache' ? '저장본' : '방금 내려받음'})`,
    });
  } catch (err: any) {
    Object.assign(hydrantDb, { status: 'error', items: [], message: String(err?.message || err) });
  }
  return hydrantDb;
}

/** 사건 위치 주변 소화전 상태 (사건 상태에 넣을 값) */
export function hydrantStateNear(center: { lat: number; lng: number }, radiusM = 400): HydrantState {
  if (hydrantDb.status !== 'ok') {
    return {
      status: hydrantDb.status === 'error' ? 'error' : 'not_loaded',
      source: HYDRANT_SOURCE_LABEL,
      items: [],
      message: hydrantDb.status === 'error' ? `소화전 자료 오류: ${hydrantDb.message}` : '소화전 자료 불러오는 중',
    };
  }
  return {
    status: 'ok',
    source: HYDRANT_SOURCE_LABEL,
    basisDate: hydrantDb.basisDate,
    items: hydrantsNear(hydrantDb.items, center, radiusM),
  };
}
