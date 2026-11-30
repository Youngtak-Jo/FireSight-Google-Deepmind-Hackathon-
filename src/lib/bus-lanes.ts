/**
 * 서울시 버스전용차로 위치 (서울 열린데이터광장 OA-22396, 교통안전시설물관리시스템 T-GIS, 공공누리 1유형: 출처표시)
 * 압축(zip) 안의 shp(선형)·dbf(속성)·prj(좌표계)를 읽어 위경도 선으로 바꾸고,
 * 경로 구간이 중앙·가로변 버스전용차로와 얼마나 겹치는지 계산한다.
 *
 * 긴급자동차는 본래의 긴급한 용도로 운행 중이면 전용차로를 통행할 수 있다 (도로교통법 시행령 제10조제1호).
 */
import proj4 from 'proj4';
import { unzipSync } from 'fflate';

export const BUS_LANE_SOURCE_LABEL = '서울시 버스전용차로 위치 (서울시 교통운영과 · 서울 열린데이터광장 OA-22396)';

export type BusLaneType = '중앙' | '가로변' | '미상';

export interface BusLane {
  type: BusLaneType;
  name?: string;
  hours?: string;
  /** [경도, 위도] */
  points: Array<[number, number]>;
}

// ---------------------------------------------------------------------------
// shp (PolyLine 3 / PolyLineZ 13 / PolyLineM 23)

export function parseShpPolylines(buf: Uint8Array): Array<Array<Array<[number, number]>>> {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  if (dv.getInt32(0, false) !== 9994) throw new Error('shp 파일 형식이 아님');
  const out: Array<Array<Array<[number, number]>>> = [];
  let off = 100;
  while (off + 8 <= buf.byteLength) {
    const lenWords = dv.getInt32(off + 4, false);
    const start = off + 8;
    const end = start + lenWords * 2;
    off = end;
    if (end > buf.byteLength) break;
    const type = dv.getInt32(start, true);
    if (type === 0) {
      out.push([]);
      continue;
    }
    if (type !== 3 && type !== 13 && type !== 23) {
      out.push([]);
      continue;
    }
    const numParts = dv.getInt32(start + 36, true);
    const numPoints = dv.getInt32(start + 40, true);
    const partsAt = start + 44;
    const ptsAt = partsAt + numParts * 4;
    const parts: number[] = [];
    for (let i = 0; i < numParts; i++) parts.push(dv.getInt32(partsAt + i * 4, true));
    const lines: Array<Array<[number, number]>> = [];
    for (let p = 0; p < numParts; p++) {
      const from = parts[p];
      const to = p + 1 < numParts ? parts[p + 1] : numPoints;
      const line: Array<[number, number]> = [];
      for (let i = from; i < to; i++) {
        line.push([dv.getFloat64(ptsAt + i * 16, true), dv.getFloat64(ptsAt + i * 16 + 8, true)]);
      }
      lines.push(line);
    }
    out.push(lines);
  }
  return out;
}

// ---------------------------------------------------------------------------
// dbf

function decodeText(bytes: Uint8Array, encoding: string): string {
  try {
    return new TextDecoder(encoding).decode(bytes);
  } catch {
    return new TextDecoder('utf-8').decode(bytes);
  }
}

export function parseDbf(buf: Uint8Array, encoding = 'euc-kr'): { fields: string[]; rows: Array<Record<string, string>> } {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const numRecords = dv.getUint32(4, true);
  const headerLen = dv.getUint16(8, true);
  const recordLen = dv.getUint16(10, true);
  const fields: Array<{ name: string; len: number }> = [];
  for (let off = 32; off + 32 <= headerLen && buf[off] !== 0x0d; off += 32) {
    const raw = buf.subarray(off, off + 11);
    const zero = raw.indexOf(0);
    const name = decodeText(zero >= 0 ? raw.subarray(0, zero) : raw, encoding).trim();
    fields.push({ name, len: buf[off + 16] });
  }
  const rows: Array<Record<string, string>> = [];
  for (let r = 0; r < numRecords; r++) {
    let off = headerLen + r * recordLen + 1;
    const row: Record<string, string> = {};
    for (const f of fields) {
      row[f.name] = decodeText(buf.subarray(off, off + f.len), encoding).replace(/\0/g, '').trim();
      off += f.len;
    }
    rows.push(row);
  }
  return { fields: fields.map((f) => f.name), rows };
}

// ---------------------------------------------------------------------------
// 좌표계

const KOREA_1985_TOWGS84 = '+towgs84=-115.80,474.99,674.11,1.16,-2.31,-1.63,6.43';

/** prj 내용으로 위경도 변환기를 만든다. 베셀(Korean 1985)은 WKT에 이동량이 없어 직접 넣는다. */
export function projectorFromPrj(prj: string | null): (x: number, y: number) => [number, number] {
  if (!prj || /GEOGCS/.test(prj) && !/PROJCS/.test(prj)) {
    return (x, y) => [x, y];
  }
  const cm = Number(prj.match(/central_meridian["\s,]*([\d.]+)/i)?.[1] ?? NaN);
  const fe = Number(prj.match(/false_easting["\s,]*([\d.]+)/i)?.[1] ?? NaN);
  const fn = Number(prj.match(/false_northing["\s,]*([\d.]+)/i)?.[1] ?? NaN);
  const k = Number(prj.match(/scale_factor["\s,]*([\d.]+)/i)?.[1] ?? 1);
  const lat0 = Number(prj.match(/latitude_of_origin["\s,]*([\d.]+)/i)?.[1] ?? 38);
  const bessel = /bessel|korean_1985|korea_1985|tokyo/i.test(prj);
  let def: string;
  if (Number.isFinite(cm) && Number.isFinite(fe) && Number.isFinite(fn)) {
    def = `+proj=tmerc +lat_0=${lat0} +lon_0=${cm} +k=${k} +x_0=${fe} +y_0=${fn} ${
      bessel ? `+ellps=bessel ${KOREA_1985_TOWGS84}` : '+ellps=GRS80 +towgs84=0,0,0,0,0,0,0'
    } +units=m +no_defs`;
  } else {
    def = prj;
  }
  const conv = proj4(def, 'EPSG:4326');
  return (x, y) => conv.forward([x, y]) as [number, number];
}

// ---------------------------------------------------------------------------
// 종류 판별: 속성 중 '중앙'·'가로변' 글자가 든 값으로

export function laneTypeOf(row: Record<string, string>): BusLaneType {
  const all = Object.values(row).join(' ');
  if (/중앙/.test(all)) return '중앙';
  if (/가로변|가변|우측/.test(all)) return '가로변';
  return '미상';
}

export interface ParsedBusLanes {
  lanes: BusLane[];
  fields: string[];
  sample: Record<string, string>[];
  prj?: string;
  counts: Record<BusLaneType, number>;
}

export function parseBusLaneZip(zip: Uint8Array): ParsedBusLanes {
  const files = unzipSync(zip);
  const find = (ext: string) => Object.keys(files).find((n) => n.toLowerCase().endsWith(ext));
  const shpName = find('.shp');
  if (!shpName) throw new Error('압축 안에 shp 파일이 없음');
  const base = shpName.slice(0, -4);
  const dbfName = Object.keys(files).find((n) => n.toLowerCase() === `${base.toLowerCase()}.dbf`) ?? find('.dbf');
  const prjName = Object.keys(files).find((n) => n.toLowerCase() === `${base.toLowerCase()}.prj`) ?? find('.prj');
  const cpgName = find('.cpg');
  const enc = cpgName ? new TextDecoder().decode(files[cpgName]).trim().toLowerCase() : 'euc-kr';
  const encoding = /utf/.test(enc) ? 'utf-8' : 'euc-kr';
  const prj = prjName ? new TextDecoder().decode(files[prjName]) : null;
  const toLL = projectorFromPrj(prj);
  const shapes = parseShpPolylines(files[shpName]);
  const dbf = dbfName ? parseDbf(files[dbfName], encoding) : { fields: [], rows: [] };
  const lanes: BusLane[] = [];
  const counts: Record<BusLaneType, number> = { 중앙: 0, 가로변: 0, 미상: 0 };
  shapes.forEach((parts, i) => {
    const row = dbf.rows[i] ?? {};
    const type = laneTypeOf(row);
    for (const part of parts) {
      if (part.length < 2) continue;
      const pts = part.map(([x, y]) => toLL(x, y));
      // 좌표가 서울 부근이 아니면 좌표계가 맞지 않은 것 — 버린다
      if (!pts.every(([lng, lat]) => lat > 37.3 && lat < 37.8 && lng > 126.6 && lng < 127.3)) continue;
      lanes.push({ type, name: row['ROAD_NM'] || row['도로명'] || undefined, points: pts });
      counts[type] += 1;
    }
  });
  return { lanes, fields: dbf.fields, sample: dbf.rows.slice(0, 3), prj: prj ?? undefined, counts };
}

// ---------------------------------------------------------------------------
// 경로와 겹치는 정도

const CELL = 0.002; // 약 200m 격자

export class BusLaneIndex {
  private grid = new Map<string, Array<{ a: [number, number]; b: [number, number]; type: BusLaneType }>>();
  lanes: BusLane[];
  constructor(lanes: BusLane[]) {
    this.lanes = lanes;
    for (const lane of lanes) {
      for (let i = 1; i < lane.points.length; i++) {
        const a = lane.points[i - 1];
        const b = lane.points[i];
        const minX = Math.floor(Math.min(a[0], b[0]) / CELL);
        const maxX = Math.floor(Math.max(a[0], b[0]) / CELL);
        const minY = Math.floor(Math.min(a[1], b[1]) / CELL);
        const maxY = Math.floor(Math.max(a[1], b[1]) / CELL);
        for (let gx = minX; gx <= maxX; gx++)
          for (let gy = minY; gy <= maxY; gy++) {
            const key = `${gx}:${gy}`;
            const arr = this.grid.get(key) ?? [];
            arr.push({ a, b, type: lane.type });
            this.grid.set(key, arr);
          }
      }
    }
  }

  /** 점에서 가장 가까운 전용차로까지 거리(m)와 종류 */
  nearest(lng: number, lat: number): { distM: number; type: BusLaneType } | null {
    const gx = Math.floor(lng / CELL);
    const gy = Math.floor(lat / CELL);
    let best: { distM: number; type: BusLaneType } | null = null;
    const mx = 111320 * Math.cos((lat * Math.PI) / 180);
    const my = 110540;
    for (let dx = -1; dx <= 1; dx++)
      for (let dy = -1; dy <= 1; dy++) {
        for (const s of this.grid.get(`${gx + dx}:${gy + dy}`) ?? []) {
          const ax = (s.a[0] - lng) * mx, ay = (s.a[1] - lat) * my;
          const bx = (s.b[0] - lng) * mx, by = (s.b[1] - lat) * my;
          const vx = bx - ax, vy = by - ay;
          const len2 = vx * vx + vy * vy || 1e-9;
          const t = Math.max(0, Math.min(1, -(ax * vx + ay * vy) / len2));
          const d = Math.hypot(ax + t * vx, ay + t * vy);
          if (!best || d < best.distM) best = { distM: d, type: s.type };
        }
      }
    return best;
  }

  /**
   * 선(위경도 점들)이 전용차로를 따라가는 비율. 약 20m마다 점을 찍어 15m 안에 전용차로가 있으면 겹친 것으로 본다.
   * 반환: 중앙·가로변 각각의 비율 (0~1)
   */
  coverage(line: Array<[number, number]>, toleranceM = 15): { central: number; curb: number } {
    let total = 0, central = 0, curb = 0;
    for (let i = 1; i < line.length; i++) {
      const [x0, y0] = line[i - 1];
      const [x1, y1] = line[i];
      const segM = Math.hypot((x1 - x0) * 111320 * Math.cos((y0 * Math.PI) / 180), (y1 - y0) * 110540);
      const steps = Math.max(1, Math.round(segM / 20));
      for (let s = 0; s < steps; s++) {
        const t = (s + 0.5) / steps;
        const hit = this.nearest(x0 + (x1 - x0) * t, y0 + (y1 - y0) * t);
        total += 1;
        if (hit && hit.distM <= toleranceM) {
          if (hit.type === '중앙') central += 1;
          else if (hit.type === '가로변') curb += 1;
        }
      }
    }
    return total ? { central: central / total, curb: curb / total } : { central: 0, curb: 0 };
  }
}
