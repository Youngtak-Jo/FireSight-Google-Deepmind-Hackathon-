import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, createVerify } from 'node:crypto';
import {
  buildAssertion,
  naverWorksStatus,
  sendChannelText,
  splitMessage,
  resetNaverWorksTokenCache,
  NW_TOKEN_URL,
  type NaverWorksConfig,
} from './naverworks.ts';

const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const cfg: NaverWorksConfig = {
  clientId: 'client-test',
  clientSecret: 'secret-test',
  serviceAccount: 'svc@test',
  privateKey: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
  botId: '123',
  channelId: 'ch-1',
};

test('설정 상태는 빠진 항목 이름만 알려주고 값은 내보내지 않는다', () => {
  const s = naverWorksStatus({ NAVERWORKS_CLIENT_ID: 'x', NAVERWORKS_BOT_ID: '1' } as NodeJS.ProcessEnv);
  assert.equal(s.configured, false);
  assert.ok(s.missing.includes('NAVERWORKS_CHANNEL_ID'));
  assert.ok(!JSON.stringify(s).includes('"x"'));
  const ok = naverWorksStatus({
    NAVERWORKS_CLIENT_ID: 'a', NAVERWORKS_CLIENT_SECRET: 'b', NAVERWORKS_SERVICE_ACCOUNT: 'c',
    NAVERWORKS_PRIVATE_KEY: 'k', NAVERWORKS_BOT_ID: '1', NAVERWORKS_CHANNEL_ID: 'ch',
  } as NodeJS.ProcessEnv);
  assert.equal(ok.configured, true);
});

test('JWT: RS256 서명이 공개키로 검증되고 iss·sub가 들어간다', () => {
  const jwt = buildAssertion(cfg, 1_800_000_000);
  const [h, p, sig] = jwt.split('.');
  const v = createVerify('RSA-SHA256');
  v.update(`${h}.${p}`);
  assert.ok(v.verify(publicKey, Buffer.from(sig.replace(/-/g, '+').replace(/_/g, '/'), 'base64')));
  const payload = JSON.parse(Buffer.from(p, 'base64').toString());
  assert.equal(payload.iss, 'client-test');
  assert.equal(payload.sub, 'svc@test');
  assert.ok(payload.exp - payload.iat <= 3600);
});

test('긴 브리핑은 줄 단위로 나눠 번호를 붙인다', () => {
  const text = Array.from({ length: 80 }, (_, i) => `${i}번째 줄 — 진압대 권고 내용`).join('\n');
  const parts = splitMessage(text, 400);
  assert.ok(parts.length > 1);
  assert.ok(parts.every((p) => p.length <= 400 + 10));
  assert.match(parts[0], /^\(1\/\d+\)/);
  assert.deepEqual(splitMessage('짧은 글'), ['짧은 글']);
});

test('전송: 토큰 발급 후 Bot 메시지방 API로 text 메시지를 보낸다', async () => {
  resetNaverWorksTokenCache();
  const calls: Array<{ url: string; init: RequestInit }> = [];
  const fakeFetch = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    if (url === NW_TOKEN_URL) return new Response(JSON.stringify({ access_token: 'tok', expires_in: '86400' }), { status: 200 });
    return new Response('', { status: 201 });
  }) as unknown as typeof fetch;
  const n = await sendChannelText(cfg, '브리핑', fakeFetch);
  assert.equal(n, 1);
  assert.equal(calls.length, 2);
  const tokenBody = new URLSearchParams(String(calls[0].init.body));
  assert.equal(tokenBody.get('grant_type'), 'urn:ietf:params:oauth:grant-type:jwt-bearer');
  assert.equal(tokenBody.get('client_id'), 'client-test');
  assert.equal(calls[1].url, 'https://www.worksapis.com/v1.0/bots/123/channels/ch-1/messages');
  assert.equal((calls[1].init.headers as Record<string, string>).Authorization, 'Bearer tok');
  assert.deepEqual(JSON.parse(String(calls[1].init.body)), { content: { type: 'text', text: '브리핑' } });
  // 두 번째 전송은 토큰을 다시 받지 않는다
  await sendChannelText(cfg, '두 번째', fakeFetch);
  assert.equal(calls.length, 3);
});

test('전송 실패는 한국어 오류로 알린다', async () => {
  resetNaverWorksTokenCache();
  const fakeFetch = (async () => new Response('', { status: 401 })) as unknown as typeof fetch;
  await assert.rejects(sendChannelText(cfg, 'x', fakeFetch), /네이버웍스 인증 실패 \(HTTP 401\)/);
});
