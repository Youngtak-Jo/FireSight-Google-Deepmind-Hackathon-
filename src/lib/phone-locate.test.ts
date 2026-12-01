import test from 'node:test';
import assert from 'node:assert/strict';
import { createCoexIncidentState } from './coex-scenario.ts';
import { fuseFixes, maskPhone, methodsFor, normalizePhone, searchArea, simulateCarrierFixes, phoneLocateAlert, type CrewPhone } from './phone-locate.ts';

const NOW = Date.parse('2026-12-01T02:00:00Z');

function member(over: Partial<CrewPhone> = {}): CrewPhone {
  return {
    id: 'p1',
    unit: '삼성펌프',
    role: '관창수',
    maskedPhone: '010-****-0001',
    device: 'android_domestic',
    consent: true,
    assignedFloor: -1,
    entryLabel: '지하1층 서측 특별피난계단',
    entryX: -21,
    entryZ: 4,
    status: 'missing',
    fixes: [],
    ...over,
  };
}

test('번호: 휴대전화 형식만 받고 화면에는 가린 번호', () => {
  assert.equal(normalizePhone('010-1234-5678'), '01012345678');
  assert.equal(normalizePhone('02-123-4567'), null);
  assert.equal(maskPhone('01012345678'), '010-****-5678');
});

test('기기별 측위: 쓰러진 대원(긴급통화 못 함) — 아이폰·외산폰은 기지국만', () => {
  assert.deepEqual(methodsFor('android_domestic'), ['gps', 'wifi', 'cell']);
  assert.deepEqual(methodsFor('iphone'), ['cell']);
  assert.deepEqual(methodsFor('other_foreign'), ['cell']);
  assert.equal(methodsFor('android_domestic', true)[0], 'hybrid');
});

test('결합: 정확한 방식 쪽으로 끌리고, 가장 좋은 단일 값보다 30% 넘게 좋아지지 않음', () => {
  const f = fuseFixes([
    { method: 'wifi', x: 0, z: 0, accuracyM: 20, at: '' },
    { method: 'cell', x: 40, z: 0, accuracyM: 80, at: '' },
  ])!;
  assert.ok(f.x > 0 && f.x < 5, String(f.x));
  assert.ok(f.r68M >= 20 * 0.7 - 0.01 && f.r68M <= 20, String(f.r68M));
  assert.ok(Math.abs(f.r95M / f.r68M - 2.45 / 1.51) < 0.01);
});

test('지하 안드로이드: GPS 실패, 와이파이+기지국 → 투입 층 도면과 겹쳐 방별 확률, 1순위 한식당 근처', () => {
  const s = createCoexIncidentState();
  const o = s.building!.coordinates;
  const truth = { x: -14, z: -1, floor: -1 };
  const m = member({ fixes: simulateCarrierFixes(truth, 'android_domestic', { setting: 'underground', powerOn: true, hybridRegion: false }, o, NOW, 11) });
  assert.equal(m.fixes.find((f) => f.method === 'gps')?.ok, false);
  const a = searchArea(s.scene, m, o, '세곡펌프', '강남10', NOW);
  assert.ok(a.fused);
  assert.equal(a.floor, -1);
  assert.match(a.floorBasis, /투입 층/);
  const sum = a.rooms.reduce((t, r) => t + r.p, 0);
  assert.ok(Math.abs(sum - 1) < 1e-6);
  assert.ok(a.rooms.slice(0, 3).some((r) => r.roomId.startsWith('b1-')), JSON.stringify(a.rooms.slice(0, 3)));
  assert.ok(a.searchAreaM2 < a.circleAreaM2);
  assert.match(a.radio, /^세곡펌프, 여기는 강남10\. 대원 미확인 — 삼성펌프 관창수/);
  assert.ok(a.notes.some((n) => n.includes('GPS')));
  assert.ok(a.entryDistanceM && a.entryDistanceM > 0);
});

test('전원 차단 + 아이폰: 기지국만 → 수색 반경이 커짐', () => {
  const s = createCoexIncidentState();
  const o = s.building!.coordinates;
  const truth = { x: -14, z: -1, floor: -1 };
  const good = searchArea(s.scene, member({ fixes: simulateCarrierFixes(truth, 'android_domestic', { setting: 'underground', powerOn: true, hybridRegion: false }, o, NOW, 3) }), o, 'R', 'C', NOW);
  const bad = searchArea(s.scene, member({ device: 'iphone', fixes: simulateCarrierFixes(truth, 'iphone', { setting: 'underground', powerOn: false, hybridRegion: false }, o, NOW, 3) }), o, 'R', 'C', NOW);
  assert.ok(bad.fused!.r95M > good.fused!.r95M * 2, `${bad.fused!.r95M} vs ${good.fused!.r95M}`);
  assert.ok(bad.notes.some((n) => n.includes('아이폰')));
});

test('응답 없음(전원 꺼짐) → 진입 지점 기준 수색 안내, 정밀측위 층 정보는 투입 층보다 우선', () => {
  const s = createCoexIncidentState();
  const o = s.building!.coordinates;
  const none = searchArea(s.scene, member({ fixes: [{ method: 'cell', ok: false, reason: '단말 응답 없음', at: new Date(NOW).toISOString() }] }), o, 'R', 'C', NOW);
  assert.equal(none.fused, null);
  assert.match(none.radio, /응답 없음/);
  const fx = simulateCarrierFixes({ x: 0, z: 0, floor: 1 }, 'android_domestic', { setting: 'indoor', powerOn: true, hybridRegion: true }, o, NOW, 5);
  const h = fx.find((f) => f.method === 'hybrid')!;
  h.floor = 1;
  const a = searchArea(s.scene, member({ fixes: fx }), o, 'R', 'C', NOW);
  assert.equal(a.floor, 1);
  assert.match(a.floorBasis, /정밀측위/);
});

test('경보: 대원 위급 우선순위, 가린 번호만 (원래 번호 없음)', () => {
  const s = createCoexIncidentState();
  const o = s.building!.coordinates;
  const m = member({ fixes: simulateCarrierFixes({ x: -14, z: -1, floor: -1 }, 'android_domestic', { setting: 'underground', powerOn: true, hybridRegion: false }, o, NOW, 9) });
  const a = searchArea(s.scene, m, o, '세곡펌프', '강남10', NOW);
  const al = phoneLocateAlert(m, a, '세곡펌프', NOW);
  assert.equal(al.priority, 'mayday');
  assert.equal(al.feedId, 'phone:p1');
  assert.ok(!JSON.stringify(al).match(/010\d{8}/));
});

test('마지막 무전 보고 위치를 함께 쓰면 실제 방 확률이 올라감', () => {
  const s = createCoexIncidentState();
  const o = s.building!.coordinates;
  const fixes = simulateCarrierFixes({ x: -14, z: -1, floor: -1 }, 'android_domestic', { setting: 'underground', powerOn: true, hybridRegion: false }, o, NOW, 42);
  const base = searchArea(s.scene, member({ fixes }), o, 'R', 'C', NOW);
  const withRep = searchArea(s.scene, member({ fixes, lastReport: { x: -14, z: -1, floor: -1, label: '한식당 홀 진입', at: new Date(NOW - 60_000).toISOString() } }), o, 'R', 'C', NOW);
  const p = (a: typeof base) => a.rooms.find((r) => r.roomId === 'b1-dining')?.p ?? 0;
  assert.ok(p(withRep) > p(base), `${p(withRep)} vs ${p(base)}`);
});

test('수색 순서는 넓이당 확률 순 (작은 방에 몰린 확률을 먼저)', () => {
  const s = createCoexIncidentState();
  const o = s.building!.coordinates;
  const fixes = simulateCarrierFixes({ x: -12.5, z: -2.5, floor: -1 }, 'android_domestic', { setting: 'underground', powerOn: true, hybridRegion: false }, o, NOW, 77);
  const a = searchArea(s.scene, member({ fixes }), o, 'R', 'C', NOW);
  for (let i = 1; i < a.rooms.length; i++) assert.ok(a.rooms[i - 1].density >= a.rooms[i].density);
  assert.ok(a.rooms.every((r) => Math.abs(r.density - r.p / r.areaM2) < 1e-12));
});
