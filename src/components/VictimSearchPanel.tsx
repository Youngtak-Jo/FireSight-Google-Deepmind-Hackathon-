import * as React from 'react';
import { Users, Radio, BookOpen, Copy, Check, Info } from 'lucide-react';
import type { IncidentState } from '../lib/incident-engine';
import { INSTINCT_DESC, INSTINCT_LABEL, type Instinct, type VictimZone } from '../lib/victim-search';

const pct = (p: number) => `${Math.round(p * 100)}%`;
const shortName = (n: string) => n.replace(/\(.*?\)/g, '').replace(/식당가 B-12 /, '').replace(/^지하\d층 |^\d층 /, '').trim();
const floorLabel = (f: number) => (f < 0 ? `지하${-f}층` : `${f}층`);

function FloorMap({ incident, floor, zones }: { incident: IncidentState; floor: number; zones: VictimZone[] }) {
  const fl = incident.scene.floors.find((f) => f.level === floor);
  if (!fl) return null;
  const rooms = fl.rooms;
  const stairs = incident.scene.stairs.filter((s) => s.fromFloor <= floor && s.toFloor >= floor);
  const xs = rooms.flatMap((r) => [r.bounds.x - r.bounds.width / 2, r.bounds.x + r.bounds.width / 2]);
  const zs = rooms.flatMap((r) => [r.bounds.z - r.bounds.depth / 2, r.bounds.z + r.bounds.depth / 2]);
  const minX = Math.min(...xs) - 2;
  const maxX = Math.max(...xs) + 2;
  const minZ = Math.min(...zs) - 6;
  const maxZ = Math.max(...zs) + 2;
  const W = 640;
  const k = W / (maxX - minX);
  const H = (maxZ - minZ) * k;
  const X = (x: number) => (x - minX) * k;
  const Z = (z: number) => (z - minZ) * k;
  const zoneBy = new Map(zones.map((z) => [z.roomId, z]));
  const fires = new Set(incident.scene.fireZones.filter((z) => z.hasFlames).map((z) => z.roomId));
  const maxP = Math.max(0.01, ...zones.map((z) => z.probability));
  const virtual = zones.find((z) => z.virtual && z.floor === floor);
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full rounded-sm border border-zinc-800 bg-zinc-950" data-testid="victim-map">
      {rooms.map((r) => {
        const z = zoneBy.get(r.id);
        const p = z?.probability ?? 0;
        const x = X(r.bounds.x - r.bounds.width / 2);
        const y = Z(r.bounds.z - r.bounds.depth / 2);
        const w = r.bounds.width * k;
        const h = r.bounds.depth * k;
        return (
          <g key={r.id}>
            <rect x={x} y={y} width={w} height={h} fill="#ef4444" fillOpacity={0.08 + 0.72 * (p / maxP)} stroke={fires.has(r.id) ? '#f97316' : 'var(--color-zinc-600)'} strokeWidth={fires.has(r.id) ? 2.5 : 1} />
            <text x={x + w / 2} y={y + h / 2 - (w > 80 ? 7 : 4)} textAnchor="middle" fontSize={w > 110 ? 11 : 9.5} fill="var(--color-zinc-200)">
              {shortName(r.name).slice(0, w > 110 ? 18 : 9)}
            </text>
            {z && (
              <text x={x + w / 2} y={y + h / 2 + 10} textAnchor="middle" fontSize={13} fontWeight={700} fill={z.evidence ? '#7dd3fc' : '#fecaca'}>
                {pct(p)}
                {z.evidence ? ' ●' : ''}
              </text>
            )}
            {fires.has(r.id) && (
              <text x={x + 4} y={y + 12} fontSize={10} fill="#fdba74">
                화점
              </text>
            )}
          </g>
        );
      })}
      {stairs.map((s) => (
        <g key={s.id}>
          <rect x={X(s.position.x - s.position.width / 2)} y={Z(s.position.z - s.position.depth / 2)} width={s.position.width * k} height={s.position.depth * k} fill="none" stroke="#34d399" strokeDasharray="3 2" />
          <text x={X(s.position.x)} y={Z(s.position.z - s.position.depth / 2) - 3} textAnchor="middle" fontSize={9} fill="#6ee7b7">
            계단
          </text>
        </g>
      ))}
      {virtual && (
        <g>
          <rect x={8} y={6} width={150} height={30} rx={3} fill="#ef4444" fillOpacity={0.08 + 0.72 * (virtual.probability / maxP)} stroke="var(--color-zinc-400)" strokeDasharray="4 3" />
          <text x={83} y={19} textAnchor="middle" fontSize={10} fill="var(--color-zinc-200)">
            화장실 (도면 미확인)
          </text>
          <text x={83} y={31} textAnchor="middle" fontSize={11} fontWeight={700} fill="#fecaca">
            {pct(virtual.probability)}
          </text>
        </g>
      )}
    </svg>
  );
}

export function VictimSearchPanel({ incident }: { incident: IncidentState }) {
  const v = incident.victimSearch;
  const [copied, setCopied] = React.useState(false);
  const floors = React.useMemo(() => [...new Set((v?.zones ?? []).map((z) => z.floor))], [v]);
  const [floor, setFloor] = React.useState<number | null>(null);
  if (!v) return null;
  const shown = floor ?? v.zones[0]?.floor ?? floors[0];
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(v.radio);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      /* 무시 */
    }
  };
  const used = new Set<Instinct>(v.zones.flatMap((z) => z.reasons.map((r) => r.instinct)));
  return (
    <section data-testid="victim-search" className="mt-3 rounded-sm border border-sky-500/40 bg-sky-500/5 p-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex items-center gap-1.5 text-[12.5px] font-semibold text-sky-200">
          <Users className="h-3.5 w-3.5" /> 구조대상자 위치 추정 — 피난심리 반영
        </h3>
        <span className="text-[10.5px] text-zinc-400">
          신고 {v.totalReported}명 · 안에 남았을 기대 <b className="text-zinc-100">{v.stillInsideExpected.toFixed(1)}명</b> · 자력 대피 가능성 {pct(v.selfEvacuatedShare)}
        </span>
      </div>

      <div className="mt-2 grid grid-cols-1 gap-2 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
        <div>
          {floors.length > 1 && (
            <div className="mb-1 flex gap-1">
              {floors.map((f) => (
                <button
                  key={f}
                  type="button"
                  onClick={() => setFloor(f)}
                  className={`rounded-xs border px-1.5 py-0.5 text-[10px] ${f === shown ? 'border-sky-400 bg-sky-500/20 text-sky-100' : 'border-zinc-700 text-zinc-400'}`}
                >
                  {floorLabel(f)}
                </button>
              ))}
            </div>
          )}
          <FloorMap incident={incident} floor={shown} zones={v.zones} />
          <div className="mt-1 text-[9.5px] text-zinc-500">
            붉을수록 구조대상자가 있을 확률이 높음 · 주황 테두리 = 화점 · 초록 점선 = 계단 · ● = 영상·고프로로 사람 확인
          </div>
        </div>

        <div className="space-y-1">
          {v.searchOrder.map((s) => {
            const z = v.zones.find((x) => x.roomId === s.roomId)!;
            return (
              <div key={s.roomId} data-testid="victim-zone" className="rounded-sm border border-zinc-800 bg-zinc-900/60 p-1.5">
                <div className="flex items-center gap-1.5">
                  <span className="flex h-5 w-5 items-center justify-center rounded-full bg-sky-500 text-[10px] font-bold text-black">{s.rank}</span>
                  <span className="text-[12px] font-semibold text-zinc-100">{z.name}</span>
                  <span className="ml-auto text-[13px] font-bold text-red-200">{pct(z.probability)}</span>
                </div>
                {z.evidence && <div className="mt-0.5 text-[10.5px] font-semibold text-sky-200">● {z.evidence}</div>}
                <div className="mt-0.5 text-[10.5px] text-zinc-300">먼저 볼 곳: {z.searchHint}</div>
                {z.reasons.length > 0 && (
                  <div className="mt-0.5 flex flex-wrap gap-1">
                    {z.reasons.map((r) => (
                      <span key={r.instinct} title={INSTINCT_DESC[r.instinct]} className="rounded-xs bg-zinc-800 px-1 text-[9.5px] text-zinc-300">
                        {INSTINCT_LABEL[r.instinct]} {pct(r.share)}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>

      <div data-testid="victim-radio" className="mt-2 flex items-start gap-1.5 rounded-xs border border-zinc-700 bg-zinc-950 p-1.5 text-[11.5px] leading-snug text-amber-100">
        <Radio className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-300" />
        <span className="flex-1">{v.radio}</span>
        <button type="button" onClick={copy} className="shrink-0 text-zinc-400 hover:text-zinc-100" aria-label="무전 문구 복사">
          {copied ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
        </button>
      </div>

      <details className="mt-1.5 text-[10px] text-zinc-400">
        <summary className="flex cursor-pointer items-center gap-1 text-zinc-300">
          <Info className="h-3 w-3" /> 피난 본능과 계산 방법
        </summary>
        <ul className="mt-1 space-y-0.5">
          {(Object.keys(INSTINCT_LABEL) as Instinct[])
            .filter((k) => ['homing', 'light', 'left', 'follow', 'avoid', 'shelter'].includes(k) || used.has(k))
            .map((k) => (
              <li key={k}>
                <b className="text-zinc-200">{INSTINCT_LABEL[k]}</b> — {INSTINCT_DESC[k]}
              </li>
            ))}
          {v.method.map((m) => (
            <li key={m} className="text-zinc-500">
              · {m}
            </li>
          ))}
        </ul>
        <div className="mt-1 flex flex-wrap gap-1">
          {v.basis.map((b) => (
            <span key={b} className="inline-flex items-center gap-0.5 rounded-xs border border-zinc-700 px-1 font-mono text-[9px] text-zinc-400">
              <BookOpen className="h-2.5 w-2.5" />
              {b}
            </span>
          ))}
        </div>
        <div className="mt-1 text-zinc-500">확률 추정은 검색 순서를 정하는 참고값입니다 — 확인되지 않은 구역도 SOP 202 순서대로 모두 검색합니다.</div>
      </details>
    </section>
  );
}
