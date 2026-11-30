/**
 * 네이버웍스(NAVER WORKS) 메시지 Bot으로 지휘관 메시지방에 브리핑 보내기
 *
 * API 2.0 — 서비스 계정(JWT) 인증 후 Bot이 초대된 메시지방(channel)에 텍스트 전송
 *  - 토큰: POST https://auth.worksmobile.com/oauth2/v2.0/token (grant_type=jwt-bearer)
 *  - 전송: POST https://www.worksapis.com/v1.0/bots/{botId}/channels/{channelId}/messages
 *
 * 인증 정보는 서버 .env에만 둔다 (기관 네이버웍스 관리자가 Developer Console에서 발급):
 *   NAVERWORKS_CLIENT_ID, NAVERWORKS_CLIENT_SECRET, NAVERWORKS_SERVICE_ACCOUNT,
 *   NAVERWORKS_PRIVATE_KEY_FILE (서비스 계정 개인키 파일 경로), NAVERWORKS_BOT_ID, NAVERWORKS_CHANNEL_ID
 */
import { createSign } from 'node:crypto';
import { readFileSync } from 'node:fs';

export const NW_TOKEN_URL = 'https://auth.worksmobile.com/oauth2/v2.0/token';
export const NW_API_BASE = 'https://www.worksapis.com/v1.0';
/** 한 메시지 최대 글자 수 — 여유를 두고 나눈다 */
export const NW_CHUNK = 1900;

export interface NaverWorksConfig {
  clientId: string;
  clientSecret: string;
  serviceAccount: string;
  privateKey: string;
  botId: string;
  channelId: string;
}

const ENV_NAMES = [
  'NAVERWORKS_CLIENT_ID',
  'NAVERWORKS_CLIENT_SECRET',
  'NAVERWORKS_SERVICE_ACCOUNT',
  'NAVERWORKS_PRIVATE_KEY_FILE',
  'NAVERWORKS_BOT_ID',
  'NAVERWORKS_CHANNEL_ID',
] as const;

/** 설정 상태 — 값은 절대 돌려주지 않고 빠진 항목 이름만 알려준다 */
export function naverWorksStatus(env: NodeJS.ProcessEnv = process.env): { configured: boolean; missing: string[] } {
  const missing = ENV_NAMES.filter((n) => {
    if (n === 'NAVERWORKS_PRIVATE_KEY_FILE') return !env.NAVERWORKS_PRIVATE_KEY_FILE?.trim() && !env.NAVERWORKS_PRIVATE_KEY?.trim();
    return !env[n]?.trim();
  });
  return { configured: missing.length === 0, missing };
}

export function loadNaverWorksConfig(env: NodeJS.ProcessEnv = process.env): NaverWorksConfig | null {
  if (!naverWorksStatus(env).configured) return null;
  const privateKey = env.NAVERWORKS_PRIVATE_KEY?.trim()
    ? env.NAVERWORKS_PRIVATE_KEY.replace(/\\n/g, '\n')
    : readFileSync(env.NAVERWORKS_PRIVATE_KEY_FILE!.trim(), 'utf8');
  return {
    clientId: env.NAVERWORKS_CLIENT_ID!.trim(),
    clientSecret: env.NAVERWORKS_CLIENT_SECRET!.trim(),
    serviceAccount: env.NAVERWORKS_SERVICE_ACCOUNT!.trim(),
    privateKey,
    botId: env.NAVERWORKS_BOT_ID!.trim(),
    channelId: env.NAVERWORKS_CHANNEL_ID!.trim(),
  };
}

const b64url = (buf: Buffer | string) =>
  Buffer.from(buf).toString('base64').replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');

/** 서비스 계정 JWT (RS256, iss=Client ID, sub=Service Account, 유효 1시간 이내) */
export function buildAssertion(cfg: Pick<NaverWorksConfig, 'clientId' | 'serviceAccount' | 'privateKey'>, nowSec = Math.floor(Date.now() / 1000)): string {
  const header = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const payload = b64url(JSON.stringify({ iss: cfg.clientId, sub: cfg.serviceAccount, iat: nowSec, exp: nowSec + 3000 }));
  const signer = createSign('RSA-SHA256');
  signer.update(`${header}.${payload}`);
  return `${header}.${payload}.${b64url(signer.sign(cfg.privateKey))}`;
}

/** 긴 글을 줄 단위로 나눠 메시지 여러 개로 */
export function splitMessage(text: string, max = NW_CHUNK): string[] {
  if (text.length <= max) return [text];
  const out: string[] = [];
  let cur = '';
  for (const line of text.split('\n')) {
    const piece = line.length > max ? line.slice(0, max) : line;
    if (cur && cur.length + 1 + piece.length > max) {
      out.push(cur);
      cur = piece;
    } else {
      cur = cur ? `${cur}\n${piece}` : piece;
    }
  }
  if (cur) out.push(cur);
  return out.map((m, i) => (out.length > 1 ? `(${i + 1}/${out.length}) ${m}` : m));
}

let cachedToken: { token: string; expiresAt: number; clientId: string } | null = null;

type Fetch = typeof fetch;

export async function getAccessToken(cfg: NaverWorksConfig, fetchImpl: Fetch = fetch): Promise<string> {
  if (cachedToken && cachedToken.clientId === cfg.clientId && cachedToken.expiresAt > Date.now() + 60_000) return cachedToken.token;
  const body = new URLSearchParams({
    assertion: buildAssertion(cfg),
    grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
    client_id: cfg.clientId,
    client_secret: cfg.clientSecret,
    scope: 'bot.message',
  });
  const res = await fetchImpl(NW_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
  });
  if (!res.ok) throw new Error(`네이버웍스 인증 실패 (HTTP ${res.status})`);
  const json = (await res.json()) as { access_token?: string; expires_in?: string | number };
  if (!json.access_token) throw new Error('네이버웍스 인증 응답에 토큰이 없습니다');
  cachedToken = { token: json.access_token, expiresAt: Date.now() + Number(json.expires_in ?? 3600) * 1000, clientId: cfg.clientId };
  return json.access_token;
}

/** Bot이 초대된 메시지방에 텍스트 전송. 보낸 메시지 수를 돌려준다 */
export async function sendChannelText(cfg: NaverWorksConfig, text: string, fetchImpl: Fetch = fetch): Promise<number> {
  const token = await getAccessToken(cfg, fetchImpl);
  const parts = splitMessage(text);
  for (const part of parts) {
    const url = `${NW_API_BASE}/bots/${encodeURIComponent(cfg.botId)}/channels/${encodeURIComponent(cfg.channelId)}/messages`;
    const res = await fetchImpl(url, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ content: { type: 'text', text: part } }),
    });
    if (res.status === 401) cachedToken = null;
    if (!res.ok) throw new Error(`네이버웍스 전송 실패 (HTTP ${res.status})`);
  }
  return parts.length;
}

export function resetNaverWorksTokenCache() {
  cachedToken = null;
}
