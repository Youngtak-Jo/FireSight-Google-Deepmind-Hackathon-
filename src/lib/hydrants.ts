/**
 * 서울시 소방용수시설 현황 (서울 열린데이터광장 OA-21306, 서울소방재난본부, 공공누리 1유형: 출처표시)
 * 열 이름이 바뀌어도 읽을 수 있도록 머리글 글자로 열을 찾는다.
 */
import { haversine, type HydrantPoint } from './vehicle-placement.ts';

export const HYDRANT_SOURCE_LABEL = '서울시 소방용수시설 현황 (서울소방재난본부 · 서울 열린데이터광장 OA-21306)';

/** UTF-8(BOM 포함)과 EUC-KR(CP949) 중 맞는 쪽으로 읽는다 */
export function decodeCsv(buf: Uint8Array): string {
  if (buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) return new TextDecoder('utf-8').decode(buf.subarray(3));
  const utf = new TextDecoder('utf-8', { fatal: false }).decode(buf.subarray(0, 4096));
  if (!utf.includes('�')) return new TextDecoder('utf-8').decode(buf);
  return new TextDecoder('euc-kr').decode(buf);
}

/** 큰따옴표·쉼표가 섞인 CSV 한 줄 */
export function splitCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = '';
  let q = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (q) {
      if (c === '"' && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (c === '"') q = false;
      else cur += c;
    } else if (c === '"') q = true;
    else if (c === ',') {
      out.push(cur);
      cur = '';
    } else cur += c;
  }
  out.push(cur);
  return out.map((s) => s.trim());
}

function findCol(header: string[], ...patterns: RegExp[]): number {
  for (const p of patterns) {
    const i = header.findIndex((h) => p.test(h));
    if (i >= 0) return i;
  }
  return -1;
}

export function hydrantKind(raw: string): HydrantPoint['kind'] {
  const v = raw.replace(/\s/g, '');
  if (/지상/.test(v)) return '지상식';
  if (/지하/.test(v)) return '지하식';
  if (/급수탑/.test(v)) return '급수탑';
  if (/저수/.test(v)) return '저수조';
  if (/비상/.test(v)) return '비상소화장치';
  // 서울시 소방용수시설 현황(OA-21306) 시설유형코드 — 2025-12-31 자료로 확인:
  //  1 지하식(42,840개 ≈ 70%) · 2 지상식(16,987개 ≈ 30%) — 서울 지상식 약 30%·지하식 약 70% 통계와 일치
  //  3 급수탑(시설번호에 '급') · 4 저수조(시설번호에 '저') · 5 기타(43개, 유형 미확인)
  return ({ '1': '지하식', '2': '지상식', '3': '급수탑', '4': '저수조' } as Record<string, HydrantPoint['kind']>)[v] ?? '미상';
}

export function usableFlag(raw: string): boolean | null {
  const v = raw.replace(/\s/g, '').toUpperCase();
  if (!v) return null;
  if (/^(Y|1|TRUE|사용가능|가능|정상|사용)$/.test(v)) return true;
  if (/^(N|0|FALSE|사용불가|불가|고장|폐쇄)$/.test(v) || /불가|고장/.test(v)) return false;
  return null;
}

export interface ParsedHydrants {
  items: HydrantPoint[];
  header: string[];
  basisDate?: string;
  skipped: number;
}

export function parseHydrantCsv(text: string): ParsedHydrants {
  const lines = text.split(/\r?\n/).filter((l) => l.trim());
  const header = splitCsvLine(lines[0] ?? '');
  const iLat = findCol(header, /^위도$/, /위도/, /^lat/i, /^y$/i);
  const iLng = findCol(header, /^경도$/, /경도/, /^(lng|lon)/i, /^x$/i);
  const iKind = findCol(header, /시설유형명/, /시설유형/, /유형/, /구분/);
  const iUse = findCol(header, /사용가능/, /사용여부/, /상태/);
  const iDetail = findCol(header, /상세위치/, /위치명/);
  const iAddr = findCol(header, /도로명주소/, /주소/);
  const iCenter = findCol(header, /안전센터/, /관할소방서/);
  const iId = findCol(header, /관리번호/, /고유/, /번호/);
  const iDate = findCol(header, /기준일/);
  const items: HydrantPoint[] = [];
  let skipped = 0;
  let basisDate: string | undefined;
  for (let r = 1; r < lines.length; r++) {
    const c = splitCsvLine(lines[r]);
    const lat = Number(c[iLat]);
    const lng = Number(c[iLng]);
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < 33 || lat > 39 || lng < 124 || lng > 132) {
      skipped++;
      continue;
    }
    if (!basisDate && iDate >= 0 && c[iDate]) basisDate = c[iDate];
    items.push({
      id: (iId >= 0 && c[iId]) || `h-${r}`,
      lat,
      lng,
      kind: iKind >= 0 ? hydrantKind(c[iKind] ?? '') : '미상',
      usable: iUse >= 0 ? usableFlag(c[iUse] ?? '') : null,
      detail: (iDetail >= 0 && c[iDetail]) || (iAddr >= 0 && c[iAddr] ? c[iAddr].replace(/^서울특별시\s+/, '').replace(/\s+/g, ' ').trim() : undefined) || undefined,
      center: iCenter >= 0 ? c[iCenter] : undefined,
    });
  }
  return { items, header, basisDate, skipped };
}

export function hydrantsNear(
  items: HydrantPoint[],
  center: { lat: number; lng: number },
  radiusM: number,
  limit = 80
): HydrantPoint[] {
  return items
    .map((h) => ({ h, d: haversine(center, h) }))
    .filter((x) => x.d <= radiusM)
    .sort((a, b) => a.d - b.d)
    .slice(0, limit)
    .map((x) => x.h);
}
