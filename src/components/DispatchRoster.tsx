import * as React from 'react';
import type { IncidentState, ResponseUnit } from '../lib/incident-engine';
import { crewShort } from '../lib/crew';
import { VehicleArt, VEHICLE_KIND_LABEL } from './VehicleArt';

const PHASE: Array<{ key: string; label: string }> = [
  { key: 'initial', label: '최초 출동' },
  { key: 'level1', label: '대응 1단계' },
  { key: 'level2', label: '대응 2단계' },
];

/** 출동대 편성표 — 차량 그림 카드 (단계별) */
export function DispatchRoster({ incident, compact = false }: { incident: IncidentState; compact?: boolean }) {
  const units = React.useMemo(() => {
    const out: Array<ResponseUnit & { staging: string }> = [];
    for (const s of incident.scene.stagingCandidates) for (const u of s.units ?? []) out.push({ ...u, staging: s.label.split('—')[0].trim() });
    return out;
  }, [incident.scene.stagingCandidates]);
  if (!units.length) return null;
  return (
    <div data-testid="dispatch-roster" className="space-y-2">
      {PHASE.map((ph) => {
        const list = units.filter((u) => (u.dispatchPhase ?? 'initial') === ph.key);
        if (!list.length) return null;
        return (
          <div key={ph.key}>
            <div className="mb-1 flex items-center gap-1.5 text-[11px] font-bold text-zinc-200">
              <span className="h-3 w-1 rounded-full bg-red-600" />
              {ph.label} <span className="font-normal text-zinc-500">{list.length}대</span>
            </div>
            <div className={`grid gap-1.5 ${compact ? 'grid-cols-2' : 'grid-cols-[repeat(auto-fill,minmax(150px,1fr))]'}`}>
              {list.map((u) => (
                <div key={u.callSign} className="flex flex-col items-center rounded-md border border-zinc-800 bg-zinc-950 px-1.5 pb-1.5 pt-1" title={u.role}>
                  <VehicleArt kind={u.kind} width={compact ? 84 : 108} />
                  <div className="mt-0.5 flex items-center gap-1">
                    <span className="rounded-xs bg-red-600 px-1.5 text-[11px] font-bold text-white">{u.callSign}</span>
                    {u.outOfJurisdiction && <span className="rounded-xs border border-sky-500/50 px-1 text-[9px] text-sky-300">타관할</span>}
                  </div>
                  <div className="text-[10px] text-zinc-400">
                    {VEHICLE_KIND_LABEL[u.kind]}
                    {u.routeDurationSeconds ? ` · 약 ${Math.round(u.routeDurationSeconds / 60)}분` : ''}
                  </div>
                  {!compact && <div className="line-clamp-1 text-center text-[10px] text-zinc-500">탑승 {crewShort(u)}</div>}
                  {!compact && <div className="line-clamp-2 text-center text-[10px] text-zinc-300">{u.role}</div>}
                </div>
              ))}
            </div>
          </div>
        );
      })}
    </div>
  );
}
