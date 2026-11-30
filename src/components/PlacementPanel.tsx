import * as React from 'react';
import { Droplets, TrafficCone, Footprints, ShieldAlert, CheckCircle2, Ruler, BookOpen, CornerDownRight } from 'lucide-react';
import type { StagingCandidate } from '../lib/incident-engine';
import type { PlacementAssessment, Verdict } from '../lib/vehicle-placement';

export type StagingSitePatch = {
  widthM?: number | null;
  lanesEachWay?: number;
  sidewalk?: boolean;
  turnaround?: boolean;
  curbLengthM?: number;
  overheadWires?: boolean;
  parkedOneSide?: boolean;
  approachFromWidthM?: number;
  cornerRadiusM?: number;
};

export const VERDICT_STYLE: Record<Verdict, string> = {
  적합: 'border-emerald-500/50 bg-emerald-500/15 text-emerald-300',
  조건부: 'border-amber-500/50 bg-amber-500/15 text-amber-300',
  부적합: 'border-red-500/60 bg-red-500/15 text-red-300',
};

export function VerdictBadge({ p }: { p: PlacementAssessment }) {
  return (
    <span
      data-testid="placement-verdict"
      className={`shrink-0 rounded-xs border px-1.5 py-0.5 font-mono text-[9px] font-semibold ${VERDICT_STYLE[p.verdict]}`}
      title={`차량 배치 검토 점수 ${p.score}/100`}
    >
      {p.verdict} {p.score}
    </span>
  );
}

const WIDTH_SOURCE_KO = {
  field: '현장 확인',
  lanes: '차로 수로 추정',
  road_class_min: '미확인 · 등급 최솟값 가정',
} as const;

/** 선택한 차량 배치 위치의 상세 검토 + 현장 정보 고치기 */
export function PlacementDetail({
  staging,
  isDispatcher,
  onUpdate,
}: {
  staging: StagingCandidate;
  isDispatcher: boolean;
  onUpdate?: (patch: StagingSitePatch) => void;
}) {
  const p = staging.placement;
  const site = staging.site;
  const [width, setWidth] = React.useState<string>(site?.road.widthM ? String(site.road.widthM) : '');
  React.useEffect(() => {
    setWidth(site?.road.widthM ? String(site.road.widthM) : '');
  }, [staging.id, site?.road.widthM]);
  if (!p || !site) return null;

  return (
    <div data-testid="placement-detail" className="mt-2 space-y-1.5 border-t border-zinc-800 pt-2 text-[11px]">
      <div className="flex items-center justify-between gap-2">
        <span className="font-semibold text-zinc-100">차량 배치 검토</span>
        <VerdictBadge p={p} />
      </div>

      <div className="flex items-start gap-1.5 text-zinc-300">
        <Ruler className="mt-0.5 h-3 w-3 shrink-0 text-zinc-400" />
        <span>
          {site.road.name} <b className="text-zinc-100">{p.roadClass}</b> · 폭 {p.roadWidthM}m ({WIDTH_SOURCE_KO[p.widthSource]})
          {p.roadWidthM !== p.widthM ? ` − 주차 차량 = 쓸 수 있는 폭 ${p.widthM}m` : ''} ·{' '}
          {p.keepsPassage ? (
            <span className="text-emerald-300">통로 {p.passageLeftM}m 남음</span>
          ) : (
            <span className="text-red-300">통로 3m 확보 불가</span>
          )}{' '}
          · {p.capacity}대 수용{p.spareSlots > 0 ? ` (+${p.spareSlots}대 여유)` : ''}
        </span>
      </div>
      {p.turnChecks.length > 0 && site.approach && (
        <div data-testid="placement-turn" className="flex items-start gap-1.5 text-zinc-300">
          <CornerDownRight className="mt-0.5 h-3 w-3 shrink-0 text-violet-300" />
          <span>
            {site.approach.fromRoad}에서 꺾어 들어가기 (필요 폭 / 현재 {p.widthM}m):{' '}
            {p.turnChecks.map((t, i) => (
              <span key={t.kind} className={t.ok ? 'text-emerald-300' : 'text-red-300'}>
                {i > 0 ? ' · ' : ''}
                {t.label} {t.needM >= 15 ? '불가' : `${t.needM}m`} {t.ok ? '가능' : '어려움'}
              </span>
            ))}
          </span>
        </div>
      )}
      <div className="flex items-start gap-1.5 text-zinc-300">
        <TrafficCone className="mt-0.5 h-3 w-3 shrink-0 text-amber-400" />
        <span>
          교통 영향 <b>{p.trafficImpact}</b> — {p.trafficControl}
        </span>
      </div>
      <div className="flex items-start gap-1.5 text-zinc-300">
        <Footprints className="mt-0.5 h-3 w-3 shrink-0 text-sky-300" />
        <span>{p.pedestrianControl}</span>
      </div>
      <div className="flex items-start gap-1.5 text-zinc-300">
        <Droplets className="mt-0.5 h-3 w-3 shrink-0 text-sky-400" />
        <span>
          {p.waterSupply}
          {p.hydrants.some((h) => h.assignedTo) && (
            <span className="block text-sky-200">
              {p.hydrants
                .filter((h) => h.assignedTo)
                .map((h) => `${h.assignedTo} → ${h.kind} ${h.distanceM}m${h.detail ? ` (${h.detail})` : ''}`)
                .join(' · ')}
            </span>
          )}
        </span>
      </div>

      {p.warnings.length > 0 && (
        <ul className="space-y-0.5">
          {p.warnings.map((w) => (
            <li key={w} className="flex items-start gap-1.5 text-amber-200">
              <ShieldAlert className="mt-0.5 h-3 w-3 shrink-0 text-amber-400" />
              {w}
            </li>
          ))}
        </ul>
      )}
      {p.reasons.length > 0 && (
        <ul className="space-y-0.5">
          {p.reasons.map((r) => (
            <li key={r} className="flex items-start gap-1.5 text-zinc-400">
              <CheckCircle2 className="mt-0.5 h-3 w-3 shrink-0 text-emerald-500" />
              {r}
            </li>
          ))}
        </ul>
      )}
      {site.note && <p className="text-[10px] text-zinc-500">메모: {site.note}</p>}
      {p.basis.length > 0 && (
        <p className="flex items-start gap-1.5 text-[10px] text-zinc-500">
          <BookOpen className="mt-0.5 h-3 w-3 shrink-0" />
          근거 자료: {p.basis.join(' · ')}
        </p>
      )}

      {isDispatcher && onUpdate && (
        <form
          data-testid="placement-site-form"
          className="space-y-1 rounded-sm border border-zinc-800 bg-zinc-900/70 p-1.5"
          onSubmit={(e) => {
            e.preventDefault();
            const n = Number(width);
            onUpdate({ widthM: width.trim() === '' ? null : Number.isFinite(n) ? n : undefined });
          }}
        >
          <div className="text-[10px] text-zinc-400">현장 정보 고치기 (선착대 무전 내용)</div>
          <div className="flex items-center gap-1.5">
            <label className="text-[10px] text-zinc-300" htmlFor={`w-${staging.id}`}>
              도로 폭
            </label>
            <input
              id={`w-${staging.id}`}
              data-testid="placement-width-input"
              inputMode="decimal"
              value={width}
              onChange={(e) => setWidth(e.target.value.replace(/[^0-9.]/g, ''))}
              placeholder="m"
              className="w-14 rounded-xs border border-zinc-700 bg-zinc-950 px-1 py-0.5 text-[11px] text-zinc-100"
            />
            <span className="text-[10px] text-zinc-500">m</span>
            <button
              type="submit"
              className="ml-auto rounded-xs border border-zinc-700 bg-zinc-800 px-2 py-0.5 text-[10px] text-zinc-100 hover:bg-zinc-700"
            >
              다시 검토
            </button>
          </div>
          <div className="flex flex-wrap gap-x-3 gap-y-0.5 text-[10px] text-zinc-300">
            <label className="inline-flex items-center gap-1">
              <input
                type="checkbox"
                checked={!!site.road.sidewalk}
                onChange={(e) => onUpdate({ sidewalk: e.target.checked })}
              />
              보도 있음
            </label>
            <label className="inline-flex items-center gap-1">
              <input type="checkbox" checked={site.turnaround} onChange={(e) => onUpdate({ turnaround: e.target.checked })} />
              회차 가능
            </label>
            <label className="inline-flex items-center gap-1">
              <input
                type="checkbox"
                checked={!!site.road.parkedOneSide}
                onChange={(e) => onUpdate({ parkedOneSide: e.target.checked })}
              />
              한쪽 주차 차량
            </label>
            <label className="inline-flex items-center gap-1">
              <input
                type="checkbox"
                checked={!!site.road.overheadWires}
                onChange={(e) => onUpdate({ overheadWires: e.target.checked })}
              />
              전선·간판
            </label>
          </div>
        </form>
      )}
    </div>
  );
}
