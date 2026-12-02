import * as React from 'react';
import {
  Flame,
  ShieldAlert,
  Users,
  Wind,
  Search,
  Copy,
  Send,
  Check,
  TriangleAlert,
  Eye,
  BookOpen,
  Box,
  Swords,
  LifeBuoy,
} from 'lucide-react';
import type { IncidentState } from '../lib/incident-engine';
import {
  briefingText,
  ENCLOSURE_LABEL,
  SIGN_LABELS,
  STAGE_LABEL,
  STRATEGY_LABEL,
  type CrewRisk,
  type EnclosureLevel,
  type FireStage,
  type RiskLevel,
  type SignId,
  type TacticItem,
} from '../lib/fire-tactics';
import { VictimSearchPanel } from './VictimSearchPanel';
import { VehicleArt } from './VehicleArt';
import type { Strategy } from '../lib/fire-tactics';

const RISK_STYLE: Record<RiskLevel, { box: string; badge: string; label: string }> = {
  high: { box: 'border-red-500/60 bg-red-500/10', badge: 'bg-red-600 text-white', label: '높음' },
  medium: { box: 'border-amber-500/50 bg-amber-500/5', badge: 'bg-amber-500 text-black', label: '중간' },
  low: { box: 'border-zinc-800 bg-zinc-900/40', badge: 'bg-zinc-700 text-zinc-200', label: '낮음' },
};

const TEAM_STYLE: Record<TacticItem['team'], string> = {
  진압: 'border-orange-500/50 text-orange-300',
  구조: 'border-sky-500/50 text-sky-300',
  공통: 'border-zinc-600 text-zinc-300',
};

function Basis({ items }: { items: string[] }) {
  return (
    <div className="mt-1 flex flex-wrap gap-1">
      {items.map((b) => (
        <span key={b} className="inline-flex items-center gap-0.5 rounded-xs border border-zinc-700 bg-zinc-950 px-1 py-px font-mono text-[9px] text-zinc-400">
          <BookOpen className="h-2.5 w-2.5" />
          {b}
        </span>
      ))}
    </div>
  );
}

function Card({ icon, title, value, sub, tone = 'zinc', testId }: { icon: React.ReactNode; title: string; value: string; sub?: string[]; tone?: 'red' | 'amber' | 'zinc' | 'sky'; testId?: string }) {
  const ring = { red: 'border-red-500/50', amber: 'border-amber-500/40', zinc: 'border-zinc-800', sky: 'border-sky-500/40' }[tone];
  return (
    <div data-testid={testId} className={`rounded-sm border ${ring} bg-zinc-900/60 p-2`}>
      <div className="flex items-center gap-1.5 text-[10px] font-medium text-zinc-400">
        {icon}
        {title}
      </div>
      <div className="mt-0.5 text-[13px] font-semibold leading-snug text-zinc-100">{value}</div>
      {sub && sub.length > 0 && (
        <ul className="mt-1 space-y-0.5 text-[10px] leading-snug text-zinc-400">
          {sub.slice(0, 4).map((s) => (
            <li key={s}>· {s}</li>
          ))}
        </ul>
      )}
    </div>
  );
}

function RiskCard({ r }: { r: CrewRisk }) {
  const st = RISK_STYLE[r.level];
  const high = r.level === 'high';
  return (
    <div data-testid="tactics-risk" data-level={r.level} className={`overflow-hidden rounded-sm border ${high ? 'border-2 border-black' : st.box}`}>
      {/* 높음은 도로 '주의' 표지처럼 노란 띠 + 검은 삼각형 */}
      <div className={`flex items-center justify-between gap-2 px-2 py-1 ${high ? 'bg-[#f5c518] text-black' : ''}`}>
        <span className={`flex items-center gap-1.5 text-[12.5px] font-bold ${high ? 'text-black' : 'text-zinc-100'}`}>
          {high && (
            <svg width="18" height="16" viewBox="0 0 18 16" aria-hidden="true">
              <path d="M9 1 L17 15 H1 Z" fill="#000" />
              <path d="M9 4.5 L14.3 13.6 H3.7 Z" fill="#f5c518" />
              <rect x="8.2" y="7" width="1.6" height="3.6" fill="#000" />
              <rect x="8.2" y="11.4" width="1.6" height="1.5" fill="#000" />
            </svg>
          )}
          {r.name}
        </span>
        <span className={`rounded-xs px-1.5 py-px text-[9.5px] font-bold ${high ? 'bg-black text-[#f5c518]' : st.badge}`}>위험 {st.label}</span>
      </div>
      <div className="px-2 pb-2">
        {r.observed.length > 0 && (
          <div className="mt-1 rounded-xs bg-red-600 px-1.5 py-0.5 text-[10.5px] font-bold text-white">현장 징후 보고: {r.observed.join(', ')}</div>
        )}
        <ul className="mt-1 space-y-0.5 text-[10px] leading-snug text-zinc-400">
          {r.why.map((w) => (
            <li key={w}>· {w}</li>
          ))}
        </ul>
        <div className="mt-1 text-[10px] text-zinc-300">
          <span className="font-semibold text-zinc-200">지켜볼 징후 </span>
          {r.watchFor.join(' · ')}
        </div>
        <ol className="mt-1 space-y-0.5 text-[10.5px] leading-snug text-zinc-200">
          {r.actions.map((a, i) => (
            <li key={a}>
              {i + 1}. {a}
            </li>
          ))}
        </ol>
        <Basis items={r.basis} />
      </div>
    </div>
  );
}

const STRATEGY_ORDER: Strategy[] = ['offensive', 'offensive_defense', 'defensive_offense', 'defensive'];

/** 전략 4단계 눈금 — 지금 전략을 빨간 칸으로 */
function StrategyGauge({ value }: { value: Strategy }) {
  return (
    <div className="flex overflow-hidden rounded-sm border border-zinc-700" role="img" aria-label={`전략 ${STRATEGY_LABEL[value]}`}>
      {STRATEGY_ORDER.map((k) => (
        <span
          key={k}
          className={`px-2 py-1 text-[11px] font-bold ${k === value ? 'bg-red-600 text-white' : 'bg-zinc-900 text-zinc-500'}`}
        >
          {STRATEGY_LABEL[k]}
        </span>
      ))}
    </div>
  );
}

function TacticRow({ t, n }: { t: TacticItem; n: number }) {
  return (
    <div data-testid="tactics-item" className="rounded-sm border border-zinc-800 bg-zinc-900/50 p-2">
      <div className="flex items-start gap-2">
        <span
          className={`mt-px flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[10px] font-bold ${
            t.priority === 1 ? 'bg-red-600 text-white' : t.priority === 2 ? 'bg-zinc-700 text-zinc-100' : 'bg-zinc-800 text-zinc-400'
          }`}
        >
          {n}
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[12px] font-semibold text-zinc-100">{t.title}</span>
            <span className={`rounded-xs border px-1 py-px text-[9px] ${TEAM_STYLE[t.team]}`}>{t.team}</span>
            {t.priority === 1 && <span className="text-[9px] font-semibold text-red-400">우선</span>}
          </div>
          <p className="mt-0.5 text-[10.5px] leading-snug text-zinc-300">{t.detail}</p>
          <Basis items={t.basis} />
        </div>
      </div>
    </div>
  );
}

export function TacticsWorkspace({ incident, reporter }: { incident: IncidentState; reporter?: string }) {
  const a = incident.tactics;
  const obs = incident.tacticsObservations;
  const [nw, setNw] = React.useState<{ configured: boolean; missing: string[] } | null>(null);
  const [copied, setCopied] = React.useState(false);
  const [sending, setSending] = React.useState<'idle' | 'sending' | 'sent' | 'error'>('idle');
  const [sendMsg, setSendMsg] = React.useState('');
  const [showText, setShowText] = React.useState(false);

  React.useEffect(() => {
    fetch('/api/naverworks/status')
      .then((r) => r.json())
      .then(setNw)
      .catch(() => setNw(null));
  }, []);

  const text = React.useMemo(() => (a ? briefingText(a, {}, incident.victimSearch) : ''), [a, incident.victimSearch]);

  const post = React.useCallback(
    (patch: Record<string, unknown>) =>
      fetch('/api/incident/tactics-observation', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...patch, reportedBy: reporter }),
      }).catch(() => undefined),
    [reporter]
  );

  const toggleSign = (id: SignId) => {
    const cur = new Set(obs?.signs ?? []);
    if (cur.has(id)) cur.delete(id);
    else cur.add(id);
    void post({ signs: [...cur] });
  };

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const send = async () => {
    setSending('sending');
    try {
      const r = await fetch('/api/naverworks/send-briefing', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text }),
      });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || '전송 실패');
      setSending('sent');
      setSendMsg(`지휘관 메시지방에 ${j.messages}건 보냈습니다`);
    } catch (e) {
      setSending('error');
      setSendMsg(e instanceof Error ? e.message : '전송 실패');
    }
  };

  if (!a) {
    return (
      <div className="flex h-full items-center justify-center p-6 text-center text-sm text-zinc-400" data-testid="tactics-empty">
        화재 위치·성상 정보가 들어오면 진압 전술과 대원 위험요인을 분석합니다.
      </div>
    );
  }

  const suppression = a.tactics.filter((t) => t.team !== '구조');
  const observed = new Set(obs?.signs ?? []);
  const autoSigns = a.observedSigns.filter((s) => !observed.has(s));
  const highRisks = a.crewRisks.filter((r) => r.level === 'high').length;

  return (
    <div data-testid="tactics-workspace" className="h-full overflow-y-auto bg-zinc-950 p-3 text-zinc-200">
      {/* 머리: 위치·전략·전달 */}
      <div className="flex flex-wrap items-start justify-between gap-2 border-b border-zinc-800 pb-2">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <Swords className="h-4 w-4 text-red-500" />
            <h2 className="text-sm font-semibold text-zinc-100">진압 전술 · 구조대 위험요인</h2>
            <span className="text-[10px] text-zinc-500">
              {new Date(a.generatedAt).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit', hour12: false })} 분석
            </span>
          </div>
          <div className="mt-0.5 text-[11px] text-zinc-400">{a.location}</div>
          <div className="mt-1.5 flex flex-wrap items-center gap-2">
            <span data-testid="tactics-strategy" className="sr-only">
              전략: {STRATEGY_LABEL[a.strategy.value]}
            </span>
            <StrategyGauge value={a.strategy.value} />
            <span className="text-[10.5px] text-zinc-300">{a.strategy.label.split(' — ')[1]}</span>
            <span className="font-mono text-[9px] text-zinc-500">{a.strategy.basis}</span>
            {highRisks > 0 && (
              <span className="rounded-sm bg-red-600 px-1.5 py-0.5 text-[10px] font-bold text-white">위험 높음 {highRisks}건</span>
            )}
          </div>
        </div>
        <div className="flex flex-col items-end gap-1">
          <div className="flex gap-1.5">
            <button
              type="button"
              onClick={copy}
              data-testid="tactics-copy"
              className="inline-flex items-center gap-1 rounded-sm border border-zinc-700 bg-zinc-900 px-2 py-1 text-[11px] font-medium text-zinc-100 hover:bg-zinc-800"
            >
              {copied ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
              {copied ? '복사됨 — 네이버웍스에 붙여넣기' : '브리핑 복사'}
            </button>
            <button
              type="button"
              onClick={send}
              disabled={!nw?.configured || sending === 'sending'}
              data-testid="tactics-naverworks"
              title={nw?.configured ? '지휘관 메시지방으로 보내기' : '기관 네이버웍스 관리자가 Bot을 연동하면 바로 보낼 수 있습니다'}
              className="inline-flex items-center gap-1 rounded-sm bg-[#00c73c] px-2 py-1 text-[11px] font-semibold text-white disabled:cursor-not-allowed disabled:opacity-40"
            >
              <Send className="h-3.5 w-3.5" />
              {sending === 'sending' ? '보내는 중…' : '네이버웍스로 보내기'}
            </button>
          </div>
          <div className="text-right text-[9.5px] text-zinc-500" data-testid="tactics-nw-status">
            {sending !== 'idle' && sending !== 'sending' ? (
              <span className={sending === 'sent' ? 'text-emerald-300' : 'text-red-300'}>{sendMsg}</span>
            ) : nw?.configured ? (
              '네이버웍스 Bot 연동됨'
            ) : (
              '네이버웍스 Bot 미연동 — 복사해서 메시지방에 붙여넣기'
            )}
          </div>
          <button type="button" onClick={() => setShowText((v) => !v)} className="text-[10px] text-sky-300 hover:underline">
            {showText ? '보낼 글 닫기' : '보낼 글 미리보기'}
          </button>
        </div>
      </div>

      {showText && (
        <pre data-testid="tactics-text" className="mt-2 max-h-64 overflow-auto whitespace-pre-wrap rounded-sm border border-zinc-800 bg-zinc-900 p-2 text-[10.5px] leading-relaxed text-zinc-200">
          {text}
        </pre>
      )}

      {/* 상황 판단 카드 */}
      <div className="mt-2 grid grid-cols-2 gap-2 lg:grid-cols-4">
        <Card
          testId="tactics-stage"
          icon={<Flame className="h-3 w-3 text-orange-400" />}
          title={`화재 성상${a.stage.source === 'field' ? ' · 현장 판단' : ' · 추정'}`}
          value={a.stage.label}
          sub={a.stage.reasons}
          tone={a.stage.value === 'smoldering' || a.stage.value === 'growth' ? 'red' : 'amber'}
        />
        <Card
          testId="tactics-enclosure"
          icon={<Box className="h-3 w-3 text-zinc-300" />}
          title={`건물 밀폐도${a.enclosure.source === 'field' ? ' · 현장 판단' : ' · 추정'}`}
          value={a.enclosure.label}
          sub={a.enclosure.reasons}
          tone={a.enclosure.value === 'sealed' ? 'red' : a.enclosure.value === 'partial' ? 'amber' : 'zinc'}
        />
        <Card
          testId="tactics-victims"
          icon={<Users className="h-3 w-3 text-sky-300" />}
          title="구조대상자"
          value={`${a.victims.count}명${a.victims.unknownLocation ? ` · 위치 미상 ${a.victims.unknownLocation}명` : ''}`}
          sub={a.victims.notes}
          tone={a.victims.count > 0 ? 'sky' : 'zinc'}
        />
        <Card
          icon={<Flame className="h-3 w-3 text-amber-300" />}
          title={`내부 가연물 · ${a.fuelLoad}`}
          value={a.fuels.slice(0, 4).map((f) => f.label).join(', ') || '정보 없음'}
          sub={[`예상 유독가스: ${a.toxicGases.join(', ')}`, ...a.fuels.filter((f) => f.note).slice(0, 3).map((f) => `${f.label}: ${f.note}`)]}
          tone={a.fuelLoad === '높음' ? 'amber' : 'zinc'}
        />
      </div>
      <div className="mt-2 grid grid-cols-1 gap-2 md:grid-cols-2">
        <Card icon={<Search className="h-3 w-3 text-zinc-300" />} title="추정 발화 원인 (진압 판단용)" value={a.cause.summary} sub={[...a.cause.reasons, a.cause.caution]} />
        <Card icon={<Wind className="h-3 w-3 text-sky-300" />} title="날씨" value={a.weather.summary} sub={a.weather.notes} />
      </div>

      <VictimSearchPanel incident={incident} />

      {/* 진압대 권고 | 구조대 위험요인 */}
      <div className="mt-3 grid grid-cols-1 gap-3 xl:grid-cols-2">
        <section>
          <h3 className="mb-1.5 flex items-center gap-1.5 border-b-2 border-red-600 pb-1 text-[12.5px] font-bold text-zinc-100">
            <VehicleArt kind="pump" width={44} /> 진압대 권고 기법 <span className="font-normal text-zinc-500">(우선순위 순)</span>
          </h3>
          <div className="space-y-1.5">
            {suppression.map((t, i) => (
              <TacticRow key={t.id} t={t} n={i + 1} />
            ))}
          </div>
        </section>
        <section>
          <h3 className="mb-1.5 flex items-center gap-1.5 border-b-2 border-[#f28c1e] pb-1 text-[12.5px] font-bold text-zinc-100">
            <VehicleArt kind="rescue" width={44} /> 구조대 작전 중 위험요인 <span className="font-normal text-zinc-500">(SOP 210 특수현상 등)</span>
          </h3>
          <div className="space-y-1.5">
            {a.crewRisks.map((r) => (
              <RiskCard key={r.id} r={r} />
            ))}
          </div>
        </section>
      </div>

      {/* 현장 징후 보고 */}
      <section data-testid="tactics-signs" className="mt-3 rounded-sm border border-zinc-800 bg-zinc-900/40 p-2">
        <h3 className="flex items-center gap-1.5 text-[12px] font-semibold text-zinc-100">
          <Eye className="h-3.5 w-3.5 text-red-300" /> 현장 위험 징후 보고
          <span className="font-normal text-[10px] text-zinc-500">누르면 바로 다시 분석되고 사건 기록에 남습니다</span>
        </h3>
        <div className="mt-1.5 flex flex-wrap gap-1.5">
          {(Object.keys(SIGN_LABELS) as SignId[]).map((id) => {
            const on = observed.has(id);
            const auto = autoSigns.includes(id);
            return (
              <button
                key={id}
                type="button"
                data-testid={`sign-${id}`}
                onClick={() => toggleSign(id)}
                className={`rounded-sm border px-2 py-1 text-[10.5px] ${
                  on
                    ? 'border-red-500 bg-red-600/30 font-semibold text-red-100'
                    : auto
                      ? 'border-amber-500/60 bg-amber-500/10 text-amber-200'
                      : 'border-zinc-700 bg-zinc-950 text-zinc-300 hover:bg-zinc-800'
                }`}
                title={auto ? '현장 보고 글에서 자동으로 찾은 징후' : undefined}
              >
                {on ? '✓ ' : auto ? '보고됨 · ' : ''}
                {SIGN_LABELS[id]}
              </button>
            );
          })}
        </div>
        <div className="mt-2 flex flex-wrap items-center gap-3 text-[11px] text-zinc-300">
          <label className="flex items-center gap-1">
            밀폐도
            <select
              data-testid="obs-enclosure"
              value={obs?.enclosure ?? ''}
              onChange={(e) => void post({ enclosure: e.target.value || null })}
              className="rounded-xs border border-zinc-700 bg-zinc-950 px-1 py-0.5 text-[11px]"
            >
              <option value="">자동 추정</option>
              {(Object.keys(ENCLOSURE_LABEL) as EnclosureLevel[]).map((k) => (
                <option key={k} value={k}>
                  {ENCLOSURE_LABEL[k]}
                </option>
              ))}
            </select>
          </label>
          <label className="flex items-center gap-1">
            화재 단계
            <select
              data-testid="obs-stage"
              value={obs?.stage ?? ''}
              onChange={(e) => void post({ stage: e.target.value || null })}
              className="rounded-xs border border-zinc-700 bg-zinc-950 px-1 py-0.5 text-[11px]"
            >
              <option value="">자동 추정</option>
              {(Object.keys(STAGE_LABEL) as FireStage[]).map((k) => (
                <option key={k} value={k}>
                  {STAGE_LABEL[k]}
                </option>
              ))}
            </select>
          </label>
          <label className="flex items-center gap-1">
            구조대상자
            <input
              data-testid="obs-victims"
              type="number"
              min={0}
              placeholder={String(a.victims.count)}
              defaultValue={obs?.victims ?? ''}
              onBlur={(e) => {
                const v = e.target.value.trim();
                void post({ victims: v === '' ? null : Math.max(0, Math.round(Number(v))) });
              }}
              className="w-14 rounded-xs border border-zinc-700 bg-zinc-950 px-1 py-0.5 text-[11px]"
            />
            명
          </label>
          {obs?.updatedAt && (
            <span className="text-[10px] text-zinc-500">
              마지막 보고 {obs.reportedBy} · {new Date(obs.updatedAt).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit', hour12: false })}
            </span>
          )}
        </div>
      </section>

      <div className="mt-3 flex items-start gap-1.5 border-t border-zinc-800 pt-2 text-[10px] leading-snug text-zinc-500">
        <ShieldAlert className="mt-px h-3 w-3 shrink-0" />
        <span>
          소방청 재난현장 표준작전절차(SOP)에 근거한 AI 보조 판단입니다. 최종 결정은 현장지휘관이 합니다.
          {a.assumptions.length > 0 && ` 가정: ${a.assumptions.join(' ')}`}
        </span>
      </div>
    </div>
  );
}
