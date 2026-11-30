import * as React from 'react';
import { Video, Radio, Check, X, Play, Link2, TriangleAlert, BookOpen, RotateCcw, Users, Eye, Flame, Film } from 'lucide-react';
import { ClipUploader } from './ClipUploader';
import { mmss, type ClipReview } from '../lib/clip-review';
import type { IncidentState } from '../lib/incident-engine';
import {
  FEED_ROLE_LABEL,
  PRIORITY_LABEL,
  evacuationSteps,
  sortAlerts,
  type AlertPriority,
  type CommandAlert,
  type VideoFeed,
} from '../lib/scene-video';
import { SIGN_LABELS } from '../lib/fire-tactics';

type FeedView = VideoFeed & { status: 'live' | 'stale' | 'offline' };

const PRI_STYLE: Record<AlertPriority, { box: string; badge: string }> = {
  mayday: { box: 'border-fuchsia-500 bg-fuchsia-600/20', badge: 'bg-fuchsia-600 text-white animate-pulse' },
  evacuate: { box: 'border-red-500 bg-red-600/20', badge: 'bg-red-600 text-white animate-pulse' },
  urgent: { box: 'border-red-500/60 bg-red-500/10', badge: 'bg-red-600 text-white' },
  important: { box: 'border-amber-500/50 bg-amber-500/5', badge: 'bg-amber-500 text-zinc-950' },
  info: { box: 'border-zinc-700 bg-zinc-900/40', badge: 'bg-zinc-700 text-zinc-100' },
};

const STATUS_DOT = { live: 'bg-emerald-400', stale: 'bg-amber-400', offline: 'bg-zinc-600' };
const STATUS_TEXT = { live: '실시간', stale: '지연', offline: '끊김' };

const hhmmss = (iso?: string) =>
  iso ? new Date(iso).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }) : '';

function useNow(ms = 1000) {
  const [now, setNow] = React.useState(Date.now());
  React.useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(t);
  }, [ms]);
  return now;
}

function AlertCard({ a, by, feed }: { a: CommandAlert; by: string; feed?: FeedView }) {
  const [cmd, setCmd] = React.useState(a.command);
  const [editing, setEditing] = React.useState(false);
  const now = useNow();
  React.useEffect(() => setCmd(a.command), [a.command]);
  const st = PRI_STYLE[a.priority];
  const act = (action: string, extra: Record<string, unknown> = {}) =>
    fetch(`/api/alerts/${a.id}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action, by, ...extra }),
    }).catch(() => undefined);
  const done = a.status === 'confirmed' || a.status === 'dismissed';
  const steps = evacuationSteps(a, now);
  const radio =
    a.kind === 'evacuate' || a.kind === 'entry_briefing' || cmd === a.command
      ? a.radio
      : `${a.unit}, ${a.unit}, 여기 현장지휘대. ${a.observed} 확인. ${cmd}. 복창 바람.`;
  return (
    <div data-testid="video-alert" data-kind={a.kind} data-status={a.status} className={`rounded-sm border ${done ? 'border-zinc-800 bg-zinc-900/30 opacity-60' : st.box} p-2`}>
      <div className="flex items-start gap-2">
        {(feed || a.kind === 'entry_briefing') && (
          <img
            src={`/api/feeds/${a.feedId}/frame?t=${encodeURIComponent(a.frameAt ?? '')}`}
            alt=""
            className="h-14 w-24 shrink-0 rounded-xs border border-zinc-800 bg-zinc-950 object-cover"
          />
        )}
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className={`rounded-xs px-1.5 py-px text-[9px] font-bold ${st.badge}`}>{PRIORITY_LABEL[a.priority]}</span>
            <span className="text-[12.5px] font-semibold text-zinc-100">{a.title}</span>
            {a.demo && <span className="rounded-xs border border-zinc-700 px-1 text-[9px] text-zinc-400">시연</span>}
          </div>
          <div className="mt-0.5 text-[10.5px] text-zinc-400">
            수명자 <b className="text-zinc-200">{a.kind === 'evacuate' ? '전 진입대원' : a.unit}</b> · {a.location} · {hhmmss(a.createdAt)}
          </div>
          <div className="mt-0.5 text-[10.5px] text-zinc-300">
            <Eye className="mr-0.5 inline h-3 w-3 text-zinc-500" />
            {a.kind.startsWith('crew_') ? '휴대폰' : '영상'}: {a.observed}
          </div>
        </div>
      </div>

      {!done && (
        <>
          <div className="mt-1.5">
            <div className="flex items-center justify-between text-[10px] text-zinc-500">
              <span>권고 재지휘</span>
              {a.status === 'new' && a.kind !== 'evacuate' && a.kind !== 'entry_briefing' && (
                <button type="button" onClick={() => setEditing((v) => !v)} className="text-sky-300 hover:underline">
                  {editing ? '고치기 닫기' : '지시 고치기'}
                </button>
              )}
            </div>
            {editing ? (
              <textarea
                value={cmd}
                onChange={(e) => setCmd(e.target.value)}
                rows={2}
                className="mt-0.5 w-full rounded-xs border border-zinc-700 bg-zinc-950 p-1 text-[11px] text-zinc-100"
              />
            ) : (
              <div className="text-[11.5px] font-medium text-zinc-100">{cmd}</div>
            )}
          </div>
          <div data-testid="video-alert-radio" className="mt-1.5 rounded-xs border border-zinc-700 bg-zinc-950 p-1.5 text-[12px] leading-snug text-amber-100">
            <Radio className="mr-1 inline h-3.5 w-3.5 text-amber-300" />
            {radio}
          </div>
        </>
      )}

      {steps.length > 0 && (
        <div className="mt-1.5 flex flex-wrap gap-1.5">
          {steps.map((s) => (
            <button
              key={s.id}
              type="button"
              disabled={s.done || (s.id === 'rollcall' && !steps[0].done)}
              onClick={() => act(s.id === 'second' ? 'second_relay' : 'roll_call')}
              className={`rounded-xs border px-1.5 py-0.5 text-[10.5px] ${
                s.done ? 'border-emerald-600 text-emerald-300' : s.overdue ? 'border-red-500 bg-red-600/30 text-red-100' : 'border-zinc-600 text-zinc-200'
              } disabled:cursor-default`}
            >
              {s.done ? '✓ ' : ''}
              {s.label}
              {!s.done && s.dueAt && ` · ${Math.max(0, Math.round((Date.parse(s.dueAt) - now) / 1000))}초`}
            </button>
          ))}
        </div>
      )}

      <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
        {a.status === 'new' && (
          <>
            <button
              type="button"
              data-testid="alert-relay"
              onClick={() => act('relay', { command: cmd })}
              className="inline-flex items-center gap-1 rounded-xs bg-amber-500 px-2 py-1 text-[11px] font-bold text-zinc-950"
            >
              <Radio className="h-3.5 w-3.5" /> 무전 전달함
            </button>
            <button type="button" onClick={() => act('dismiss')} className="inline-flex items-center gap-1 rounded-xs border border-zinc-700 px-2 py-1 text-[11px] text-zinc-300">
              <X className="h-3.5 w-3.5" /> 보류
            </button>
          </>
        )}
        {a.status === 'relayed' && (
          <>
            <span className="text-[10.5px] text-amber-200">
              {hhmmss(a.relayedAt)} {a.relayedBy} 전달 — {a.kind === 'evacuate' ? '후속 절차 진행' : '복창 대기'}
            </span>
            {a.kind !== 'evacuate' && (
              <button
                type="button"
                data-testid="alert-confirm"
                onClick={() => act('confirm')}
                className="inline-flex items-center gap-1 rounded-xs bg-emerald-600 px-2 py-1 text-[11px] font-bold text-white"
              >
                <Check className="h-3.5 w-3.5" /> 복창 확인
              </button>
            )}
            {a.kind === 'evacuate' && steps[1]?.done && (
              <button type="button" onClick={() => act('confirm')} className="rounded-xs bg-emerald-600 px-2 py-1 text-[11px] font-bold text-white">
                긴급탈출 종료
              </button>
            )}
          </>
        )}
        {done && (
          <span className="flex items-center gap-1 text-[10.5px] text-zinc-500">
            {a.status === 'confirmed' ? `✓ ${hhmmss(a.confirmedAt)} 복창 확인` : '보류함'}
            <button type="button" onClick={() => act('reopen')} className="ml-1 inline-flex items-center gap-0.5 text-sky-300 hover:underline">
              <RotateCcw className="h-3 w-3" /> 다시 열기
            </button>
          </span>
        )}
        <span className="ml-auto flex flex-wrap gap-1">
          {a.basis.map((b) => (
            <span key={b} className="inline-flex items-center gap-0.5 rounded-xs border border-zinc-700 bg-zinc-950 px-1 font-mono text-[9px] text-zinc-400">
              <BookOpen className="h-2.5 w-2.5" />
              {b}
            </span>
          ))}
        </span>
      </div>
    </div>
  );
}

function FeedCard({ f, tick }: { f: FeedView; tick: number }) {
  const a = f.analysis;
  return (
    <div data-testid="video-feed" className="overflow-hidden rounded-sm border border-zinc-800 bg-zinc-900/60">
      <div className="relative aspect-video bg-zinc-950">
        {f.lastFrameAt || f.demo ? (
          <img src={`/api/feeds/${f.id}/frame?t=${encodeURIComponent(f.lastFrameAt ?? '')}-${tick}`} alt="" className="h-full w-full object-cover" />
        ) : (
          <div className="flex h-full items-center justify-center text-[11px] text-zinc-500">영상 대기 중</div>
        )}
        <span className="absolute left-1 top-1 flex items-center gap-1 rounded-xs bg-black/60 px-1.5 py-0.5 text-[10px] text-white">
          <span className={`h-1.5 w-1.5 rounded-full ${STATUS_DOT[f.status]}`} />
          {STATUS_TEXT[f.status]}
        </span>
        {a && a.signs.length + a.hazards.length > 0 && (
          <span className="absolute right-1 top-1 rounded-xs bg-red-600 px-1.5 py-0.5 text-[10px] font-bold text-white">위험 징후</span>
        )}
      </div>
      <div className="p-1.5">
        <div className="flex items-center justify-between gap-1">
          <span className="text-[12px] font-semibold text-zinc-100">{f.unit}</span>
          <span className="text-[9.5px] text-zinc-500">{FEED_ROLE_LABEL[f.role]}{f.member ? ` · ${f.member}` : ''}</span>
        </div>
        <div className="text-[10px] text-zinc-400">
          {f.locationLabel}
          {f.targetUnit && <span className="text-amber-300"> · 대상 진입대 {f.targetUnit}</span>}
        </div>
        {a ? (
          <>
            <div className="mt-0.5 text-[11px] leading-snug text-zinc-200">{a.summary}</div>
            <div className="mt-1 flex flex-wrap gap-1 text-[9.5px]">
              {a.flamesVisible && (
                <span className="rounded-xs bg-orange-500/20 px-1 text-orange-200">
                  <Flame className="mr-0.5 inline h-2.5 w-2.5" />
                  화염{a.flameLocation ? ` · ${a.flameLocation}` : ''}
                </span>
              )}
              {a.victimsVisible > 0 && (
                <span className="rounded-xs bg-sky-500/20 px-1 text-sky-200">
                  <Users className="mr-0.5 inline h-2.5 w-2.5" />
                  사람 {a.victimsVisible}
                </span>
              )}
              <span className="rounded-xs bg-zinc-800 px-1 text-zinc-300">
                시야 {a.visibility === 'good' ? '양호' : a.visibility === 'reduced' ? '제한' : '없음'}
              </span>
              {a.signs.map((s) => (
                <span key={s} className="rounded-xs bg-red-600/25 px-1 text-red-200">
                  {SIGN_LABELS[s]}
                </span>
              ))}
            </div>
            <div className="mt-0.5 text-[9px] text-zinc-500">
              {hhmmss(a.at)} AI 판단 · 확신 {Math.round(a.confidence * 100)}%{a.source === 'demo' ? ' · 시연' : ''}
            </div>
          </>
        ) : (
          <div className="mt-0.5 text-[10px] text-zinc-500">AI 판단 대기</div>
        )}
      </div>
    </div>
  );
}

function ClipCard({ c }: { c: ClipReview }) {
  const pct = c.expectedFrames ? Math.round((c.frames.length / c.expectedFrames) * 100) : 0;
  return (
    <div data-testid="clip-review" data-status={c.status} className="rounded-sm border border-zinc-800 bg-zinc-900/60 p-2">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[12px] font-semibold text-zinc-100">
          <Film className="mr-1 inline h-3.5 w-3.5 text-violet-300" />
          {c.unit} {c.entryNo}차 진입 고프로{c.member ? ` · ${c.member}` : ''}
        </span>
        <span className="text-[10px] text-zinc-500">
          {c.demo ? '시연 · ' : ''}
          {mmss(c.durationSec)} 영상
        </span>
      </div>
      <div className="text-[10px] text-zinc-400">{c.entryLabel}{c.fileName ? ` · ${c.fileName}` : ''}</div>
      {c.status !== 'done' && c.status !== 'failed' && (
        <div className="mt-1">
          <div className="h-1.5 overflow-hidden rounded-full bg-zinc-800">
            <div className="h-full bg-violet-400 transition-all" style={{ width: `${pct}%` }} />
          </div>
          <div className="mt-0.5 text-[10px] text-zinc-400">
            AI 판독 중 {c.frames.length}/{c.expectedFrames}장면 (받은 장면 {c.receivedFrames})
          </div>
        </div>
      )}
      {c.status === 'failed' && <div className="mt-1 text-[10.5px] text-red-300">{c.error}</div>}
      {c.briefing && (
        <div className="mt-1.5 space-y-1">
          {c.briefing.findings.length === 0 && <div className="text-[10.5px] text-zinc-400">특이 위험 없음</div>}
          {c.briefing.findings.map((f, i) => (
            <div key={i} className="flex items-center gap-2">
              <img src={`/api/clips/${c.id}/frame/${f.t}`} alt="" className="h-9 w-16 shrink-0 rounded-xs border border-zinc-800 object-cover" />
              <span className="font-mono text-[10.5px] text-violet-200">{mmss(f.t)}</span>
              <span
                className={`text-[11px] ${
                  f.kind === 'sign' || f.kind === 'hazard' ? 'text-red-200' : f.kind === 'victim' ? 'text-sky-200' : f.kind === 'fire' ? 'text-orange-200' : 'text-zinc-300'
                }`}
              >
                {f.text}
              </span>
            </div>
          ))}
          <div className="text-[10px] text-zinc-500">→ 교대 진입조 브리핑이 왼쪽 재지휘 경보에 올라갔습니다</div>
        </div>
      )}
    </div>
  );
}

export function VideoCommandWorkspace({ incident, by }: { incident: IncidentState; by: string }) {
  const [feeds, setFeeds] = React.useState<FeedView[]>([]);
  const [aiEnabled, setAiEnabled] = React.useState<boolean | null>(null);
  const [tick, setTick] = React.useState(0);
  const [showLink, setShowLink] = React.useState(false);
  const [showDone, setShowDone] = React.useState(false);
  const [showUpload, setShowUpload] = React.useState(false);
  const [info, setInfo] = React.useState<{ ips: string[]; httpPort: number; httpsPort: number | null } | null>(null);
  React.useEffect(() => {
    if (!showLink) return;
    fetch('/api/server-info')
      .then((r) => r.json())
      .then(setInfo)
      .catch(() => setInfo(null));
  }, [showLink]);

  React.useEffect(() => {
    let alive = true;
    const load = () =>
      fetch('/api/feeds')
        .then((r) => r.json())
        .then((j) => {
          if (!alive) return;
          setFeeds(j.feeds ?? []);
          setAiEnabled(!!j.aiEnabled);
          setTick((t) => t + 1);
        })
        .catch(() => undefined);
    load();
    const t = setInterval(load, 2000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [incident.revision]);

  const alerts = sortAlerts(incident.commandAlerts ?? []);
  const open = alerts.filter((a) => a.status === 'new' || a.status === 'relayed');
  const closed = alerts.filter((a) => a.status === 'confirmed' || a.status === 'dismissed');
  const feedById = new Map(feeds.map((f) => [f.id, f]));
  const log = alerts
    .filter((a) => a.relayedAt)
    .sort((x, y) => Date.parse(y.relayedAt!) - Date.parse(x.relayedAt!));
  const clips = [...(incident.clipReviews ?? [])].reverse();
  const camUrls = info?.ips.length
    ? info.ips.map((ip) => (info.httpsPort ? `https://${ip}:${info.httpsPort}/cam` : `http://${ip}:${info.httpPort}/cam`))
    : [`${window.location.origin}/cam`];
  const startDemo = () => fetch('/api/feeds/demo/start', { method: 'POST' }).catch(() => undefined);
  const startClipDemo = () => fetch('/api/clips/demo', { method: 'POST' }).catch(() => undefined);

  return (
    <div data-testid="video-workspace" className="flex h-full flex-col overflow-hidden bg-zinc-950 text-zinc-200">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-800 px-3 py-2">
        <div>
          <div className="flex items-center gap-2">
            <Video className="h-4 w-4 text-sky-300" />
            <h2 className="text-sm font-semibold text-zinc-100">현장 영상 관제 · 재지휘</h2>
            <span className="text-[10.5px] text-zinc-500">
              영상 {feeds.filter((f) => f.status === 'live').length}/{feeds.length} 실시간 · 처리할 경보 {open.filter((a) => a.status === 'new').length}건
            </span>
          </div>
          <div className="mt-0.5 text-[10.5px] text-zinc-500">
            현장영상 담당 휴대폰(실시간)·고프로(활동 후 판독)를 AI가 판단 → 지휘관·관제 담당이 무전으로 재지휘 → 복창 확인 (SOP 103 2.1·2.14)
            {aiEnabled === false && <span className="ml-1 text-amber-300">· AI 분석 꺼짐 (Gemini 키 없음)</span>}
          </div>
        </div>
        <div className="flex gap-1.5">
          <button
            type="button"
            data-testid="video-demo-start"
            onClick={startDemo}
            className="inline-flex items-center gap-1 rounded-sm border border-zinc-700 bg-zinc-900 px-2 py-1 text-[11px] text-zinc-100 hover:bg-zinc-800"
          >
            <Play className="h-3.5 w-3.5" /> 실시간 영상 시연
          </button>
          <button
            type="button"
            data-testid="clip-demo-start"
            onClick={startClipDemo}
            className="inline-flex items-center gap-1 rounded-sm border border-zinc-700 bg-zinc-900 px-2 py-1 text-[11px] text-zinc-100 hover:bg-zinc-800"
          >
            <Film className="h-3.5 w-3.5" /> 고프로 판독 시연
          </button>
          <button
            type="button"
            onClick={() => setShowLink((v) => !v)}
            className="inline-flex items-center gap-1 rounded-sm bg-sky-600 px-2 py-1 text-[11px] font-semibold text-white"
          >
            <Link2 className="h-3.5 w-3.5" /> 카메라 연결
          </button>
        </div>
      </div>
      {showLink && (
        <div data-testid="cam-link" className="border-b border-zinc-800 bg-zinc-900 px-3 py-2 text-[11px] text-zinc-300">
          현장영상 담당(보통 지휘차 운전대원) 휴대폰에서 (이 컴퓨터와 같은 와이파이·핫스팟) 아래 주소를 여세요:
          {camUrls.map((u) => (
            <b key={u} className="ml-1 font-mono text-sky-300">
              {u}
            </b>
          ))}
          <span className="block text-[10px] text-zinc-500">
            {info?.httpsPort
              ? "처음 열면 '안전하지 않음' 경고가 뜹니다 — 이 컴퓨터가 직접 만든 인증서라서 그렇습니다. '고급 → 계속'을 누르면 카메라를 쓸 수 있습니다."
              : 'https가 꺼져 있어 휴대폰 실시간 카메라는 켜지지 않습니다. 사진 찍어 보내기는 됩니다.'}
          </span>
        </div>
      )}

      <div className="grid min-h-0 flex-1 grid-cols-1 gap-3 overflow-y-auto p-3 xl:grid-cols-[minmax(0,1.05fr)_minmax(0,1fr)]">
        <section className="min-h-0">
          <h3 className="mb-1.5 flex items-center gap-1.5 text-[12px] font-semibold text-red-300">
            <TriangleAlert className="h-3.5 w-3.5" /> 재지휘 경보 <span className="font-normal text-zinc-500">(긴급 순 — 읽고 무전 전달 후 복창 확인)</span>
          </h3>
          <div className="space-y-1.5">
            {open.length === 0 && (
              <div className="rounded-sm border border-zinc-800 p-3 text-[11px] text-zinc-500">
                처리할 경보가 없습니다. 영상에서 위험 징후·구조대상자가 보이면 여기에 무전 문구와 함께 뜹니다.
              </div>
            )}
            {open.map((a) => (
              <AlertCard key={a.id} a={a} by={by} feed={feedById.get(a.feedId)} />
            ))}
            {closed.length > 0 && (
              <button type="button" onClick={() => setShowDone((v) => !v)} className="text-[10.5px] text-sky-300 hover:underline">
                {showDone ? '처리 끝난 경보 닫기' : `처리 끝난 경보 ${closed.length}건 보기`}
              </button>
            )}
            {showDone && closed.map((a) => <AlertCard key={a.id} a={a} by={by} />)}
          </div>

          <h3 className="mb-1 mt-3 text-[12px] font-semibold text-zinc-200">
            지휘 기록 <span className="font-normal text-[10px] text-zinc-500">시간·수명자·전달방법·지시내용 (SOP 103 2.14)</span>
          </h3>
          <table data-testid="command-log" className="w-full text-left text-[10.5px]">
            <thead className="text-zinc-500">
              <tr>
                <th className="py-0.5 pr-2 font-normal">시간</th>
                <th className="pr-2 font-normal">수명자</th>
                <th className="pr-2 font-normal">방법</th>
                <th className="pr-2 font-normal">지시내용</th>
                <th className="font-normal">확인</th>
              </tr>
            </thead>
            <tbody>
              {log.length === 0 && (
                <tr>
                  <td colSpan={5} className="py-1 text-zinc-600">
                    아직 전달한 지시가 없습니다.
                  </td>
                </tr>
              )}
              {log.map((a) => (
                <tr key={a.id} className="border-t border-zinc-900 align-top text-zinc-300">
                  <td className="py-0.5 pr-2 font-mono">{hhmmss(a.relayedAt)}</td>
                  <td className="pr-2">{a.kind === 'evacuate' ? '전 진입대원' : a.unit}</td>
                  <td className="pr-2">무전</td>
                  <td className="pr-2">{a.command}</td>
                  <td className={a.status === 'confirmed' ? 'text-emerald-300' : 'text-amber-300'}>
                    {a.status === 'confirmed' ? `복창 ${hhmmss(a.confirmedAt)}` : '대기'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>

        <section className="min-h-0">
          <h3 className="mb-1.5 flex items-center gap-1.5 text-[12px] font-semibold text-sky-300">
            <Video className="h-3.5 w-3.5" /> 현장 영상 <span className="font-normal text-zinc-500">(2초마다 갱신)</span>
          </h3>
          {feeds.length === 0 ? (
            <div className="rounded-sm border border-zinc-800 p-3 text-[11px] leading-relaxed text-zinc-500">
              연결된 영상이 없습니다. '카메라 연결'로 현장영상 담당 휴대폰을 연결하거나 '실시간 영상 시연'을 눌러 보세요.
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {feeds.map((f) => (
                <FeedCard key={f.id} f={f} tick={tick} />
              ))}
            </div>
          )}

          <h3 className="mb-1.5 mt-3 flex items-center justify-between gap-1.5 text-[12px] font-semibold text-violet-300">
            <span className="flex items-center gap-1.5">
              <Film className="h-3.5 w-3.5" /> 고프로 기록 판독 <span className="font-normal text-zinc-500">(대원이 나온 뒤 → 교대 진입조 브리핑)</span>
            </span>
            <button type="button" onClick={() => setShowUpload((v) => !v)} className="text-[10.5px] font-normal text-sky-300 hover:underline">
              {showUpload ? '닫기' : '영상 올리기'}
            </button>
          </h3>
          {showUpload && (
            <div className="mb-2 rounded-sm border border-zinc-800 bg-zinc-900/40 p-2">
              <ClipUploader compact />
            </div>
          )}
          <div className="space-y-1.5">
            {clips.length === 0 && !showUpload && (
              <div className="rounded-sm border border-zinc-800 p-3 text-[11px] text-zinc-500">
                아직 판독한 고프로 영상이 없습니다. 공기호흡기 교대 때 고프로 영상을 올리면 내부 상황을 시간순으로 정리해 다음 진입조 브리핑을 만듭니다.
              </div>
            )}
            {clips.map((c) => (
              <ClipCard key={c.id} c={c} />
            ))}
          </div>
        </section>
      </div>
    </div>
  );
}
