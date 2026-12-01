import test from 'node:test';
import assert from 'node:assert/strict';
import { createCoexIncidentState } from './coex-scenario.ts';
import { entryPointsFor } from './crew-tracking.ts';
import { applyToRoster, entryLogText, isDuplicate, parseEntryText, unitBoard, type EntryLogItem } from './entry-log.ts';
import type { CrewPhone } from './phone-locate.ts';

const s = createCoexIncidentState();
const units = ['삼성펌프', '삼성탱크', '삼성100', '영동펌프', '세곡펌프', '서초100', '강남10'];
const ctx = { scene: s.scene, units, entryPoints: entryPointsFor(s), commandCall: '강남10' };
const T = Date.parse('2026-12-01T03:00:00Z');
const item = (text: string, at: number, source: EntryLogItem['source'] = 'manual'): EntryLogItem => ({ ...parseEntryText(text, ctx)!, id: `e${at}`, at: new Date(at).toISOString(), source, text, auto: source !== 'manual' });

test('통신담당 기록 글: "영동펌프 4명 지하1층 서측계단 진입"', () => {
  const p = parseEntryText('영동펌프 4명 지하1층 서측계단 진입', ctx)!;
  assert.equal(p.unit, '영동펌프');
  assert.equal(p.kind, 'enter');
  assert.equal(p.count, 4);
  assert.equal(p.floor, -1);
  assert.equal(p.entryId, 'stair-west-1@-1');
  assert.equal(p.confidence, 'high');
});

test('무전: "강남10, 여기는 삼성100. 지하1층 한식당 홀 검색 중" → 보고, 방까지', () => {
  const p = parseEntryText('강남10, 여기는 삼성100. 지하1층 한식당 홀 검색 중입니다', ctx)!;
  assert.equal(p.unit, '삼성100');
  assert.equal(p.voice, 'report');
  assert.equal(p.kind, 'report');
  assert.equal(p.roomId, 'b1-dining');
});

test('지휘 지시: "영동펌프, 여기는 강남10. 동측 피난계단으로 지하1층 진입" → 지시로 표시', () => {
  const p = parseEntryText('영동펌프, 여기는 강남10. 동측 피난계단으로 지하1층 진입', ctx)!;
  assert.equal(p.unit, '영동펌프');
  assert.equal(p.voice, 'order');
  assert.equal(p.entryId, 'stair-east-2@-1');
});

test('탈출·애매한 글', () => {
  assert.equal(parseEntryText('삼성펌프 전원 탈출 완료', ctx)!.kind, 'exit');
  const p = parseEntryText('영동펌프 진입', ctx)!;
  assert.equal(p.confidence, 'low');
  assert.deepEqual(p.missing, ['층', '진입 지점']);
  assert.equal(parseEntryText('현장 도착 바람 북서풍', ctx), null);
  assert.equal(parseEntryText('세곡펌프 RIT 지하1층 서측계단 진입 대기', ctx), null);
});

test('현황판: 진입 → 위치 보고 → 탈출, 몇 분째', () => {
  const log = [item('영동펌프 4명 지하1층 서측계단 진입', T), item('영동펌프 지하1층 한식당 홀 도착', T + 120_000), item('삼성100 지하1층 동측 피난계단 진입', T + 60_000), item('삼성100 탈출 완료', T + 600_000)];
  const b = unitBoard(log, T + 13 * 60_000);
  const y = b.find((r) => r.unit === '영동펌프')!;
  assert.equal(y.state, 'inside');
  assert.equal(y.minutesInside, 13);
  assert.equal(y.lastLabel, '식당가 B-12 한식당 홀');
  assert.equal(b[0].unit, '영동펌프');
  assert.equal(b.find((r) => r.unit === '삼성100')!.state, 'exited');
});

test('명단 반영: 같은 대원군 모두 투입 층·진입 지점·마지막 위치, 탈출은 탈출 처리', () => {
  const mk = (id: string, unit: string): CrewPhone => ({ id, unit, role: '대원', maskedPhone: '', device: 'android_domestic', consent: true, status: 'ok', fixes: [] });
  const ms = [mk('a', '영동펌프'), mk('b', '영동펌프'), mk('c', '삼성100')];
  assert.equal(applyToRoster(ms, item('영동펌프 지하1층 서측계단 진입', T)), 2);
  assert.equal(ms[0].assignedFloor, -1);
  assert.equal(ms[0].entryX, -21);
  assert.equal(ms[1].lastReport?.x, -21);
  applyToRoster(ms, item('영동펌프 지하1층 한식당 홀 도착', T + 60_000, 'radio'));
  assert.equal(ms[0].lastReport?.x, -14);
  assert.equal(ms[0].entryX, -21);
  assert.match(ms[0].lastReport!.label, /무전 녹음/);
  applyToRoster(ms, item('영동펌프 탈출', T + 120_000));
  assert.equal(ms[0].status, 'exited');
  assert.equal(ms[2].status, 'ok');
});

test('중복(네이버웍스+무전) 판정과 네이버웍스 글', () => {
  const a = item('영동펌프 4명 지하1층 서측계단 진입', T);
  const p = parseEntryText('강남10 여기는 영동펌프 지하1층 서측 특별피난계단 진입', ctx)!;
  assert.ok(isDuplicate([a], p, T + 30_000));
  assert.equal(isDuplicate([a], p, T + 300_000), undefined);
  assert.match(entryLogText(a, '통신담당'), /^\[진입기록 12:00\] 영동펌프\(4명\) 지하1층 서측 특별피난계단 1 진입 — 기록 통신담당$/);
});
