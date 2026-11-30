import test from 'node:test';
import assert from 'node:assert/strict';
import { G, StepDetector, circularMean, headingFromOrientation, isImpact, isMotion } from './crew-sensors.ts';

const near = (a: number | null, b: number, tol = 1) => assert.ok(a !== null && Math.abs(((a - b + 540) % 360) - 180) <= tol, `${a} ≠ ${b}`);

test('방향: 손에 든 휴대폰 윗변 방위 (alpha는 반시계)', () => {
  near(headingFromOrientation(0, 0, 0, 'hand'), 0);
  near(headingFromOrientation(90, 0, 0, 'hand'), 270);
  near(headingFromOrientation(270, 10, -5, 'hand'), 90, 3);
});

test('방향: 가슴 주머니에 세워 넣은 휴대폰 (화면 바깥 / 몸 쪽)', () => {
  // 세운 휴대폰(beta 90): 화면이 남쪽을 봄 → 화면 바깥이면 대원은 남쪽을 향함
  near(headingFromOrientation(0, 90, 0, 'chest_out'), 180);
  near(headingFromOrientation(0, 90, 0, 'chest_in'), 0);
  near(headingFromOrientation(90, 90, 0, 'chest_out'), 90);
});

test('각도 평균은 북쪽을 넘나들어도 맞다', () => {
  near(circularMean([350, 10]), 0);
  assert.equal(circularMean([]), null);
});

test('걸음: 2 Hz 걷기 10초 → 약 20걸음, 보폭 0.35~0.9 m, 가만히 있으면 0걸음', () => {
  const d = new StepDetector();
  let steps = 0;
  let len = 0;
  for (let t = 0; t < 10_000; t += 20) {
    const s = d.push(G + 3 * Math.sin((2 * Math.PI * 2 * t) / 1000), t);
    if (s) {
      steps++;
      len = s.lengthM;
    }
  }
  assert.ok(steps >= 18 && steps <= 21, String(steps));
  assert.ok(len >= 0.35 && len <= 0.9);
  const still = new StepDetector();
  let n = 0;
  for (let t = 0; t < 10_000; t += 20) if (still.push(G + 0.1 * Math.sin(t), t)) n++;
  assert.equal(n, 0);
});

test('움직임·충격 판단', () => {
  assert.equal(isMotion(G), false);
  assert.equal(isMotion(G + 1), true);
  assert.equal(isMotion(G, 40), true);
  assert.equal(isImpact(2 * G), false);
  assert.equal(isImpact(3 * G), true);
});
