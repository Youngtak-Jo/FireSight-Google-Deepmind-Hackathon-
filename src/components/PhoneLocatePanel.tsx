import * as React from 'react';
import { BookOpen, Check, Copy, Info, Phone, Play, Plus, Radio, Search, Square, UserX } from 'lucide-react';
import type { IncidentState } from '../lib/incident-engine';
import { EntryLogPanel } from './EntryLogPanel';
import type { CrewEntryPoint } from '../lib/crew-tracking';
import { DEVICE_LABEL, METHOD_LABEL, fixesToLocal, type CrewPhone, type DeviceKind, type PhoneSearchArea } from '../lib/phone-locate';

const floorLabel = (f: number) => (f < 0 ? `지하${-f}층` : `${f}층`);
const short = (n: string) => n.replace(/\s*\(.*?\)/g, '').replace(/^지하\d층 |^\d층 /, '').trim();
const METHOD_COLOR: Record<string, string> = { cell: '#f59e0b', gps: '#22d3ee', wifi: '#a3e635', hybrid: '#c084fc' };

const post = (url: string, body: unknown = {}) =>
  fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then(async (r) => {
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error ?? '요청 실패');
    return j;
  });

function CopyBtn({ text }: { text: string }) {
  const [ok, setOk] = React.useState(false);
  return (
    <button
      type="button"
      aria-label="무전 문구 복사"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          setOk(true);
          setTimeout(() => setOk(false), 1500);
        } catch {
          /* 무시 */
        }
      }}
      className="shrink-0 text-zinc-400 hover:text-zinc-100"
    >
      {ok ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
    </button>
  );
}

function AreaMap({ incident, m, area }: { incident: IncidentState; m: CrewPhone; area: PhoneSearchArea }) {
  const fl = incident.scene.floors.find((f) => f.level === area.floor);
  if (!fl || !area.fused || !incident.building) return null;
  const rooms = fl.rooms;
  const local = fixesToLocal(
    m.fixes.filter((f) => Date.now() - Date.parse(f.at) <= 10 * 60_000),
    incident.building.coordinates,
    incident.scene.orientationDeg ?? 0
  );
  // 도면 + 수색 원이 모두 보이도록 (너무 크면 도면 중심으로 자름)
  const xs = rooms.flatMap((r) => [r.bounds.x - r.bounds.width / 2, r.bounds.x + r.bounds.width / 2]);
  const zs = rooms.flatMap((r) => [r.bounds.z - r.bounds.depth / 2, r.bounds.z + r.bounds.depth / 2]);
  const pad = Math.min(area.fused.r95M, 45);
  const minX = Math.min(...xs, area.fused.x - pad) - 3;
  const maxX = Math.max(...xs, area.fused.x + pad) + 3;
  const minZ = Math.min(...zs, area.fused.z - pad) - 3;
  const maxZ = Math.max(...zs, area.fused.z + pad) + 3;
  const W = 640;
  const k = W / (maxX - minX);
  const H = Math.min(520, (maxZ - minZ) * k);
  const X = (x: number) => (x - minX) * k;
  const Z = (z: number) => (z - minZ) * k;
  const pOf = (id: string) => area.rooms.find((r) => r.roomId === id)?.p ?? 0;
  const maxD = Math.max(1e-9, ...area.rooms.map((r) => r.density));
  const dOf = (id: string) => area.rooms.find((r) => r.roomId === id)?.density ?? 0;
  const rank = (id: string) => area.rooms.findIndex((r) => r.roomId === id);
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full rounded-sm border border-zinc-800 bg-zinc-950" data-testid="phone-area-map">
      <defs>
        <clipPath id={`clip-${m.id}`}>
          <rect x={0} y={0} width={W} height={H} />
        </clipPath>
      </defs>
      <g clipPath={`url(#clip-${m.id})`}>
        {rooms.map((r) => {
          const p = pOf(r.id);
          const x = X(r.bounds.x - r.bounds.width / 2);
          const y = Z(r.bounds.z - r.bounds.depth / 2);
          const w = r.bounds.width * k;
          const h = r.bounds.depth * k;
          const i = rank(r.id);
          return (
            <g key={r.id}>
              <rect x={x} y={y} width={w} height={h} fill={p > 0 ? '#ef4444' : 'var(--color-zinc-800)'} fillOpacity={p > 0 ? 0.08 + 0.55 * (dOf(r.id) / maxD) : 0.5} stroke="var(--color-zinc-600)" />
              <text x={x + 4} y={y + 11} fontSize={9.5} fill="var(--color-zinc-300)">
                {short(r.name).slice(0, w > 110 ? 18 : 7)}
              </text>
              {p > 0 && (
                <text x={x + 4} y={y + 24} fontSize={11} fontWeight={700} fill="#fee2e2">
                  {i >= 0 && i < 3 ? `${i + 1}순위 ` : ''}
                  {Math.round(p * 100)}%
                </text>
              )}
            </g>
          );
        })}
        {local.map((f, i) => (
          <g key={`${f.method}-${i}`}>
            <circle cx={X(f.x)} cy={Z(f.z)} r={f.accuracyM * k} fill="none" stroke={METHOD_COLOR[f.method]} strokeOpacity={0.6} strokeDasharray="5 4" />
            <circle cx={X(f.x)} cy={Z(f.z)} r={3} fill={METHOD_COLOR[f.method]} />
          </g>
        ))}
        <circle cx={X(area.fused.x)} cy={Z(area.fused.z)} r={area.fused.r95M * k} fill="#dc2626" fillOpacity={0.05} stroke="#dc2626" strokeWidth={2} />
        <circle cx={X(area.fused.x)} cy={Z(area.fused.z)} r={area.fused.r68M * k} fill="none" stroke="#f87171" strokeDasharray="3 3" />
        <circle cx={X(area.fused.x)} cy={Z(area.fused.z)} r={4.5} fill="#dc2626" stroke="var(--color-zinc-950)" strokeWidth={1.5} />
        {Number.isFinite(m.entryX) && Number.isFinite(m.entryZ) && (
          <g>
            <rect x={X(m.entryX!) - 5} y={Z(m.entryZ!) - 5} width={10} height={10} fill="#10b981" />
            <text x={X(m.entryX!) + 8} y={Z(m.entryZ!) + 4} fontSize={9.5} fill="#6ee7b7">
              진입
            </text>
          </g>
        )}
        {m.lastReport && m.lastReport.floor === area.floor && (
          <g>
            <path d={`M${X(m.lastReport.x)},${Z(m.lastReport.z) - 7} l6,10 h-12 z`} fill="#38bdf8" />
            <text x={X(m.lastReport.x) + 8} y={Z(m.lastReport.z) + 2} fontSize={9.5} fill="#7dd3fc">
              마지막 무전
            </text>
          </g>
        )}
        {m.demoTruth && m.demoTruth.floor === area.floor && (
          <g data-testid="demo-truth">
            <circle cx={X(m.demoTruth.x)} cy={Z(m.demoTruth.z)} r={5} fill="none" stroke="var(--color-zinc-50)" strokeWidth={2} />
            <text x={X(m.demoTruth.x) + 7} y={Z(m.demoTruth.z) + 14} fontSize={9.5} fill="#fff">
              실제(시연)
            </text>
          </g>
        )}
      </g>
      <text x={W - 6} y={H - 6} textAnchor="end" fontSize={9} fill="var(--color-zinc-500)">
        ↑ 북 · 점선 원 = 통신사 방식별 오차 · 분홍 원 = 수색 반경(95%) · 색이 진할수록 먼저 수색
      </text>
    </svg>
  );
}

function AreaCard({ incident, m, area, by }: { incident: IncidentState; m: CrewPhone; area: PhoneSearchArea; by: string }) {
  const alert = (incident.commandAlerts ?? []).find((a) => a.feedId === `phone:${m.id}` && (a.status === 'new' || a.status === 'relayed'));
  const act = (action: string) => alert && post(`/api/alerts/${alert.id}`, { action, by }).catch(() => undefined);
  const truthErr =
    m.demoTruth && area.fused ? Math.round(Math.hypot(m.demoTruth.x - area.fused.x, m.demoTruth.z - area.fused.z)) : null;
  const truthRank = m.demoTruth ? area.rooms.findIndex((r) => {
    const room = incident.scene.floors.find((f) => f.level === area.floor)?.rooms.find((x) => x.id === r.roomId);
    return room && Math.abs(m.demoTruth!.x - room.bounds.x) <= room.bounds.width / 2 && Math.abs(m.demoTruth!.z - room.bounds.z) <= room.bounds.depth / 2;
  }) : -1;
  return (
    <div data-testid="phone-area-card" className="rounded-sm border-2 border-red-500 bg-red-600/10 p-2">
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="animate-pulse rounded-xs bg-red-600 px-1.5 py-px text-[10px] font-bold text-white">미확인</span>
        <span className="text-[13px] font-bold text-zinc-50">
          {m.unit} {m.role}
          {m.name ? ` ${m.name}` : ''}
        </span>
        <span className="text-[10.5px] text-zinc-400">
          {m.maskedPhone} · {DEVICE_LABEL[m.device]}
          {m.carrier ? ` · ${m.carrier}` : ''}
        </span>
        <span className="ml-auto text-[10.5px] text-zinc-400">
          {area.ageSec !== null ? `측위 ${area.ageSec}초 전` : '응답 대기'} · 30초마다 다시 조회
        </span>
      </div>
      <div className="mt-1.5 grid grid-cols-1 gap-2 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
        <AreaMap incident={incident} m={m} area={area} />
        <div className="space-y-1.5 text-[11px]">
          <div className="grid grid-cols-3 gap-1">
            <div className="rounded-xs bg-zinc-900/70 p-1">
              <div className="text-[9.5px] text-zinc-500">수색 반경 (95%)</div>
              <b className="text-[13px] text-zinc-50">±{area.fused ? Math.round(area.fused.r95M) : '—'} m</b>
            </div>
            <div className="rounded-xs bg-zinc-900/70 p-1">
              <div className="text-[9.5px] text-zinc-500">통신사 오차 (68%)</div>
              <b className="text-[13px] text-zinc-50">±{area.fused ? Math.round(area.fused.r68M) : '—'} m</b>
            </div>
            <div className="rounded-xs bg-zinc-900/70 p-1">
              <div className="text-[9.5px] text-zinc-500">수색 면적 (도면 겹침)</div>
              <b className="text-[13px] text-zinc-50">{area.searchAreaM2} m²</b>
              <span className="text-[9.5px] text-zinc-500"> / 원 {area.circleAreaM2}</span>
            </div>
          </div>
          <div className="rounded-xs bg-zinc-900/70 p-1.5">
            <div className="text-[9.5px] text-zinc-500">
              {floorLabel(area.floor)} 수색 순서 (넓이당 확률이 큰 곳부터) — 층 근거: {area.floorBasis}
            </div>
            <ol className="mt-0.5 space-y-0.5">
              {area.rooms.slice(0, 4).map((r, i) => (
                <li key={r.roomId} className="flex items-center gap-1.5">
                  <span className="w-9 shrink-0 text-[10px] text-red-300">{i + 1}순위</span>
                  <span className="flex-1 text-zinc-100">{short(r.name)}</span>
                  <span className="h-1.5 w-16 overflow-hidden rounded-full bg-zinc-800">
                    <span className="block h-full bg-red-400" style={{ width: `${Math.round(r.p * 100)}%` }} />
                  </span>
                  <b className="w-8 text-right text-zinc-100">{Math.round(r.p * 100)}%</b>
                  <span className="w-12 text-right text-[9.5px] text-zinc-500">{Math.round(r.areaM2)} m²</span>
                </li>
              ))}
            </ol>
          </div>
          <div className="flex flex-wrap gap-1">
            {area.methodsUsed.map((u, i) => (
              <span key={`u${i}`} className="rounded-xs border px-1 text-[10px]" style={{ borderColor: METHOD_COLOR[u.method], color: METHOD_COLOR[u.method] }}>
                {METHOD_LABEL[u.method]} ±{u.accuracyM} m
              </span>
            ))}
            {area.methodsFailed.map((u, i) => (
              <span key={`f${i}`} className="rounded-xs border border-zinc-700 px-1 text-[10px] text-zinc-500 line-through decoration-zinc-600" title={u.reason}>
                {METHOD_LABEL[u.method]} 실패
              </span>
            ))}
          </div>
          {area.entryDistanceM !== null && (
            <div className="text-zinc-300">
              진입 {m.entryLabel} → 1순위: <b className="text-zinc-100">{area.entryDirection}쪽 약 {area.entryDistanceM} m</b>, RIT 도달 {area.etaMin?.[0]}~{area.etaMin?.[1]}분
            </div>
          )}
          <ul className="space-y-0.5 text-[10.5px] text-amber-200/90">
            {area.notes.map((n) => (
              <li key={n}>· {n}</li>
            ))}
            {area.methodsFailed.map((f, i) => (
              <li key={`r${i}`} className="text-zinc-500">
                · {METHOD_LABEL[f.method]}: {f.reason}
              </li>
            ))}
          </ul>
          {truthErr !== null && (
            <div className="rounded-xs border border-zinc-700 bg-zinc-900 p-1 text-[10.5px] text-zinc-300" data-testid="demo-truth-error">
              시연 확인: 실제 위치와 추정 중심 차이 <b className="text-zinc-50">{truthErr} m</b> · 실제 방은 {truthRank >= 0 ? `${truthRank + 1}순위` : '후보 밖'}
            </div>
          )}
        </div>
      </div>
      <div className="mt-1.5 flex items-start gap-1.5 rounded-xs border border-zinc-700 bg-zinc-950 p-1.5 text-[11.5px] leading-snug text-amber-100" data-testid="phone-radio">
        <Radio className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-300" />
        <span className="flex-1">{area.radio}</span>
        <CopyBtn text={area.radio} />
      </div>
      <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
        {alert?.status === 'new' && (
          <button type="button" onClick={() => act('relay')} className="rounded-xs bg-red-600 px-2 py-1 text-[11px] font-bold text-white hover:bg-red-500">
            RIT 투입 지시 (무전 전달)
          </button>
        )}
        {alert?.status === 'relayed' && (
          <button type="button" onClick={() => act('confirm')} className="rounded-xs bg-emerald-600 px-2 py-1 text-[11px] font-bold text-white hover:bg-emerald-500">
            RIT 복창 확인
          </button>
        )}
        <button type="button" onClick={() => post(`/api/phone-locate/${m.id}/locate`).catch(() => undefined)} className="inline-flex items-center gap-1 rounded-xs border border-zinc-700 px-2 py-1 text-[11px] text-zinc-200 hover:bg-zinc-800">
          <Search className="h-3 w-3" /> 지금 다시 조회
        </button>
        <button type="button" onClick={() => post(`/api/phone-locate/${m.id}/missing`, { on: false }).catch(() => undefined)} className="rounded-xs border border-emerald-700 px-2 py-1 text-[11px] text-emerald-200 hover:bg-emerald-900/40">
          대원 발견 (해제)
        </button>
      </div>
    </div>
  );
}

function AddForm({ entries, onDone }: { entries: CrewEntryPoint[]; onDone: () => void }) {
  const [f, setF] = React.useState({ unit: '', role: '관창수', name: '', phone: '', device: 'android_domestic' as DeviceKind, carrier: '', entryId: '', consent: false });
  const [err, setErr] = React.useState('');
  const field = 'rounded-xs border border-zinc-700 bg-zinc-950 px-1.5 py-1 text-[11px] text-zinc-100';
  return (
    <form
      className="mt-1.5 grid grid-cols-2 gap-1.5 rounded-sm border border-zinc-800 bg-zinc-900/60 p-2 sm:grid-cols-4"
      onSubmit={async (e) => {
        e.preventDefault();
        try {
          await post('/api/phone-locate/members', f);
          onDone();
        } catch (x) {
          setErr((x as Error).message);
        }
      }}
    >
      <input className={field} placeholder="소속 (삼성펌프)" value={f.unit} onChange={(e) => setF({ ...f, unit: e.target.value })} />
      <input className={field} placeholder="임무 (관창수)" value={f.role} onChange={(e) => setF({ ...f, role: e.target.value })} />
      <input className={field} placeholder="이름 (선택)" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
      <input className={field} placeholder="휴대전화 010…" inputMode="tel" autoComplete="off" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} />
      <select className={field} value={f.device} onChange={(e) => setF({ ...f, device: e.target.value as DeviceKind })}>
        {(Object.keys(DEVICE_LABEL) as DeviceKind[]).map((d) => (
          <option key={d} value={d}>
            {DEVICE_LABEL[d]}
          </option>
        ))}
      </select>
      <select className={field} value={f.carrier} onChange={(e) => setF({ ...f, carrier: e.target.value })}>
        <option value="">통신사</option>
        {['SKT', 'KT', 'LGU+', '알뜰폰'].map((c) => (
          <option key={c}>{c}</option>
        ))}
      </select>
      <select className={field} value={f.entryId} onChange={(e) => setF({ ...f, entryId: e.target.value })}>
        <option value="">진입 지점 (선택)</option>
        {entries.map((x) => (
          <option key={x.id} value={x.id}>
            {x.label}
          </option>
        ))}
      </select>
      <label className="flex items-center gap-1 text-[10.5px] text-zinc-300">
        <input type="checkbox" checked={f.consent} onChange={(e) => setF({ ...f, consent: e.target.checked })} />
        본인 위치 조회 사전 동의 받음
      </label>
      {err && <div className="col-span-full text-[10.5px] text-red-300">{err}</div>}
      <button type="submit" className="col-span-full rounded-xs bg-zinc-200 py-1 text-[11px] font-semibold text-zinc-900 hover:bg-white">
        명단에 추가 (번호는 이 컴퓨터 서버에만 저장, 화면에는 가린 번호)
      </button>
    </form>
  );
}

export function PhoneLocatePanel({ incident, by }: { incident: IncidentState; by: string }) {
  const [status, setStatus] = React.useState<{ gateway: boolean; demoEnv: { powerOn: boolean; hybridRegion: boolean }; entryPoints: CrewEntryPoint[] } | null>(null);
  const [adding, setAdding] = React.useState(false);
  const load = React.useCallback(() => {
    fetch('/api/phone-locate/status')
      .then((r) => r.json())
      .then(setStatus)
      .catch(() => undefined);
  }, []);
  React.useEffect(load, [load]);
  const members = incident.phoneLocate?.members ?? [];
  const areas = incident.phoneAreas ?? [];
  const demoOn = members.some((m) => m.demo);
  const entries = status?.entryPoints ?? [];
  const floors = incident.scene.floors;
  const setEnv = (env: Record<string, boolean>) => post('/api/phone-locate/demo/env', env).then(load).catch(() => undefined);

  return (
    <div data-testid="phone-locate-panel" className="space-y-2">
      <div className="flex flex-wrap items-center gap-1.5">
        <Phone className="h-4 w-4 text-red-300" />
        <span className="text-[12.5px] font-semibold text-zinc-100">휴대전화 번호로 찾기</span>
        <span className="text-[10.5px] text-zinc-500">대원은 아무것도 안 해도 됨 — 지휘관이 '미확인'을 누르면 통신사 긴급구조 측위로 위치 조회</span>
        <span className={`ml-auto rounded-xs px-1.5 py-px text-[10px] ${status?.gateway ? 'bg-emerald-700/40 text-emerald-200' : 'bg-zinc-800 text-zinc-400'}`}>
          119 위치정보시스템 연계 {status?.gateway ? '설정됨' : '안 됨 (시연만)'}
        </span>
        {demoOn ? (
          <button type="button" onClick={() => post('/api/phone-locate/demo/stop').catch(() => undefined)} className="inline-flex items-center gap-1 rounded-xs border border-zinc-700 px-2 py-0.5 text-[11px] text-zinc-200 hover:bg-zinc-800">
            <Square className="h-3 w-3" /> 시연 종료
          </button>
        ) : (
          <button type="button" data-testid="phone-demo-start" onClick={() => post('/api/phone-locate/demo/start').catch(() => undefined)} className="inline-flex items-center gap-1 rounded-xs bg-red-600 px-2 py-0.5 text-[11px] font-semibold text-white hover:bg-red-500">
            <Play className="h-3 w-3" /> 시연 명단
          </button>
        )}
      </div>

      {demoOn && status && (
        <div className="flex flex-wrap items-center gap-2 text-[10.5px] text-zinc-400">
          시연 조건:
          <button type="button" onClick={() => setEnv({ powerOn: !status.demoEnv.powerOn })} className={`rounded-xs border px-1.5 py-px ${status.demoEnv.powerOn ? 'border-lime-600 text-lime-300' : 'border-red-600 text-red-300'}`}>
            건물 전원 {status.demoEnv.powerOn ? '켜짐 (와이파이 측위 가능)' : '차단 (와이파이 꺼짐)'}
          </button>
          <button type="button" onClick={() => setEnv({ hybridRegion: !status.demoEnv.hybridRegion })} className={`rounded-xs border px-1.5 py-px ${status.demoEnv.hybridRegion ? 'border-purple-500 text-purple-300' : 'border-zinc-700 text-zinc-400'}`}>
            정밀측위 시범지역 {status.demoEnv.hybridRegion ? '예 (층 정보)' : '아님 (서울 현재)'}
          </button>
        </div>
      )}

      <EntryLogPanel incident={incident} by={by} entries={entries} />

      <div className="overflow-x-auto rounded-sm border border-zinc-800">
        <table className="w-full min-w-[640px] text-left text-[11px]">
          <thead className="bg-zinc-900 text-[10px] text-zinc-500">
            <tr>
              <th className="px-1.5 py-1 font-normal">대원</th>
              <th className="px-1.5 py-1 font-normal">번호 · 기기</th>
              <th className="px-1.5 py-1 font-normal">투입 층 · 진입</th>
              <th className="px-1.5 py-1 font-normal">마지막 보고 위치 (진입 기록에서 자동)</th>
              <th className="px-1.5 py-1 font-normal" />
            </tr>
          </thead>
          <tbody>
            {!members.length && (
              <tr>
                <td colSpan={5} className="px-1.5 py-3 text-center text-zinc-500">
                  명단이 비어 있습니다. '대원 추가'로 진입 대원 번호를 넣거나 '시연 명단'을 누르세요.
                </td>
              </tr>
            )}
            {members.map((m) => {
              const floorRooms = floors.find((f) => f.level === m.assignedFloor)?.rooms ?? [];
              return (
                <tr key={m.id} data-testid="phone-member" data-status={m.status} className={`border-t border-zinc-800 ${m.status === 'missing' ? 'bg-red-950/40' : ''}`}>
                  <td className="px-1.5 py-1">
                    <b className="text-zinc-100">
                      {m.unit} {m.role}
                    </b>
                    {m.name ? ` ${m.name}` : ''}
                    {m.demo && <span className="ml-1 rounded-xs border border-zinc-700 px-0.5 text-[9px] text-zinc-500">시연</span>}
                  </td>
                  <td className="px-1.5 py-1 text-zinc-400">
                    {m.maskedPhone} · {m.device === 'android_domestic' ? '안드로이드' : m.device === 'iphone' ? '아이폰' : '외산폰'}
                    {m.device !== 'android_domestic' && <span className="ml-1 text-amber-400">기지국만</span>}
                  </td>
                  <td className="px-1.5 py-1">
                    <select
                      className="rounded-xs border border-zinc-700 bg-zinc-950 px-1 text-[10.5px] text-zinc-200"
                      value={m.assignedFloor ?? ''}
                      onChange={(e) => post(`/api/phone-locate/${m.id}/update`, { assignedFloor: Number(e.target.value) }).catch(() => undefined)}
                    >
                      <option value="">층?</option>
                      {floors.map((f) => (
                        <option key={f.level} value={f.level}>
                          {floorLabel(f.level)}
                        </option>
                      ))}
                    </select>{' '}
                    <span className="text-[10px] text-zinc-500">{m.entryLabel ?? ''}</span>
                  </td>
                  <td className="px-1.5 py-1">
                    <select
                      className="max-w-[150px] rounded-xs border border-zinc-700 bg-zinc-950 px-1 text-[10.5px] text-zinc-200"
                      value={m.lastReport ? floorRooms.find((r) => r.bounds.x === m.lastReport!.x && r.bounds.z === m.lastReport!.z)?.id ?? '' : ''}
                      onChange={(e) => post(`/api/phone-locate/${m.id}/update`, { lastReportRoomId: e.target.value || null }).catch(() => undefined)}
                    >
                      <option value="">{m.lastReport ? m.lastReport.label : '없음'}</option>
                      {floorRooms.map((r) => (
                        <option key={r.id} value={r.id}>
                          {short(r.name)}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td className="px-1.5 py-1 text-right">
                    {m.status === 'missing' ? (
                      <span className="text-[10.5px] font-semibold text-red-300">조회 중</span>
                    ) : (
                      <button
                        type="button"
                        data-testid="phone-missing"
                        onClick={() => post(`/api/phone-locate/${m.id}/missing`, { on: true }).catch(() => undefined)}
                        className="inline-flex items-center gap-1 rounded-xs bg-red-700 px-2 py-0.5 text-[10.5px] font-bold text-white hover:bg-red-600"
                      >
                        <UserX className="h-3 w-3" /> 미확인 → 위치 찾기
                      </button>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <button type="button" onClick={() => setAdding((v) => !v)} className="inline-flex items-center gap-1 text-[11px] text-zinc-400 hover:text-zinc-200">
        <Plus className="h-3 w-3" /> 대원 추가
      </button>
      {adding && (
        <AddForm
          entries={entries}
          onDone={() => {
            setAdding(false);
            load();
          }}
        />
      )}

      {areas.map((a) => {
        const m = members.find((x) => x.id === a.memberId);
        return m ? <AreaCard key={a.memberId} incident={incident} m={m} area={a} by={by} /> : null;
      })}
      {members
        .filter((m) => m.status === 'missing' && !areas.some((a) => a.memberId === m.id))
        .map((m) => (
          <div key={m.id} className="rounded-sm border border-red-700 bg-red-950/30 p-2 text-[11px] text-red-100">
            {m.unit} {m.role} — 통신사에 위치 요청 중…
          </div>
        ))}

      <details className="rounded-sm border border-zinc-800 bg-zinc-900/40 p-2 text-[10.5px] text-zinc-400" data-testid="phone-accuracy">
        <summary className="flex cursor-pointer items-center gap-1 text-[11.5px] font-semibold text-zinc-200">
          <Info className="h-3.5 w-3.5" /> 번호로 찾을 때 오차 범위와 한계
        </summary>
        <table className="mt-1.5 w-full text-left">
          <thead className="text-zinc-500">
            <tr>
              <th className="pr-2 font-normal">방식</th>
              <th className="pr-2 font-normal">공개 측정 평균 (2025, 전국 170곳)</th>
              <th className="font-normal">화재 현장 (실내·지하)</th>
            </tr>
          </thead>
          <tbody className="text-zinc-300">
            <tr>
              <td className="pr-2">GPS</td>
              <td className="pr-2">12.3 m</td>
              <td>실내·지하는 거의 안 잡힘</td>
            </tr>
            <tr>
              <td className="pr-2">와이파이</td>
              <td className="pr-2">17.1 m</td>
              <td>공유기가 많으면 20 m 안팎 · 전원 차단 시 불가</td>
            </tr>
            <tr>
              <td className="pr-2">기지국</td>
              <td className="pr-2">22.0 m (GPS·와이파이 보조 포함)</td>
              <td>기지국만이면 수십~수백 m, 최대 수 km</td>
            </tr>
            <tr>
              <td className="pr-2">정밀측위 (복합+기압)</td>
              <td className="pr-2">약 15 m + 층 정보</td>
              <td>대전 시범 적용 — 서울은 아직</td>
            </tr>
          </tbody>
        </table>
        <ul className="mt-1.5 space-y-0.5">
          <li>· 층: 정밀측위 지역이 아니면 통신사 측위는 층을 모릅니다 → 지휘관이 기록한 투입 층을 씁니다.</li>
          <li>· 아이폰·일부 외산폰: 본인이 긴급통화를 하지 않으면 기지국 위치만 나옵니다 (쓰러진 대원은 통화 불가).</li>
          <li>· 휴대폰이 꺼지거나 열·물로 고장 나면 조회가 안 됩니다. 이 화면의 확률은 통신사 원 × 도면 × 투입 층 × 마지막 무전 위치를 겹친 추정입니다.</li>
          <li>
            · 법: 위치정보법 제29조는 119가 위치를 요청할 수 있는 경우를 본인·배우자·2촌 이내 친족 등의 긴급구조요청으로 정합니다. 지휘관이 동료 대원 위치를 요청하려면 대원 사전 동의(제15조)에 근거한 기관 연계나 제도 정비가 필요합니다 — 운영 전 법무 검토 필요.
          </li>
        </ul>
        <div className="mt-1 flex flex-wrap gap-1">
          {['위치정보법 제15조·제29조·제30조', 'SOP 104 2.4 미확인 대원 → RIT', 'SOP 204 대원고립'].map((b) => (
            <span key={b} className="inline-flex items-center gap-0.5 rounded-xs border border-zinc-700 px-1 font-mono text-[9px] text-zinc-400">
              <BookOpen className="h-2.5 w-2.5" />
              {b}
            </span>
          ))}
        </div>
      </details>
    </div>
  );
}
