import test from 'node:test';
import assert from 'node:assert/strict';
import { buildRouteLine, locateOnRoute, pointAt, buildCues, dueAnnouncements, nextCue, startText } from './mdt-voice.ts';
import type { EmergencyPlan } from './emergency-routing.ts';

// 동쪽으로 1km 직선 (위도 37.5에서 경도 0.01 ≈ 883m)
const seg = (a: number, b: number) => ({ path: [[127 + a, 37.5], [127 + b, 37.5]] as Array<[number, number]>, state: 4, busLane: null, name: '테헤란로' });

const plan = {
  mission: 'dispatch',
  vehicleKind: 'pump',
  best: {
    index: 0,
    distanceM: 1766,
    normalS: 600,
    emergencyS: 300,
    congestedM: 0,
    busLaneM: { central: 0, curb: 0 },
    segments: [seg(0, 0.01), seg(0.01, 0.02)],
    maneuvers: [
      { kind: 'central_bus_lane', road: '영동대로', distanceM: 500, title: '중앙버스전용차로로 진입', detail: '', law: [], savedS: 60, state: 1, at: [127.01, 37.5] },
      { kind: 'signal', road: '경로 전체', distanceM: 0, title: '신호 교차로 약 3곳 — 감속·좌우 확인 후 통과', detail: '', law: [], savedS: 0, state: 0 },
    ],
  },
  alternatives: [],
  normalPick: 0,
  why: '',
  safety: [],
} as unknown as EmergencyPlan;

test('경로 길이·투영·좌표', () => {
  const line = buildRouteLine(plan.best.segments);
  assert.equal(line.pts.length, 3, '이어지는 점은 한 번만');
  assert.ok(Math.abs(line.totalM - 1766) < 15, `${line.totalM}`);
  const loc = locateOnRoute(line, [127.005, 37.5001]);
  assert.ok(Math.abs(loc.alongM - 441) < 10 && loc.offM < 15);
  const p = pointAt(line, 883);
  assert.ok(Math.abs(p[0] - 127.01) < 1e-4);
});

test('300m·80m 앞 안내, 도착 안내, 한 번씩만', () => {
  const line = buildRouteLine(plan.best.segments);
  const cues = buildCues(plan, line);
  assert.equal(cues.length, 1, '위치 없는 신호 안내는 출발 때만');
  const st = { spoken: new Set<string>() };
  assert.deepEqual(dueAnnouncements(cues, line, 400, st), []);
  const a = dueAnnouncements(cues, line, 600, st);
  assert.equal(a.length, 1);
  assert.match(a[0], /^280미터 앞, 영동대로 정체\. 중앙버스전용차로로 진입/);
  assert.deepEqual(dueAnnouncements(cues, line, 650, st), [], '같은 안내 반복 안 함');
  assert.match(dueAnnouncements(cues, line, 820, st)[0], /^곧 중앙버스전용차로로 진입/);
  const end = dueAnnouncements(cues, line, 1700, st, '펌프차는 큰길에 정차.');
  assert.deepEqual(end, ['목적지 부근입니다. 펌프차는 큰길에 정차.']);
  assert.equal(nextCue(cues, 1700), null);
});

test('출발 안내', () => {
  const t = startText(plan, '북문', '삼성펌프');
  assert.match(t, /삼성펌프, 북문까지 긴급 경로 안내를 시작합니다\. 예상 5분\./);
  assert.match(t, /신호 교차로 약 3곳/);
});
