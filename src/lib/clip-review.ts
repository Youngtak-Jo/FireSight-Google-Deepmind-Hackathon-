/**
 * 고프로 기록 영상 판독 → 교대 진입조 브리핑
 *
 * 진압·구조대 고프로는 송출하지 않고 기록용으로 쓴다. 대원이 나온 뒤(공기호흡기 교대 등)
 * 영상을 올리면 일정 간격으로 장면을 뽑아 AI가 판단하고, 내부에서 본 것(화점·구조대상자·
 * 위험 징후·낙하물·시야)을 시간순으로 묶어 다음 진입조에게 무전으로 전할 브리핑을 만든다.
 */
import { SIGN_LABELS } from './fire-tactics.ts';
import {
  HAZARD_LABEL,
  recipientOf,
  rulesFor,
  type AlertPriority,
  type FeedRole,
  type FrameAnalysis,
  type VideoFeed,
} from './scene-video.ts';

export interface ClipFrame {
  /** 영상 안 시각 (초) */
  t: number;
  analysis: FrameAnalysis;
}

export interface ClipReview {
  id: string;
  /** 고프로를 착용한 대원의 호출명 */
  unit: string;
  role: Extract<FeedRole, 'suppression_cam' | 'rescue_cam'>;
  member?: string;
  /** 진입 구역 */
  entryLabel: string;
  /** 몇 차 진입인지 */
  entryNo: number;
  fileName?: string;
  durationSec: number;
  expectedFrames: number;
  receivedFrames: number;
  frames: ClipFrame[];
  status: 'uploading' | 'analyzing' | 'done' | 'failed';
  error?: string;
  createdAt: string;
  briefing?: ClipBriefing;
  demo?: boolean;
}

export interface ClipFinding {
  t: number;
  kind: 'fire' | 'victim' | 'sign' | 'hazard' | 'visibility';
  text: string;
}

export interface ClipBriefing {
  findings: ClipFinding[];
  victims: { max: number; t?: number; note?: string };
  advice: Array<{ text: string; basis: string[] }>;
  priority: AlertPriority;
  radio: string;
  summary: string;
}

/** 장면 뽑는 간격 — 최소 5초, 한 영상 최대 40장 */
export const CLIP_MAX_FRAMES = 40;
export function sampleTimes(durationSec: number, max = CLIP_MAX_FRAMES): number[] {
  if (!Number.isFinite(durationSec) || durationSec <= 0) return [];
  const step = Math.max(5, durationSec / max);
  const out: number[] = [];
  for (let t = Math.min(1, durationSec / 2); t < durationSec && out.length < max; t += step) out.push(Math.round(t * 10) / 10);
  return out;
}

export function mmss(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

const PRI: Record<AlertPriority, number> = { mayday: -1, evacuate: 0, urgent: 1, important: 2, info: 3 };

/** 판독 결과를 시간순 발견 사항·다음 진입조 권고·무전 문구로 묶는다 */
export function summarizeClip(review: Pick<ClipReview, 'unit' | 'role' | 'entryLabel' | 'entryNo' | 'frames'>): ClipBriefing {
  const frames = [...review.frames].sort((a, b) => a.t - b.t).filter((f) => f.analysis.confidence >= 0.35);
  const findings: ClipFinding[] = [];
  const seen = new Set<string>();
  const once = (key: string, f: ClipFinding) => {
    if (seen.has(key)) return;
    seen.add(key);
    findings.push(f);
  };
  let victims: ClipBriefing['victims'] = { max: 0 };
  let zeroFrom: number | null = null;
  for (const { t, analysis: a } of frames) {
    if (a.flamesVisible) once(`fire:${a.flameLocation}`, { t, kind: 'fire', text: `화염 — ${a.flameLocation || '위치 미상'}` });
    if (a.victimsVisible > victims.max) victims = { max: a.victimsVisible, t, note: a.victimNote };
    for (const s of a.signs) once(`sign:${s}`, { t, kind: 'sign', text: SIGN_LABELS[s] });
    for (const h of a.hazards) once(`hazard:${h}`, { t, kind: 'hazard', text: HAZARD_LABEL[h] });
    if (a.visibility === 'zero' && zeroFrom === null) zeroFrom = t;
  }
  if (victims.max > 0) findings.push({ t: victims.t!, kind: 'victim', text: `구조대상자 ${victims.max}명${victims.note ? ` — ${victims.note}` : ''}` });
  if (zeroFrom !== null) findings.push({ t: zeroFrom, kind: 'visibility', text: '이 시점부터 시야 없음' });
  findings.sort((a, b) => a.t - b.t);

  // 다음 진입조 권고: 장면마다 나온 경보 규칙을 종류별로 한 번씩
  const pseudoFeed: VideoFeed = {
    id: 'clip',
    unit: review.unit,
    role: review.role,
    locationLabel: review.entryLabel,
    registeredAt: '',
    frameCount: 0,
  };
  const byKind = new Map<string, { text: string; basis: string[]; priority: AlertPriority }>();
  for (const { analysis } of frames) {
    for (const r of rulesFor(pseudoFeed, analysis)) {
      if (r.kind === 'exterior_fire' || byKind.has(r.kind)) continue;
      const text =
        r.kind === 'victim'
          ? `구조대상자 ${victims.max}명 위치(${victims.note || review.entryLabel})로 구조대 우선 투입, 진압대 엄호주수`
          : r.kind === 'evacuate'
            ? `${review.entryLabel} 붕괴 징후 — 진입 보류, 외부 방어로 전환 검토`
            : r.command;
      byKind.set(r.kind, { text, basis: r.basis, priority: r.kind === 'evacuate' ? 'evacuate' : r.priority });
    }
  }
  const advice = [...byKind.values()].sort((a, b) => PRI[a.priority] - PRI[b.priority]);
  const priority: AlertPriority = advice.length ? (advice[0].priority === 'evacuate' ? 'urgent' : advice[0].priority) : 'info';

  const top = findings.slice(0, 3).map((f) => `${f.text}(${mmss(f.t)})`);
  const summary = findings.length
    ? `${review.unit} ${review.entryNo}차 진입 영상: ${findings.map((f) => `${mmss(f.t)} ${f.text}`).join(' · ')}`
    : `${review.unit} ${review.entryNo}차 진입 영상: 특이 위험 없음`;
  const radio = [
    `다음 진입조, 여기 현장지휘대.`,
    `${review.unit} ${review.entryNo}차 진입 영상 확인 결과,`,
    top.length ? `${top.join(', ')}.` : '특이 위험 없음.',
    advice.slice(0, 2).map((a) => a.text).join('. ') + (advice.length ? '.' : ''),
    '복창 바람.',
  ]
    .filter(Boolean)
    .join(' ')
    .replace(/\s+/g, ' ');
  return { findings, victims, advice, priority, radio, summary };
}

/** 교대 진입조 브리핑을 지휘 경보 형태로 (무전 전달·복창 확인 흐름을 그대로 쓰기 위해) */
export function briefingAlertFields(review: ClipReview, b: ClipBriefing) {
  return {
    kind: 'entry_briefing' as const,
    priority: b.priority,
    unit: '교대 진입조',
    location: review.entryLabel,
    title: `교대 진입조 브리핑 — ${review.unit} ${review.entryNo}차 진입 고프로`,
    observed: b.findings.length ? b.findings.map((f) => `${mmss(f.t)} ${f.text}`).join(', ') : '특이 위험 없음',
    command: b.advice.length ? b.advice.map((a) => a.text).join(' / ') : '기존 전술 유지',
    radio: b.radio,
    basis: [...new Set(b.advice.flatMap((a) => a.basis))].slice(0, 6),
    sourceUnit: recipientOf({ unit: review.unit }),
  };
}
