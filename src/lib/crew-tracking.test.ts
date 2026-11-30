import test from 'node:test';
import assert from 'node:assert/strict';
import { createCoexIncidentState } from './coex-scenario.ts';
import {
  applyTelemetry,
  assessCrewTracking,
  compass8,
  crewAlerts,
  entryPointsFor,
  errorBreakdown,
  evaluateCrew,
  geoToLocal,
  markExit,
  markMayday,
  newCrewTracking,
  registerCrew,
  ritPlan,
  roomAt,
  searchRadius,
  startEntry,
  stepVector,
  COMM_LOST_MS,
  PDR_ERROR_RATE,
} from './crew-tracking.ts';

const T0 = Date.parse('2026-11-30T05:00:00Z');

function setup() {
  const s = createCoexIncidentState();
  s.crewTracking = newCrewTracking(T0);
  const entry = entryPointsFor(s).find((e) => e.id === 'stair-west-1@-1')!;
  const m = registerCrew(s.crewTracking, { id: 'm1', unit: '삼성펌프', role: '관창수' }, T0);
  startEntry(m, entry, T0);
  return { s, m, entry };
}

/** 진북 기준 방향으로 n걸음 (0.6 m), 0.5초 간격 */
function walk(s: ReturnType<typeof setup>['s'], m: ReturnType<typeof setup>['m'], heading: number, n: number, t: number) {
  const steps = Array.from({ length: n }, (_, i) => ({ t: t + i * 500, headingDeg: heading, lengthM: 0.6 }));
  const end = t + n * 500;
  applyTelemetry(m, { at: end, steps, lastMotionAt: end, headingSource: 'fused' }, { scene: s.scene, origin: s.building!.coordinates, now: end });
  return end;
}

test('방위·좌표: 북쪽 = -z, 동쪽 = +x, 건물 회전 반영', () => {
  const n = stepVector(0, 1);
  assert.ok(Math.abs(n.dx) < 1e-9 && Math.abs(n.dz + 1) < 1e-9);
  const e = stepVector(90, 1);
  assert.ok(Math.abs(e.dx - 1) < 1e-9);
  // 건물이 90° 돌아가 있으면 진북 90°(동) 걸음은 건물 기준 북(-z)
  const r = stepVector(90, 1, 90);
  assert.ok(Math.abs(r.dz + 1) < 1e-9);
  assert.equal(compass8(0, -1), '북');
  assert.equal(compass8(-1, 0), '서');
  const p = geoToLocal(37.51194 + 0.0001, 127.05889, { lat: 37.51194, lng: 127.05889 });
  assert.ok(p.z < -10 && p.z > -12 && Math.abs(p.x) < 0.01, JSON.stringify(p));
});

test('진입 지점: 도면의 계단(층별)과 지상 출입구', () => {
  const s = createCoexIncidentState();
  const eps = entryPointsFor(s);
  assert.ok(eps.some((e) => e.id === 'stair-west-1@-1' && e.label.includes('지하1층') && e.errM === 2));
  assert.ok(eps.some((e) => e.kind === 'gate' && e.label.includes('북문')));
});

test('걸음 추정: 서측 계단에서 동쪽 7 m, 북쪽 5 m → 한식당 홀, 오차 = 기준점 2 m + 이동 거리 5%', () => {
  const { s, m } = setup();
  let t = walk(s, m, 90, 12, T0);
  t = walk(s, m, 0, 9, t);
  assert.equal(roomAt(s.scene, -1, m.x, m.z)?.id, 'b1-dining');
  const dist = 21 * 0.6;
  assert.ok(Math.abs(m.distanceM - dist) < 1e-6);
  assert.ok(Math.abs(m.errM - (2 + dist * PDR_ERROR_RATE)) < 0.11, String(m.errM));
  assert.ok(m.trail.length >= 10);
  assert.equal(evaluateCrew(m, t + 1000), 'active');
});

test('나침반만 쓰거나 방향이 흔들리면 오차율 8%, 기어가기는 위치는 그대로 오차만 증가', () => {
  const { s, m } = setup();
  applyTelemetry(m, { at: T0 + 1000, headingDisturbed: true, steps: [{ t: T0 + 1000, headingDeg: 90, lengthM: 1 }] }, { scene: s.scene, now: T0 + 1000 });
  assert.ok(Math.abs(m.err.pdrM - 0.08) < 1e-9);
  const x = m.x;
  applyTelemetry(m, { at: T0 + 11000, crawlSec: 10 }, { scene: s.scene, now: T0 + 11000 });
  assert.equal(m.x, x);
  assert.ok(Math.abs(m.err.crawlM - 4) < 1e-9);
  assert.ok(errorBreakdown(m, T0 + 11000).some((b) => b.label === '기어간 구간'));
});

test('GPS: 건물 안처럼 정확도가 나쁘면 버리고, 15 m 이내로 더 정확하면 받아들임', () => {
  const { s, m } = setup();
  walk(s, m, 90, 200, T0); // 오차가 커지도록 오래 걷기
  const before = { x: m.x, z: m.z };
  const o = s.building!.coordinates;
  applyTelemetry(m, { at: T0 + 200_000, gps: { lat: o.lat, lng: o.lng, accuracyM: 35, t: T0 } }, { scene: s.scene, origin: o, now: T0 + 200_000 });
  assert.deepEqual({ x: m.x, z: m.z }, before);
  applyTelemetry(m, { at: T0 + 201_000, gps: { lat: o.lat, lng: o.lng, accuracyM: 5, t: T0 } }, { scene: s.scene, origin: o, now: T0 + 201_000 });
  assert.equal(m.errM, 5);
  assert.equal(m.lastFix?.kind, 'gps');
});

test('계단 도착 버튼 → 도면 계단 위치로 보정, 오차 2 m로 복귀', () => {
  const { s, m } = setup();
  let t = walk(s, m, 90, 40, T0);
  t = walk(s, m, 270, 38, t);
  assert.ok(m.errM > 4);
  applyTelemetry(m, { at: t, atStair: true }, { scene: s.scene, now: t });
  assert.equal(m.errM, 2);
  assert.equal(m.x, -21);
  assert.equal(m.lastFix?.kind, 'landmark');
});

test('층 버튼: 도면에 있는 층으로만 이동 (지하1층 → 1층)', () => {
  const { s, m } = setup();
  applyTelemetry(m, { at: T0 + 1000, floorDelta: 1 }, { scene: s.scene, now: T0 + 1000 });
  assert.equal(m.floor, 1);
  assert.equal(m.floorBasis, 'manual');
});

test('PASS 방식: 30초 예비 경보, 45초 경보, 넘어짐 뒤 10초 정지 → 쓰러짐, MAYDAY 최우선', () => {
  const { s, m } = setup();
  const t = walk(s, m, 90, 4, T0);
  const hb = (at: number) => applyTelemetry(m, { at }, { scene: s.scene, now: at });
  hb(t + 29_000);
  assert.equal(evaluateCrew(m, t + 29_000), 'active');
  hb(t + 31_000);
  assert.equal(evaluateCrew(m, t + 31_000), 'still_warning');
  hb(t + 46_000);
  assert.equal(evaluateCrew(m, t + 46_000), 'still_alarm');
  // 넘어짐
  const t2 = walk(s, m, 0, 2, t + 50_000);
  applyTelemetry(m, { at: t2, fall: { t: t2, peakG: 3.4 } }, { scene: s.scene, now: t2 });
  hb(t2 + 5_000);
  assert.equal(evaluateCrew(m, t2 + 5_000), 'active');
  hb(t2 + 11_000);
  assert.equal(evaluateCrew(m, t2 + 11_000), 'fall');
  markMayday(m, t2 + 12_000);
  assert.equal(evaluateCrew(m, t2 + 12_000), 'mayday');
  markMayday(m, t2 + 13_000, false);
  markExit(m, t2 + 14_000);
  assert.equal(evaluateCrew(m, t2 + 60_000), 'exited');
});

test('통신 두절: 마지막 위치 + 끊기기 직전 움직이고 있었으면 0.3 m/s 이동 가능 범위', () => {
  const { s, m } = setup();
  const t = walk(s, m, 90, 10, T0);
  const now = t + COMM_LOST_MS + 10_000;
  m.status = evaluateCrew(m, now);
  assert.equal(m.status, 'comm_lost');
  const r = searchRadius(m, now);
  assert.ok(r.driftM > 8 && r.driftM < 10, JSON.stringify(r));
  assert.ok(r.radiusM > m.errM);
});

test('RIT 안내: 대원이 걸어 들어간 길을 진입로로, 무전 문구·탈출 방향·예상 도달 시간', () => {
  const { s, m } = setup();
  let t = walk(s, m, 90, 12, T0);
  t = walk(s, m, 0, 9, t);
  applyTelemetry(m, { at: t, fall: { t, peakG: 3.6 } }, { scene: s.scene, now: t });
  const now = t + 12_000;
  applyTelemetry(m, { at: now }, { scene: s.scene, now });
  const a = assessCrewTracking(s, now)!;
  assert.equal(a.emergencies, 1);
  const p = a.plans[0];
  assert.equal(p.status, 'fall');
  assert.ok(p.roomName.includes('홀'));
  assert.ok(p.routeLengthM >= 11 && p.routeLengthM <= 14, String(p.routeLengthM));
  assert.equal(p.ritUnit, '세곡펌프');
  assert.match(p.radio, /세곡펌프, 여기는 강남10/);
  assert.match(p.radio, /서측 특별피난계단/);
  assert.match(p.radio, /오차 반경 약 \d m/);
  assert.match(p.routeText[0], /^동쪽 \d+ m/);
  assert.match(p.selfRescueRadio, /들어온 길은 남쪽/);
  assert.ok(p.fireNearby?.includes('주방'));
  assert.ok(p.etaMin[0] < p.etaMin[1]);
  assert.deepEqual(a.rollCall.map((r) => r.id), ['m1']);
  assert.equal(ritPlan(s, m, now).areaM2, Math.round(Math.PI * p.radiusM ** 2));
});

test('지휘관 경보: 위급 1건만 만들고 같은 상태가 이어지면 갱신만, 우선순위 대원 위급', () => {
  const { s, m } = setup();
  const t = walk(s, m, 90, 6, T0);
  markMayday(m, t);
  assessCrewTracking(s, t);
  const first = crewAlerts(s, [], t);
  assert.equal(first.created.length, 1);
  assert.equal(first.created[0].kind, 'crew_mayday');
  assert.equal(first.created[0].priority, 'mayday');
  assert.equal(first.created[0].unit, '세곡펌프');
  const second = crewAlerts(s, first.alerts, t + 5000);
  assert.equal(second.created.length, 0);
  assert.equal(second.alerts.length, 1);
  assert.equal(second.alerts[0].lastSeenAt, new Date(t + 5000).toISOString());
});
