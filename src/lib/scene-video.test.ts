import test from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeAnalysis,
  rulesFor,
  mergeAlerts,
  radioScript,
  sortAlerts,
  evacuationSteps,
  feedStatus,
  recentVideoSigns,
  analysisPrompt,
  type VideoFeed,
  type FrameAnalysis,
  type CommandAlert,
} from './scene-video.ts';
import { createCoexIncidentState } from './coex-scenario.ts';
import { assessTactics } from './fire-tactics.ts';

const T0 = Date.parse('2026-11-30T07:00:00Z');
const iso = (ms: number) => new Date(ms).toISOString();

const feed = (over: Partial<VideoFeed> = {}): VideoFeed => ({
  id: 'f1',
  unit: '삼성펌프',
  role: 'suppression_cam',
  locationLabel: '지하1층 식당가 북측 통로',
  floor: -1,
  registeredAt: iso(T0),
  frameCount: 1,
  lastFrameAt: iso(T0),
  ...over,
});

const frame = (over: Partial<FrameAnalysis> = {}): FrameAnalysis =>
  normalizeAnalysis({ summary: '시험', confidence: 0.8, visibility: 'reduced', ...over }, iso(T0), 'demo');

let n = 0;
const ids = () => `al-${++n}`;

test('AI 응답 검증: 모르는 징후·위험은 버리고 범위를 맞춘다', () => {
  const a = normalizeAnalysis(
    { summary: '연기', smokeDensity: 3, smokeColor: 'purple', signs: ['rollover', 'nope', 'rollover'], hazards: ['electric', 'ufo'], victimsVisible: 2.6, visibility: 'zero', confidence: 0.9 },
    iso(T0)
  );
  assert.equal(a.smokeDensity, 1);
  assert.equal(a.smokeColor, 'none');
  assert.deepEqual(a.signs, ['rollover']);
  assert.deepEqual(a.hazards, ['electric']);
  assert.equal(a.victimsVisible, 3);
  assert.equal(a.visibility, 'zero');
  const empty = normalizeAnalysis(null, iso(T0));
  assert.equal(empty.summary, '판단 정보 없음');
  assert.deepEqual(empty.signs, []);
});

test('지시문에 징후 목록과 호출명이 들어간다', () => {
  const p = analysisPrompt(feed());
  assert.match(p, /삼성펌프/);
  assert.match(p, /pulsing_smoke/);
  assert.match(p, /한국어/);
});

test('백드래프트 징후 → 긴급, 문 개방 중지 재지휘와 SOP 210 근거', () => {
  const r = rulesFor(feed(), frame({ signs: ['pulsing_smoke', 'stained_windows'] }));
  const bd = r.find((x) => x.kind === 'backdraft')!;
  assert.equal(bd.priority, 'urgent');
  assert.match(bd.command, /문 개방 중지/);
  assert.ok(bd.basis.includes('SOP 210 4.5'));
});

test('붕괴 징후 → 긴급탈출 5회 반복 무전 (SOP 104 2.2.1)', () => {
  const r = rulesFor(feed(), frame({ hazards: ['collapse'] }));
  const ev = r.find((x) => x.kind === 'evacuate')!;
  assert.equal(ev.priority, 'evacuate');
  const radio = radioScript('삼성펌프', ev);
  assert.equal((radio.match(/긴급탈출/g) ?? []).length, 5);
  assert.match(radio, /인원 보고/);
});

test('일반 경보 무전 문구: 호출명 두 번 + 현장지휘대 + 복창 요청', () => {
  const r = rulesFor(feed(), frame({ signs: ['rollover'] }))[0];
  const radio = radioScript('삼성펌프', r);
  assert.match(radio, /^삼성펌프, 삼성펌프, 여기 현장지휘대\./);
  assert.match(radio, /복창 바람\.$/);
});

test('구조대 캠에서 구조대상자 → 구조 진행 지시, 진압대 캠이면 구조대 투입 요청', () => {
  const rescue = rulesFor(feed({ role: 'rescue_cam', unit: '삼성100' }), frame({ victimsVisible: 3, victimNote: '식당 홀 안쪽' })).find((x) => x.kind === 'victim')!;
  assert.match(rescue.command, /구조 진행/);
  assert.match(rescue.observed, /식당 홀 안쪽/);
  const sup = rulesFor(feed(), frame({ victimsVisible: 1 })).find((x) => x.kind === 'victim')!;
  assert.match(sup.command, /구조대 투입 요청/);
});

test('확신이 낮은 판단(0.35 미만)은 경보를 만들지 않는다', () => {
  assert.deepEqual(rulesFor(feed(), frame({ signs: ['rollover'], confidence: 0.2 })), []);
});

test('같은 영상·같은 종류는 처리 전이거나 90초 안이면 다시 만들지 않는다', () => {
  n = 0;
  const f = feed();
  const a1 = mergeAlerts([], f, frame({ signs: ['rollover'] }), T0, ids);
  assert.equal(a1.created.length, 1);
  const a2 = mergeAlerts(a1.alerts, f, frame({ signs: ['rollover'] }), T0 + 30_000, ids);
  assert.equal(a2.created.length, 0);
  assert.equal(a2.alerts[0].lastSeenAt, iso(T0 + 30_000));
  // 전달 처리 후 90초가 지나 다시 보이면 새 경보
  const relayed: CommandAlert[] = a2.alerts.map((x) => ({ ...x, status: 'relayed' }));
  const a3 = mergeAlerts(relayed, f, frame({ signs: ['rollover'] }), T0 + 30_000 + 91_000, ids);
  assert.equal(a3.created.length, 1);
  // 다른 영상이면 따로
  const a4 = mergeAlerts(a2.alerts, feed({ id: 'f2', unit: '역삼펌프' }), frame({ signs: ['rollover'] }), T0 + 31_000, ids);
  assert.equal(a4.created.length, 1);
  assert.equal(a4.created[0].unit, '역삼펌프');
});

test('정렬: 처리할 것 먼저, 긴급탈출 > 긴급 > 중요', () => {
  n = 0;
  const { alerts } = mergeAlerts([], feed(), frame({ victimsVisible: 1, signs: ['whistling'], hazards: ['collapse'] }), T0, ids);
  const sorted = sortAlerts(alerts.map((a) => (a.kind === 'backdraft' ? { ...a, status: 'confirmed' as const } : a)));
  assert.equal(sorted[0].kind, 'evacuate');
  assert.equal(sorted[1].kind, 'victim');
  assert.equal(sorted.at(-1)!.kind, 'backdraft');
});

test('긴급탈출 후속: 2분 안 2차 전파, 그 뒤 5분 안 인원점검 (SOP 104 2.3)', () => {
  const base = mergeAlerts([], feed(), frame({ hazards: ['collapse'] }), T0, ids).alerts[0];
  assert.deepEqual(evacuationSteps(base, T0), []);
  const relayed = { ...base, status: 'relayed' as const, relayedAt: iso(T0) };
  let s = evacuationSteps(relayed, T0 + 60_000);
  assert.equal(s[0].overdue, false);
  s = evacuationSteps(relayed, T0 + 121_000);
  assert.equal(s[0].overdue, true);
  const second = { ...relayed, evac: { secondRelayAt: iso(T0 + 100_000) } };
  s = evacuationSteps(second, T0 + 100_000 + 301_000);
  assert.equal(s[0].done, true);
  assert.equal(s[1].overdue, true);
  assert.equal(s[1].dueAt, iso(T0 + 100_000 + 300_000));
});

test('영상 상태: 15초 안 실시간, 60초 안 지연, 그 뒤 끊김', () => {
  const f = feed({ lastFrameAt: iso(T0) });
  assert.equal(feedStatus(f, T0 + 10_000), 'live');
  assert.equal(feedStatus(f, T0 + 30_000), 'stale');
  assert.equal(feedStatus(f, T0 + 90_000), 'offline');
  assert.equal(feedStatus(feed({ lastFrameAt: undefined }), T0), 'offline');
});

test('영상에서 본 징후가 진압 전술 분석에 들어가 위험도를 올린다', () => {
  const s = createCoexIncidentState();
  const f = { ...feed(), analysis: frame({ signs: ['whistling'] }) };
  const vs = recentVideoSigns([f], T0 + 10_000);
  assert.equal(vs.length, 1);
  const before = assessTactics(s, { signs: [] }, T0)!;
  const after = assessTactics(s, { signs: [], videoSigns: vs }, T0)!;
  const bd0 = before.crewRisks.find((r) => r.id === 'backdraft')!;
  const bd1 = after.crewRisks.find((r) => r.id === 'backdraft')!;
  assert.notEqual(bd0.level, 'high');
  assert.equal(bd1.level, 'high');
  assert.match(bd1.observed[0], /영상·삼성펌프/);
  // 3분 지난 영상 징후는 빠진다
  assert.equal(recentVideoSigns([f], T0 + 4 * 60_000).length, 0);
});

test('현장영상 담당 휴대폰 경보는 영상이 비추는 진입대에게 간다', () => {
  n = 0;
  const f = feed({ id: 'p1', unit: '영상담당', role: 'scene_video', targetUnit: '삼성펌프' });
  const { created } = mergeAlerts([], f, frame({ signs: ['pulsing_smoke'] }), T0, ids);
  assert.equal(created[0].unit, '삼성펌프');
  assert.match(created[0].radio, /^삼성펌프, 삼성펌프, 여기 현장지휘대/);
  const g = feed({ id: 'p2', unit: '영상담당', role: 'scene_video' });
  assert.equal(mergeAlerts([], g, frame({ signs: ['pulsing_smoke'] }), T0, ids).created[0].unit, '영상담당');
});
