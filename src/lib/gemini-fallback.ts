/**
 * Gemini 모델 선택·대체(fallback).
 *
 * 무료 등급 키에서는 gemini-4-argon 사용량 한도가 0이라 429(할당량 초과)가 나고,
 * 일부 미리보기 모델은 목록에 없어 404가 난다. 이럴 때 무료로 쓸 수 있는 모델로 한 번 다시 요청한다.
 *  - GEMINI_TEXT_MODEL: 텍스트·분석 기본 모델을 바꿀 때 (예: gemini-3.5-flash)
 *  - GEMINI_FALLBACK_MODEL: 대체 모델 (기본 gemini-3.5-flash)
 * 음성(live)·받아쓰기(transcribe) 모델은 바꾸지 않는다.
 */
export const DEFAULT_FALLBACK_MODEL = 'gemini-3.5-flash';

const NON_TEXT = /live|transcribe|tts/;

export function resolveTextModel(requested: string, env: Record<string, string | undefined>): string {
  if (NON_TEXT.test(requested)) return requested;
  const override = env.GEMINI_TEXT_MODEL?.trim();
  return override || requested;
}

export function fallbackModelFor(requested: string, env: Record<string, string | undefined>): string | null {
  if (NON_TEXT.test(requested)) return null;
  const fb = env.GEMINI_FALLBACK_MODEL?.trim() || DEFAULT_FALLBACK_MODEL;
  return fb === requested ? null : fb;
}

/** 할당량 초과(429)·모델 없음(404)·일시 과부하(503)면 대체 모델로 다시 시도할 만하다 */
export function isRetryableModelError(err: unknown): boolean {
  const e = err as { status?: number; code?: number; message?: string } | null;
  const status = e?.status ?? e?.code;
  if (status === 429 || status === 404 || status === 503) return true;
  const msg = String(e?.message ?? err ?? '');
  return /RESOURCE_EXHAUSTED|exceeded your current quota|\b429\b|NOT_FOUND|is not found|\b404\b|UNAVAILABLE|high demand|\b503\b/i.test(msg);
}

type GenerateFn<P extends { model: string }, R> = (params: P) => Promise<R>;

/** generateContent / generateContentStream 함수를 감싸 모델 선택과 1회 대체 재시도를 붙인다 */
export function withModelFallback<P extends { model: string }, R>(
  fn: GenerateFn<P, R>,
  env: Record<string, string | undefined>,
  onFallback?: (from: string, to: string, err: unknown) => void
): GenerateFn<P, R> {
  return async (params: P) => {
    const primary = resolveTextModel(params.model, env);
    try {
      return await fn({ ...params, model: primary });
    } catch (err) {
      const fb = fallbackModelFor(primary, env);
      if (!fb || !isRetryableModelError(err)) throw err;
      onFallback?.(primary, fb, err);
      return await fn({ ...params, model: fb });
    }
  };
}
