import test from 'node:test';
import assert from 'node:assert/strict';
import { sampleTimes, mmss, summarizeClip, briefingAlertFields, type ClipReview } from './clip-review.ts';
import { normalizeAnalysis, type FrameAnalysis } from './scene-video.ts';

const fr = (t: number, over: Partial<FrameAnalysis>) => ({
  t,
  analysis: normalizeAnalysis({ summary: '', confidence: 0.8, visibility: 'reduced', ...over }, '2026-11-30T07:00:00Z', 'demo'),
});

const review = (frames: ClipReview['frames']): ClipReview => ({
  id: 'c1',
  unit: '삼성펌프',
  role: 'suppression_cam',
  member: '관창수',
  entryLabel: '지하1층 식당가',
  entryNo: 1,
  durationSec: 420,
  expectedFrames: frames.length,
  receivedFrames: frames.length,
  frames,
  status: 'done',
  createdAt: '2026-11-30T07:10:00Z',
});

test('장면 간격: 최소 5초, 최대 40장', () => {
  assert.deepEqual(sampleTimes(12), [1, 6, 11]);
  const long = sampleTimes(20 * 60);
  assert.equal(long.length, 40);
  assert.ok(long[1] - long[0] >= 29);
  assert.deepEqual(sampleTimes(0), []);
  assert.deepEqual(sampleTimes(NaN), []);
});

test('mm:ss', () => {
  assert.equal(mmss(0), '00:00');
  assert.equal(mmss(130), '02:10');
  assert.equal(mmss(3599.6), '60:00');
});

test('고프로 판독: 시간순 발견 사항·구조대상자 최대 수·시야 없음 시점', () => {
  const b = summarizeClip(
    review([
      fr(40, {}),
      fr(130, { flamesVisible: true, flameLocation: '주방 출입구 안쪽', signs: ['rollover'] }),
      fr(220, { victimsVisible: 2, victimNote: '식당 홀' }),
      fr(230, { victimsVisible: 3, victimNote: '식당 홀 안쪽 좌석' }),
      fr(300, { hazards: ['structural_damage'] }),
      fr(380, { visibility: 'zero' }),
    ])
  );
  assert.deepEqual(
    b.findings.map((f) => [mmss(f.t), f.kind]),
    [
      ['02:10', 'fire'],
      ['02:10', 'sign'],
      ['03:50', 'victim'],
      ['05:00', 'hazard'],
      ['06:20', 'visibility'],
    ]
  );
  assert.equal(b.victims.max, 3);
  assert.equal(b.priority, 'urgent');
  assert.ok(b.advice.some((a) => /구조대상자 3명 위치\(식당 홀 안쪽 좌석\)/.test(a.text)));
  assert.match(b.radio, /^다음 진입조, 여기 현장지휘대\. 삼성펌프 1차 진입 영상 확인 결과/);
  assert.match(b.radio, /복창 바람\.$/);
});

test('확신 낮은 장면은 빼고, 아무것도 없으면 특이 위험 없음', () => {
  const b = summarizeClip(review([fr(10, { signs: ['rollover'], confidence: 0.1 }), fr(20, {})]));
  assert.equal(b.findings.length, 0);
  assert.equal(b.priority, 'info');
  assert.match(b.radio, /특이 위험 없음/);
});

test('붕괴 징후가 영상에 있으면 진입 보류 권고, 브리핑은 긴급', () => {
  const b = summarizeClip(review([fr(60, { hazards: ['collapse'] })]));
  assert.match(b.advice[0].text, /진입 보류/);
  assert.equal(b.priority, 'urgent');
});

test('지휘 경보 형태: 수명자 교대 진입조, 근거 포함', () => {
  const r = review([fr(130, { signs: ['pulsing_smoke'] })]);
  const f = briefingAlertFields(r, summarizeClip(r));
  assert.equal(f.unit, '교대 진입조');
  assert.equal(f.kind, 'entry_briefing');
  assert.match(f.observed, /02:10/);
  assert.ok(f.basis.includes('SOP 210 4.5'));
});
