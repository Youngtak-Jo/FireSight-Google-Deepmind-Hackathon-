import * as React from 'react';
import {
  CheckCircle2,
  Clock,
  Copy,
  Radio,
  RotateCcw,
  ShieldAlert,
  TrafficCone,
  Footprints,
  Droplets,
  ArrowDownUp,
  BookOpen,
  Ban,
} from 'lucide-react';
import type { IncidentState } from '../lib/incident-engine';
import type { ArrivalGuide, GuideItem } from '../lib/arrival-placement';
import { STAGING_AREA_ID } from '../lib/arrival-placement';
import { VEHICLE_SPECS } from '../lib/vehicle-placement';
import { VehicleArt } from './VehicleArt';

const SIDE_KO: Record<string, string> = { north: '북측', east: '동측', south: '남측', west: '서측' };

function etaText(i: GuideItem): string {
  if (i.status !== 'en_route') return i.arrivedAt ? new Date(i.arrivedAt).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' }) : '';
  return i.etaSeconds ? `약 ${Math.max(1, Math.round(i.etaSeconds / 60))}분` : '도착 시간 미상';
}

const STATUS_STYLE: Record<GuideItem['status'], string> = {
  en_route: 'border-zinc-600 bg-zinc-800 text-zinc-300',
  arrived: 'border-amber-500/60 bg-amber-500/15 text-amber-300',
  placed: 'border-emerald-500/60 bg-emerald-500/15 text-emerald-300',
};
const STATUS_KO: Record<GuideItem['status'], string> = { en_route: '오는 중', arrived: '도착 · 배치 중', placed: '배치 완료' };

async function postArrival(body: Record<string, unknown>): Promise<string | null> {
  try {
    const r = await fetch('/api/placement/arrival', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!r.ok) {
      const j = await r.json().catch(() => ({}));
      return j.error || `HTTP ${r.status}`;
    }
    return null;
  } catch {
    return '서버에 연결하지 못했습니다';
  }
}

/** 차량 1대 안내 카드 */
function GuideCard({
  item,
  isNext,
  selected,
  onSelect,
  slotOptions,
}: {
  item: GuideItem;
  isNext: boolean;
  selected: boolean;
  onSelect: () => void;
  slotOptions: Array<{ id: string; label: string }>;
}) {
  const [busy, setBusy] = React.useState(false);
  const [err, setErr] = React.useState<string | null>(null);
  const [copied, setCopied] = React.useState(false);
  const act = async (body: Record<string, unknown>) => {
    setBusy(true);
    setErr(await postArrival({ callSign: item.callSign, ...body }));
    setBusy(false);
  };
  const first = item.tag === '선착대';
  return (
    <div
      data-testid="guide-card"
      data-callsign={item.callSign}
      onClick={onSelect}
      className={`cursor-pointer rounded-md border p-2.5 transition ${
        selected
          ? 'border-red-500 bg-red-950/20 shadow-md'
          : isNext
            ? 'border-amber-500/70 bg-zinc-900'
            : 'border-zinc-800 bg-zinc-900/80 hover:border-zinc-600'
      } ${item.status === 'placed' ? 'opacity-80' : ''}`}
    >
      <div className="flex items-center gap-2">
        <span
          className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full font-mono text-xs font-bold ${
            first ? 'bg-red-600 text-white' : 'bg-zinc-700 text-zinc-100'
          }`}
        >
          {item.order}
        </span>
        <VehicleArt kind={item.kind} width={46} className="shrink-0" />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-sm font-bold text-zinc-100">{item.callSign}</span>
            <span
              data-testid="guide-tag"
              className={`rounded-xs px-1.5 py-0.5 text-[10px] font-bold ${
                first ? 'bg-red-600 text-white' : 'border border-zinc-600 text-zinc-300'
              }`}
            >
              {item.tag}
            </span>
            <span className={`rounded-xs border px-1.5 py-0.5 text-[10px] font-semibold ${STATUS_STYLE[item.status]}`}>
              {STATUS_KO[item.status]}
            </span>
            {item.autoArrived && item.status !== 'en_route' && (
              <span
                data-testid="guide-auto"
                className="rounded-xs border border-sky-500/60 bg-sky-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-sky-300"
                title="MDT 단말기 위치로 자동 감지한 도착"
              >
                위치 자동
              </span>
            )}
            {isNext && item.status === 'en_route' && (
              <span className="rounded-xs bg-amber-500 px-1.5 py-0.5 text-[10px] font-bold text-black">다음 도착</span>
            )}
            <span className="ml-auto inline-flex items-center gap-0.5 font-mono text-[11px] text-zinc-400">
              <Clock className="h-3 w-3" />
              {etaText(item)}
            </span>
          </div>
          <div className="text-[11px] text-zinc-400">{item.dutyLabel}</div>
        </div>
      </div>

      <div className="mt-1.5 rounded-sm border-l-4 border-red-500 bg-zinc-950/60 px-2 py-1">
        <div className="text-[13px] font-bold text-zinc-100" data-testid="guide-slot">
          → {item.slotLabel}
        </div>
        <div className="text-[12px] text-zinc-200">{item.position}</div>
      </div>

      <div className="mt-1 space-y-0.5 text-[11px]">
        <div className={item.newClosure ? 'text-amber-200' : 'text-emerald-300'}>
          <TrafficCone className="mr-1 inline h-3 w-3" />
          {item.traffic}
        </div>
        {item.keepClear.length > 0 && (
          <div className="text-zinc-300">
            <Ban className="mr-1 inline h-3 w-3 text-red-400" />
            비울 곳: {item.keepClear.join(' · ')}
          </div>
        )}
        {item.hydrant && (
          <div className="text-sky-300">
            <Droplets className="mr-1 inline h-3 w-3" />
            {item.hydrant.kind} 소화전 {item.hydrant.distanceM}m · 호스 약 {item.hydrant.hoses}본
          </div>
        )}
        {item.cautions.slice(0, 2).map((c) => (
          <div key={c} className="text-amber-200">
            <ShieldAlert className="mr-1 inline h-3 w-3 text-amber-400" />
            {c}
          </div>
        ))}
        {selected && item.reasons.length > 0 && (
          <div className="text-zinc-400">이 자리를 고른 이유: {item.reasons.join(' · ')}</div>
        )}
        {selected && <div className="text-zinc-500">지령 임무: {item.role}</div>}
      </div>

      <div className="mt-1.5 flex flex-wrap items-center gap-1" onClick={(e) => e.stopPropagation()}>
        {item.status === 'en_route' && (
          <button
            type="button"
            disabled={busy}
            data-testid="guide-arrive"
            onClick={() => void act({ action: 'arrive' })}
            className="inline-flex items-center gap-1 rounded-sm bg-red-600 px-2.5 py-1 text-xs font-bold text-white hover:bg-red-500 disabled:opacity-50"
          >
            현장 도착
          </button>
        )}
        {item.status === 'arrived' && (
          <button
            type="button"
            disabled={busy}
            data-testid="guide-place"
            onClick={() => void act({ action: 'place' })}
            className="inline-flex items-center gap-1 rounded-sm bg-emerald-600 px-2.5 py-1 text-xs font-bold text-white hover:bg-emerald-500 disabled:opacity-50"
          >
            <CheckCircle2 className="h-3.5 w-3.5" />
            안내대로 배치 완료
          </button>
        )}
        {item.status !== 'en_route' && (
          <select
            aria-label="다른 자리에 세움"
            disabled={busy}
            value=""
            onChange={(e) => e.target.value && void act({ action: 'place', slotId: e.target.value })}
            className="rounded-sm border border-zinc-700 bg-zinc-900 px-1.5 py-1 text-xs text-zinc-200"
          >
            <option value="">다른 자리에 세움…</option>
            {slotOptions
              .filter((o) => o.id !== item.slotId)
              .map((o) => (
                <option key={o.id} value={o.id}>
                  {o.label}
                </option>
              ))}
          </select>
        )}
        <button
          type="button"
          disabled={busy}
          data-testid="guide-share"
          onClick={() => void act({ action: 'share' })}
          className="inline-flex items-center gap-1 rounded-sm border border-zinc-700 bg-zinc-800 px-2 py-1 text-xs font-medium text-zinc-200 hover:bg-zinc-700"
          title="무전 안내 문안을 공유 사건 기록에 올려 모든 대원 화면에 보여 줍니다"
        >
          <Radio className="h-3.5 w-3.5 text-red-400" />
          무전 안내 공유
        </button>
        <button
          type="button"
          onClick={() => {
            void navigator.clipboard?.writeText(item.radio).then(() => {
              setCopied(true);
              setTimeout(() => setCopied(false), 1500);
            });
          }}
          className="inline-flex items-center gap-1 rounded-sm border border-zinc-700 bg-zinc-800 px-2 py-1 text-xs text-zinc-300 hover:bg-zinc-700"
        >
          <Copy className="h-3.5 w-3.5" />
          {copied ? '복사됨' : '문안 복사'}
        </button>
        {item.status !== 'en_route' && (
          <button
            type="button"
            disabled={busy}
            onClick={() => void act({ action: 'undo' })}
            className="inline-flex items-center gap-1 rounded-sm px-1.5 py-1 text-[11px] text-zinc-500 hover:text-zinc-300"
            title="도착 기록 지우기"
          >
            <RotateCcw className="h-3 w-3" />
            되돌리기
          </button>
        )}
      </div>
      {selected && (
        <div className="mt-1.5 rounded-sm bg-zinc-950/70 px-2 py-1 font-mono text-[11px] text-zinc-300" data-testid="guide-radio">
          📻 {item.radio}
        </div>
      )}
      {err && <div className="mt-1 text-[11px] text-red-400">{err}</div>}
    </div>
  );
}

/** 연석 배치도: 자리마다 연석 길이를 비율대로 그리고, 차를 옆모습으로 줄 세운다 (왼쪽 = 진입구 쪽) */
function CurbDiagram({
  guide,
  incident,
  selected,
  onSelect,
}: {
  guide: ArrivalGuide;
  incident: IncidentState;
  selected: string | null;
  onSelect: (callSign: string) => void;
}) {
  const sites = new Map(incident.scene.stagingCandidates.map((s) => [s.id, s]));
  const bySlot = new Map<string, GuideItem[]>();
  for (const i of guide.items) {
    if (!i.slotId) continue;
    bySlot.set(i.slotId, [...(bySlot.get(i.slotId) ?? []), i]);
  }
  const rows = guide.slots.map((s) => {
    const items = bySlot.get(s.slotId) ?? [];
    // 비워 둔 진입구 정면 자리(구조대)는 맨 앞에
    const sorted = [...items].sort((a, b) => {
      const fa = /비워 둔 진입구 정면/.test(a.position) ? 0 : 1;
      const fb = /비워 둔 진입구 정면/.test(b.position) ? 0 : 1;
      return fa - fb || a.order - b.order;
    });
    const stg = sites.get(s.slotId);
    return { s, items: sorted, site: stg?.site };
  });
  const maxCurb = Math.max(40, ...rows.map((r) => r.s.curbLengthM));
  const W = 100; // %

  return (
    <div className="space-y-2.5" data-testid="curb-diagram">
      {rows.map(({ s, items, site }) => {
        const pct = (m: number) => (m / maxCurb) * W;
        let x = 0;
        return (
          <div key={s.slotId} className="rounded-md border border-zinc-800 bg-zinc-900/70 p-2">
            <div className="flex flex-wrap items-baseline gap-x-2 text-[12px]">
              <span className="font-bold text-zinc-100">{s.label}</span>
              <span className="text-zinc-400">
                {s.roadName}
                {site ? ` · ${SIDE_KO[site.side] ?? ''} · 진입구까지 ${site.toEntranceM}m` : s.slotId === STAGING_AREA_ID ? ' · 진입구에서 떨어진 대기 자리' : ''}
              </span>
              <span className="ml-auto font-mono text-[11px] text-zinc-400">
                연석 {s.usedM}/{s.curbLengthM}m
              </span>
            </div>
            <div className="relative mt-1.5 h-[74px]">
              {/* 연석 */}
              <div
                className="absolute bottom-2 left-0 h-1.5 rounded-full bg-zinc-600"
                style={{ width: `${pct(s.curbLengthM)}%` }}
              />
              <div className="absolute bottom-0 left-0 text-[9px] font-semibold text-red-400">◀ 진입구 쪽</div>
              {items.map((i) => {
                const len = VEHICLE_SPECS[i.kind].lengthM;
                const left = x;
                x += len + 1.5;
                const enRoute = i.status === 'en_route';
                return (
                  <button
                    key={i.callSign}
                    type="button"
                    onClick={() => onSelect(i.callSign)}
                    title={`${i.order}. ${i.callSign} — ${i.position}`}
                    className={`absolute bottom-3 flex flex-col items-center rounded-sm ${
                      selected === i.callSign ? 'ring-2 ring-red-500' : ''
                    } ${enRoute ? 'opacity-45' : ''}`}
                    style={{ left: `${pct(left)}%`, width: `${pct(len)}%`, minWidth: 40 }}
                  >
                    <span
                      className={`mb-0.5 whitespace-nowrap rounded-xs px-1 font-mono text-[10px] font-bold leading-tight ${
                        i.tag === '선착대'
                          ? 'bg-red-600 text-white'
                          : i.status === 'placed'
                            ? 'bg-emerald-600 text-white'
                            : i.status === 'arrived'
                              ? 'bg-amber-500 text-black'
                              : 'border border-dashed border-zinc-500 text-zinc-300'
                      }`}
                    >
                      {i.order} {i.callSign}
                    </span>
                    <VehicleArt kind={i.kind} width={80} className="h-auto w-full" />
                  </button>
                );
              })}
            </div>
            <div className="mt-0.5 flex flex-wrap gap-x-3 text-[11px]">
              <span className={s.trafficImpact === '높음' ? 'text-red-300' : s.trafficImpact === '보통' ? 'text-amber-200' : 'text-emerald-300'}>
                <TrafficCone className="mr-0.5 inline h-3 w-3" />
                {s.trafficControl}
              </span>
              {s.keepsPassage === false && <span className="text-amber-200">이 자리 뒤로 차량 진입 불가</span>}
              {site && !site.road.sidewalk && !site.road.insideCordon && (
                <span className="text-amber-200">
                  <Footprints className="mr-0.5 inline h-3 w-3" />
                  보도 없음 — 보행자 우회 안내
                </span>
              )}
            </div>
          </div>
        );
      })}
      <div className="flex flex-wrap gap-2 text-[10px] text-zinc-400">
        <span><span className="mr-1 inline-block h-2 w-3 rounded-xs bg-red-600 align-middle" />선착대</span>
        <span><span className="mr-1 inline-block h-2 w-3 rounded-xs bg-amber-500 align-middle" />도착·배치 중</span>
        <span><span className="mr-1 inline-block h-2 w-3 rounded-xs bg-emerald-600 align-middle" />배치 완료</span>
        <span><span className="mr-1 inline-block h-2 w-3 rounded-xs border border-dashed border-zinc-500 align-middle" />오는 중 (흐리게)</span>
        <span>차 길이는 일반 제원 기준 비율</span>
      </div>
    </div>
  );
}

export function PlacementGuideWorkspace({ incident }: { incident: IncidentState }) {
  const g = incident.arrivalGuide;
  const [selected, setSelected] = React.useState<string | null>(null);
  const [resetting, setResetting] = React.useState(false);

  if (!g || !g.items.length) {
    return (
      <div className="flex h-full items-center justify-center p-6 text-center text-sm text-zinc-400" data-testid="placement-guide-empty">
        출동 차량이 정해지면 도착 순서대로 차량 배치 안내가 나옵니다.
        <br />
        (출동 지령 → 선착대·후착대 자리 · 비울 곳 · 시민 통행 영향 · 무전 문안)
      </div>
    );
  }
  const first = g.items[0];
  const next = g.items.find((i) => i.callSign === g.nextUp);
  const arrivedCount = g.items.filter((i) => i.status !== 'en_route').length;
  const slotOptions = [
    ...incident.scene.stagingCandidates.map((s) => ({ id: s.id, label: s.label.split('—')[0].trim() })),
    { id: STAGING_AREA_ID, label: '자원대기소' },
  ];

  return (
    <div className="flex h-full flex-col overflow-hidden" data-testid="placement-guide">
      {/* 요약 띠 */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-b border-zinc-800 bg-zinc-950 px-3 py-2">
        <div className="flex items-center gap-2">
          <VehicleArt kind={first.kind} width={52} />
          <div>
            <div className="text-[10px] font-bold text-red-400">{g.firstDueArrived ? '선착대 (도착)' : '선착 예정'}</div>
            <div className="text-sm font-black text-zinc-100" data-testid="guide-first-due">
              {first.callSign} <span className="font-medium text-zinc-400">→ {first.slotLabel}</span>
            </div>
          </div>
        </div>
        {next && (
          <div className="rounded-sm border border-amber-500/50 bg-amber-500/10 px-2 py-1 text-xs">
            <span className="font-bold text-amber-300">다음 도착</span>{' '}
            <span className="font-semibold text-zinc-100">{next.callSign}</span>{' '}
            <span className="text-zinc-300">→ {next.slotLabel}</span>
          </div>
        )}
        <div className="text-xs text-zinc-400">
          도착 <span className="font-bold text-zinc-100">{arrivedCount}</span> / {g.items.length}대
        </div>
        <div className="text-xs text-zinc-400" data-testid="guide-citizen-count">
          <TrafficCone className="mr-0.5 inline h-3.5 w-3.5 text-amber-400" />
          통제 구간 {g.citizen.newClosures}곳 · 도로 {g.citizen.roadsAffected}개
        </div>
        <button
          type="button"
          disabled={resetting || arrivedCount === 0}
          onClick={async () => {
            setResetting(true);
            await postArrival({ action: 'reset' });
            setResetting(false);
          }}
          className="ml-auto inline-flex items-center gap-1 rounded-sm border border-zinc-700 px-2 py-1 text-[11px] text-zinc-400 hover:text-zinc-200 disabled:opacity-40"
        >
          <RotateCcw className="h-3 w-3" />
          도착 기록 모두 지우기
        </button>
      </div>

      <div className="flex min-h-0 flex-1 flex-col md:flex-row">
        {/* 도착 순서 목록 */}
        <div className="min-h-0 flex-1 space-y-1.5 overflow-y-auto p-2 md:max-w-[46%]">
          <div className="flex items-center gap-1 px-0.5 text-[11px] font-semibold text-zinc-400">
            <ArrowDownUp className="h-3.5 w-3.5" />
            도착 순서 (도착한 차 → 오는 중인 차는 출동 단계·도착 예상 순)
          </div>
          {g.items.map((i) => (
            <GuideCard
              key={i.callSign}
              item={i}
              isNext={i.callSign === g.nextUp}
              selected={selected === i.callSign}
              onSelect={() => setSelected(selected === i.callSign ? null : i.callSign)}
              slotOptions={slotOptions}
            />
          ))}
        </div>

        {/* 연석 배치도 + 시민 통행 + 기준 */}
        <div className="min-h-0 flex-1 space-y-2 overflow-y-auto border-l border-zinc-800 p-2">
          <div className="text-[12px] font-bold text-zinc-200">연석 배치도 — 자리별로 어떤 차가 몇 번째에 서는지</div>
          {g.missingRoadInfo && (
            <div className="rounded-sm border border-amber-500/50 bg-amber-500/10 px-2 py-1 text-[11px] text-amber-200">
              도로 정보가 없는 자리가 있습니다 — 선착대가 도로 폭·차로 수를 무전으로 알려 주면 지도 탭에서 고칠 수 있습니다.
            </div>
          )}
          <CurbDiagram guide={g} incident={incident} selected={selected} onSelect={setSelected} />

          <div className="rounded-md border border-zinc-800 bg-zinc-900/70 p-2 text-[12px]" data-testid="guide-citizen">
            <div className="mb-1 font-bold text-zinc-100">
              <TrafficCone className="mr-1 inline h-4 w-4 text-amber-400" />
              시민 통행 영향
            </div>
            <ul className="space-y-0.5 text-zinc-300">
              {g.citizen.lines.map((l) => (
                <li key={l}>· {l}</li>
              ))}
            </ul>
            <div className="mt-1 text-[11px] text-zinc-400">
              후착대는 새 도로를 막기보다 이미 통제한 구간에 이어 세우도록 안내합니다. 버스정류장·횡단보도·교차로 안쪽은 비웁니다.
            </div>
          </div>

          <div className="rounded-md border border-zinc-800 bg-zinc-900/70 p-2 text-[11px] text-zinc-400">
            <div className="mb-0.5 font-bold text-zinc-200">
              <BookOpen className="mr-1 inline h-3.5 w-3.5" />
              자리를 고르는 순서
            </div>
            <ol className="list-decimal space-y-0.5 pl-4">
              <li>들어갈 수 있는가 — 연석 길이, 회전 진입(차종별 제원), 구조대 자리 비우기</li>
              <li>
                <b className="text-zinc-200">활동에 유리한가 (최우선)</b> — 공격·구조는 진입구 가까이, 급수는 펌프차 옆·소화전, 구급은 의료소·출구
                확보, 지휘·RIT는 지휘소, 대기 차량은 진입구 앞을 비움 + 배기측·바람 아래·붕괴 범위 피함
              </li>
              <li>
                <b className="text-zinc-200">시민 통행 부담이 적은가</b> — 이미 통제한 구간에 모아 세우기, 큰길은 바깥 차로만, 다른 차가 지나갈 3m
              </li>
              <li>지령 때 정한 위치를 같은 조건이면 존중</li>
            </ol>
            <div className="mt-1">근거: {g.basis.join(' · ')}. 도로 폭·연석 길이는 지도 추정값이며 최종 판단은 현장지휘관.</div>
          </div>
        </div>
      </div>
    </div>
  );
}
