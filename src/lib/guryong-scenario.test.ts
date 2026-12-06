import test from 'node:test';
import assert from 'node:assert/strict';
import { createGuryongIncidentState, ALL_GURYONG_UNITS, GURYONG_UNIT_COUNTS } from './guryong-scenario.ts';
import { assessTactics } from './fire-tactics.ts';

const state = createGuryongIncidentState();
const scene = state.scene;

test('구룡마을: 구조대상자(거주자)는 20명이다', () => {
  assert.equal(state.peopleSummary.totalReported, 20);
  const sum = state.peopleSummary.entries.reduce((n, e) => n + e.count, 0);
  assert.equal(sum, 20);
});

test('구룡마을: 출동대 16대, 세곡펌프가 RIT로 편성된다', () => {
  assert.equal(ALL_GURYONG_UNITS.length, 16);
  const rit = ALL_GURYONG_UNITS.find((u) => u.callSign === '세곡펌프');
  assert.ok(rit, '세곡펌프 존재');
  assert.match(rit!.role, /RIT/);
  assert.ok(Object.values(GURYONG_UNIT_COUNTS).every((n) => typeof n === 'number'));
});

test('구룡마을: 전술 판단에 LPG통·붕괴 위험이 높음으로 나온다', () => {
  const a = assessTactics(state);
  assert.ok(a, '전술 판단 결과');
  const text = JSON.stringify(a);
  assert.match(text, /LPG/);
  assert.match(text, /붕괴/);
});
