import test from 'node:test';
import assert from 'node:assert/strict';
import { isRetryableModelError, resolveTextModel, fallbackModelFor, withModelFallback } from './gemini-fallback.ts';

test('할당량 초과·모델 없음·과부하는 대체 재시도 대상', () => {
  assert.ok(isRetryableModelError({ status: 429 }));
  assert.ok(isRetryableModelError(new Error('You exceeded your current quota, please check your plan')));
  assert.ok(isRetryableModelError({ message: 'models/gemini-3-flash-preview is not found' }));
  assert.ok(isRetryableModelError({ status: 503 }));
  assert.ok(!isRetryableModelError({ status: 400, message: 'Invalid argument' }));
});

test('음성·받아쓰기 모델은 바꾸지 않는다', () => {
  const env = { GEMINI_TEXT_MODEL: 'gemini-3.5-flash' };
  assert.equal(resolveTextModel('gemini-3.8-live', env), 'gemini-3.8-live');
  assert.equal(resolveTextModel('gemini-3.5-transcribe', env), 'gemini-3.5-transcribe');
  assert.equal(fallbackModelFor('gemini-3.8-live', env), null);
  assert.equal(resolveTextModel('gemini-4-argon', env), 'gemini-3.5-flash');
  assert.equal(resolveTextModel('gemini-4-argon', {}), 'gemini-4-argon');
});

test('429가 나면 대체 모델로 한 번 다시 요청한다', async () => {
  const calls: string[] = [];
  const fn = async (p: { model: string }) => {
    calls.push(p.model);
    if (p.model === 'gemini-4-argon') throw Object.assign(new Error('quota'), { status: 429 });
    return `ok:${p.model}`;
  };
  let notified = '';
  const wrapped = withModelFallback(fn, {}, (from, to) => (notified = `${from}->${to}`));
  assert.equal(await wrapped({ model: 'gemini-4-argon' }), 'ok:gemini-3.5-flash');
  assert.deepEqual(calls, ['gemini-4-argon', 'gemini-3.5-flash']);
  assert.equal(notified, 'gemini-4-argon->gemini-3.5-flash');
});

test('대체 대상이 아닌 오류는 그대로 던진다', async () => {
  const fn = async (_: { model: string }) => {
    throw Object.assign(new Error('bad'), { status: 400 });
  };
  await assert.rejects(withModelFallback(fn, {})({ model: 'gemini-4-argon' }), /bad/);
});
