import test from 'node:test';
import assert from 'node:assert/strict';
import { buildLocalAskAiAnswer } from './ask-ai-local.ts';
import { createCoexIncidentState } from './coex-scenario.ts';

test('대체 답변은 한국어이고 브래드버리 고정 문구가 없다', () => {
  const state = createCoexIncidentState();
  const answer = buildLocalAskAiAnswer(state, '위치 미상 2명 수색을 위해 먼저 확인할 곳은?');
  assert.ok(answer.includes('코엑스') || answer.includes(state.building?.name || '###'));
  assert.ok(answer.includes('구조대상자'));
  assert.ok(!/Server Room|LiFePO4|Tactical Status/.test(answer));
  assert.ok(answer.includes('차량 배치 위치'));
});

test('수색 질문이면 위치 미상 수색 우선순위를 붙인다', () => {
  const state = createCoexIncidentState();
  state.peopleSummary.unknownLocationCount = 2;
  const answer = buildLocalAskAiAnswer(state, '위치 미상 2명 수색');
  assert.ok(answer.includes('수색 우선순위'));
});
