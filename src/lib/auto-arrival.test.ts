import test from 'node:test';
import assert from 'node:assert/strict';
import { initialDetector, stepDetector, type ArrivalTarget, type PositionFix } from './auto-arrival.ts';

const T: ArrivalTarget = { lat: 37.4706, lng: 127.0572, radiusM: 50, label: '마을 입구 진입로' };
const M_PER_DEG_LAT = 111320;
/** 목표에서 북쪽으로 d m 떨어진 위치 */
const north = (d: number) => ({ lat: T.lat + d / M_PER_DEG_LAT, lng: T.lng });

/** 거리 목록을 1초 간격 위치로 흘려보내고 도착 순간(초)을 돌려준다 */
function drive(distances: number[], extra: Partial<PositionFix> = {}): { arrivedAt: number | null; phases: string[] } {
  let st = initialDetector();
  const phases: string[] = [];
  for (let i = 0; i < distances.length; i++) {
    const r = stepDetector(st, { ...north(distances[i]), accuracyM: 8, t: i * 1000, ...extra }, T);
    st = r.state;
    phases.push(r.phase);
    if (r.arrivedNow) return { arrivedAt: i, phases };
  }
  return { arrivedAt: null, phases };
}

test('다가와서 배치 자리 10m 앞에 멈추면 3초 뒤 자동 도착', () => {
  const path = [600, 450, 300, 160, 70, 30, 15, 10, ...Array(10).fill(10)];
  const r = drive(path);
  assert.ok(r.arrivedAt != null);
  // 10m에 멈춘 것은 인덱스 7부터 — 그 뒤 몇 초 안에 도착 (속도가 0으로 떨어지는 시간 포함)
  assert.ok(r.arrivedAt! >= 9 && r.arrivedAt! <= 13, `도착 ${r.arrivedAt}`);
});

test('반경 40m 지점에 8초 이상 정차해도 자동 도착 (진입로 입구에 세운 경우)', () => {
  const path = [300, 150, 60, 40, ...Array(14).fill(40)];
  const r = drive(path);
  assert.ok(r.arrivedAt != null);
  assert.ok(r.arrivedAt! >= 11, `너무 빨리 도착 처리 ${r.arrivedAt}`);
});

test('현장 옆을 빠르게 지나가면 도착이 아니다', () => {
  // 초속 13m로 북→남 통과
  const path: number[] = [];
  for (let d = 200; d >= -200; d -= 13) path.push(Math.abs(d));
  const r = drive(path);
  assert.equal(r.arrivedAt, null);
});

test('반경 밖(120m) 신호 대기는 오래 서 있어도 도착이 아니다', () => {
  const r = drive([500, 300, 120, ...Array(40).fill(120)]);
  assert.equal(r.arrivedAt, null);
  assert.ok(r.phases.every((p) => p !== 'dwelling'));
});

test('반경 안이라도 5초만 멈췄다 다시 움직이면 도착이 아니다', () => {
  const r = drive([200, 100, 45, 45, 45, 45, 45, 45, 70, 110, 160]);
  assert.equal(r.arrivedAt, null);
});

test('위치 정확도가 ±60m보다 나쁘면 판단을 미룬다', () => {
  const r = drive(Array(20).fill(5), { accuracyM: 120 });
  assert.equal(r.arrivedAt, null);
  assert.ok(r.phases.every((p) => p === 'weak_signal'));
});

test('단말기가 알려 준 속도가 높으면 가까워도 정차로 보지 않는다', () => {
  const r = drive(Array(10).fill(15), { speedMps: 8 });
  assert.equal(r.arrivedAt, null);
});

test('한 번 도착하면 다시 도착 신호를 내지 않는다', () => {
  let st = initialDetector();
  let count = 0;
  for (let i = 0; i < 30; i++) {
    const r = stepDetector(st, { ...north(5), accuracyM: 5, t: i * 1000 }, T);
    st = r.state;
    if (r.arrivedNow) count++;
  }
  assert.equal(count, 1);
});
