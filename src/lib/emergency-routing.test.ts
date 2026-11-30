import test from 'node:test';
import assert from 'node:assert/strict';
import proj4 from 'proj4';
import { zipSync } from 'fflate';
import { parseKakaoRoutes, planEmergencyRoute, analyzeRoute, roadClassOf } from './emergency-routing.ts';
import { BusLaneIndex, parseBusLaneZip, parseShpPolylines } from './bus-lanes.ts';

// 동→서로 곧게 뻗은 가상 도로 (경도 0.01 ≈ 880m)
const line = (lat: number, lng0: number, lng1: number, n = 6) =>
  Array.from({ length: n }, (_, i) => [lng0 + ((lng1 - lng0) * i) / (n - 1), lat]).flat();

function kakao(routes: Array<Array<{ name: string; d: number; s: number; v: number; st: number; vx: number[] }>>) {
  return {
    routes: routes.map((roads) => ({
      result_code: 0,
      summary: { distance: roads.reduce((a, r) => a + r.d, 0), duration: roads.reduce((a, r) => a + r.s, 0) },
      sections: [
        {
          roads: roads.map((r) => ({ name: r.name, distance: r.d, duration: r.s, traffic_speed: r.v, traffic_state: r.st, vertexes: r.vx })),
          guides: [{ name: '출발지', guidance: '출발지', type: 100, road_index: 0, x: r0(roads), y: 37.5, distance: 0 }],
        },
      ],
    })),
  };
}
const r0 = (roads: any[]) => roads[0].vx[0];

test('도로 등급', () => {
  assert.equal(roadClassOf('강남대로'), '대로');
  assert.equal(roadClassOf('봉은사로'), '로');
  assert.equal(roadClassOf('테헤란로87길'), '길');
});

test('카카오 응답 해석: 구간·좌표·정체 등급', () => {
  const routes = parseKakaoRoutes(kakao([[{ name: '봉은사로', d: 880, s: 300, v: 10.5, st: 1, vx: line(37.5, 127.0, 127.01) }]]));
  assert.equal(routes.length, 1);
  assert.equal(routes[0].roads[0].state, 1);
  assert.equal(routes[0].roads[0].path.length, 6);
  assert.deepEqual(routes[0].roads[0].path[0], [127.0, 37.5]);
});

test('중앙버스전용차로가 있는 정체 도로는 긴급 기동이 크게 빠르고, 일반 내비와 다른 경로를 고른다', () => {
  // 경로 A: 일반 차량 기준 빠름(골목 원활 6분). 경로 B: 정체 대로 9분이지만 중앙버스전용차로
  const A = [{ name: '역삼로', d: 1800, s: 360, v: 18, st: 4, vx: line(37.49, 127.0, 127.02) }];
  const B = [{ name: '강남대로', d: 1500, s: 540, v: 10, st: 1, vx: line(37.5, 127.0, 127.02) }];
  const routes = parseKakaoRoutes(kakao([A, B]));
  const lanes = new BusLaneIndex([{ type: '중앙', points: [[127.0, 37.5], [127.02, 37.5]] }]);
  const plan = planEmergencyRoute(routes, { mission: 'dispatch', vehicleKind: 'pump', busLanes: lanes })!;
  assert.equal(plan.normalPick, 0, '일반 내비는 A');
  assert.equal(plan.best.index, 1, '긴급 기동은 B');
  assert.ok(plan.best.busLaneM.central > 1300);
  assert.ok(plan.best.maneuvers.some((m) => m.kind === 'central_bus_lane'));
  assert.match(plan.why, /중앙버스전용차로/);
  assert.ok(plan.best.emergencyS < plan.best.normalS);
});

test('정체된 골목길은 중앙선 넘기, 정체된 대로는 길 터주기 — 이송 중에는 중앙선 넘기 안 함', () => {
  const R = parseKakaoRoutes(
    kakao([
      [
        { name: '오금로51길', d: 400, s: 150, v: 9.6, st: 1, vx: line(37.5, 127.1, 127.105) },
        { name: '송파대로', d: 900, s: 300, v: 10.8, st: 2, vx: line(37.501, 127.105, 127.115) },
      ],
    ])
  )[0];
  const d = analyzeRoute(R, { mission: 'dispatch', vehicleKind: 'pump' });
  assert.equal(d.maneuvers.find((m) => m.road === '오금로51길')?.kind, 'cross_center');
  assert.equal(d.maneuvers.find((m) => m.road === '송파대로')?.kind, 'yield');
  assert.ok(d.maneuvers.some((m) => m.kind === 'signal'));
  const t = analyzeRoute(R, { mission: 'transport', vehicleKind: 'ambulance' });
  assert.ok(!t.maneuvers.some((m) => m.kind === 'cross_center'));
  assert.ok(t.emergencyS >= d.emergencyS, '이송은 더 부드럽게(느리게)');
});

test('가로변 버스전용차로는 평일 낮에만', () => {
  const R = parseKakaoRoutes(kakao([[{ name: '도봉로', d: 880, s: 300, v: 10.5, st: 1, vx: line(37.6, 127.0, 127.01) }]]))[0];
  const lanes = new BusLaneIndex([{ type: '가로변', points: [[127.0, 37.6], [127.01, 37.6]] }]);
  const weekday = analyzeRoute(R, { mission: 'dispatch', vehicleKind: 'pump', busLanes: lanes, now: new Date('2026-11-30T02:00:00Z') }); // 월 11시
  const sunday = analyzeRoute(R, { mission: 'dispatch', vehicleKind: 'pump', busLanes: lanes, now: new Date('2026-11-29T02:00:00Z') });
  assert.equal(weekday.maneuvers[0].kind, 'curb_bus_lane');
  assert.notEqual(sunday.maneuvers[0].kind, 'curb_bus_lane');
});

test('긴급 기동 시간은 일반 차량 시간보다 길게 나오지 않는다', () => {
  const R = parseKakaoRoutes(kakao([[{ name: '올림픽대로', d: 5000, s: 180, v: 100, st: 4, vx: line(37.52, 127.0, 127.05) }]]))[0];
  const a = analyzeRoute(R, { mission: 'transport', vehicleKind: 'ambulance' });
  assert.ok(a.emergencyS <= a.normalS);
});

// ---- 버스전용차로 shp 읽기 ----
function makeShp(lines: Array<Array<[number, number]>>): Uint8Array {
  const recs = lines.map((pts) => {
    const len = 4 + 32 + 4 + 4 + 4 + pts.length * 16;
    const b = new DataView(new ArrayBuffer(8 + len));
    b.setInt32(4, len / 2, false);
    b.setInt32(8, 3, true);
    b.setInt32(8 + 36, 1, true);
    b.setInt32(8 + 40, pts.length, true);
    b.setInt32(8 + 44, 0, true);
    pts.forEach(([x, y], i) => {
      b.setFloat64(8 + 48 + i * 16, x, true);
      b.setFloat64(8 + 48 + i * 16 + 8, y, true);
    });
    return new Uint8Array(b.buffer);
  });
  const total = 100 + recs.reduce((s, r) => s + r.length, 0);
  const out = new Uint8Array(total);
  const dv = new DataView(out.buffer);
  dv.setInt32(0, 9994, false);
  dv.setInt32(24, total / 2, false);
  dv.setInt32(28, 1000, true);
  dv.setInt32(32, 3, true);
  let off = 100;
  for (const r of recs) {
    out.set(r, off);
    off += r.length;
  }
  return out;
}
function makeDbf(values: string[]): Uint8Array {
  const enc = (s: string) => new TextEncoder().encode(s);
  const fieldLen = 20;
  const headerLen = 32 + 32 + 1;
  const recLen = 1 + fieldLen;
  const out = new Uint8Array(headerLen + recLen * values.length + 1);
  const dv = new DataView(out.buffer);
  out[0] = 3;
  dv.setUint32(4, values.length, true);
  dv.setUint16(8, headerLen, true);
  dv.setUint16(10, recLen, true);
  out.set(enc('LANE_TY'), 32);
  out[32 + 11] = 'C'.charCodeAt(0);
  out[32 + 16] = fieldLen;
  out[64] = 0x0d;
  values.forEach((v, i) => {
    const off = headerLen + i * recLen;
    out[off] = 0x20;
    const b = enc(v.padEnd(fieldLen));
    out.set(b.subarray(0, fieldLen), off + 1);
  });
  return out;
}

test('버스전용차로 zip: GRS80 중부원점(EPSG:5186) 좌표를 위경도로 바꾸고 종류를 읽는다', () => {
  const def5186 = '+proj=tmerc +lat_0=38 +lon_0=127 +k=1 +x_0=200000 +y_0=600000 +ellps=GRS80 +units=m +no_defs';
  const to = (lng: number, lat: number) => proj4('EPSG:4326', def5186, [lng, lat]) as [number, number];
  const shp = makeShp([[to(127.027, 37.497), to(127.027, 37.507)], [to(127.0, 37.55), to(127.01, 37.55)]]);
  assert.equal(parseShpPolylines(shp).length, 2);
  const prj =
    'PROJCS["Korea_2000_Korea_Central_Belt_2010",GEOGCS["GCS_Korea_2000",DATUM["D_Korea_2000",SPHEROID["GRS_1980",6378137.0,298.257222101]],PRIMEM["Greenwich",0.0],UNIT["Degree",0.0174532925199433]],PROJECTION["Transverse_Mercator"],PARAMETER["False_Easting",200000.0],PARAMETER["False_Northing",600000.0],PARAMETER["Central_Meridian",127.0],PARAMETER["Scale_Factor",1.0],PARAMETER["Latitude_Of_Origin",38.0],UNIT["Meter",1.0]]';
  const zip = zipSync({
    'A058_L.shp': shp,
    'A058_L.dbf': makeDbf(['중앙버스전용차로', '가로변']),
    'A058_L.prj': new TextEncoder().encode(prj),
    'A058_L.cpg': new TextEncoder().encode('UTF-8'),
  });
  const parsed = parseBusLaneZip(zip);
  assert.equal(parsed.lanes.length, 2);
  assert.equal(parsed.counts['중앙'], 1);
  assert.equal(parsed.counts['가로변'], 1);
  const [lng, lat] = parsed.lanes[0].points[0];
  assert.ok(Math.abs(lng - 127.027) < 1e-5 && Math.abs(lat - 37.497) < 1e-5, `${lng},${lat}`);
  const idx = new BusLaneIndex(parsed.lanes);
  assert.ok(idx.coverage([[127.027, 37.498], [127.027, 37.505]]).central > 0.9);
  assert.equal(idx.coverage([[127.05, 37.498], [127.05, 37.505]]).central, 0);
});

test('긴급 기동 차이가 20초 미만이면 일반 경로를 그대로 쓴다', () => {
  const A = [{ name: '역삼로', d: 1800, s: 360, v: 18, st: 4, vx: line(37.49, 127.0, 127.02) }];
  const B = [{ name: '강남대로', d: 1760, s: 540, v: 11.7, st: 1, vx: line(37.5, 127.0, 127.02) }];
  const lanes = new BusLaneIndex([{ type: '중앙', points: [[127.0, 37.5], [127.02, 37.5]] }]);
  const plan = planEmergencyRoute(parseKakaoRoutes(kakao([A, B])), { mission: 'dispatch', vehicleKind: 'pump', busLanes: lanes })!;
  assert.equal(plan.best.index, 0);
  assert.match(plan.why, /일반 경로와 같음/);
});

test('같은 도로라도 서행(앞지르기)과 정체(길 터주기)는 따로 안내', () => {
  const R = parseKakaoRoutes(
    kakao([
      [
        { name: '테헤란로', d: 400, s: 90, v: 16, st: 3, vx: line(37.5, 127.06, 127.064) },
        { name: '테헤란로', d: 300, s: 150, v: 7.2, st: 1, vx: line(37.5, 127.064, 127.067) },
      ],
    ])
  )[0];
  const a = analyzeRoute(R, { mission: 'dispatch', vehicleKind: 'pump' });
  const kinds = a.maneuvers.filter((m) => m.road === '테헤란로').map((m) => m.kind);
  assert.deepEqual(kinds, ['overtake', 'yield']);
});

test('서울 버스전용차로 코드: 017 중앙, 005 가로변', async () => {
  const { laneTypeOf } = await import('./bus-lanes.ts');
  assert.equal(laneTypeOf({ A058_KND_C: '017', A058_KND2_: '001' }), '중앙');
  assert.equal(laneTypeOf({ A058_KND_C: '005', A058_KND2_: '004' }), '가로변');
  const idx = new BusLaneIndex([{ type: '가로변', points: [[127.0, 37.6], [127.01, 37.6]] }]);
  // 가로변 차선은 경로 중심선에서 18m 떨어져 있어도 겹친 것으로 본다
  assert.ok(idx.coverage([[127.0, 37.60016], [127.01, 37.60016]]).curb > 0.9);
});
