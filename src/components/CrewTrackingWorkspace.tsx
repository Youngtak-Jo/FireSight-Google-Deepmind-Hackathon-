import * as React from 'react';
import { BookOpen, Check, Copy, Footprints, Info, Link2, Play, Radio, Siren, Square, Users } from 'lucide-react';
import type { IncidentState } from '../lib/incident-engine';
import { PhoneLocatePanel } from './PhoneLocatePanel';
import { CREW_STATUS_LABEL, errorBreakdown, isEmergency, searchRadius, type CrewStatus, type RitPlan, type TrackedCrew } from '../lib/crew-tracking';

const floorLabel = (f: number) => (f < 0 ? `지하${-f}층` : `${f}층`);
const shortName = (n: string) => n.replace(/\(.*?\)/g, '').replace(/식당가 B-12 /, '').replace(/^지하\d층 |^\d층 /, '').trim();
const COLORS = ['#38bdf8', '#a3e635', '#fbbf24', '#f472b6', '#2dd4bf', '#c084fc', '#fb923c'];

const STATUS_STYLE: Record<CrewStatus, string> = {
  mayday: 'bg-red-600 text-white animate-pulse',
  fall: 'bg-red-600 text-white animate-pulse',
  still_alarm: 'bg-red-600 text-white animate-pulse',
  comm_lost: 'bg-red-600 text-white',
  still_warning: 'bg-amber-500 text-black',
  active: 'bg-emerald-600/80 text-white',
  standby: 'bg-zinc-700 text-zinc-200',
  exited: 'bg-zinc-800 text-zinc-400',
};

function useNow(ms = 1000) {
  const [now, setNow] = React.useState(Date.now());
  React.useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(t);
  }, [ms]);
  return now;
}

function CopyButton({ text, label }: { text: string; label: string }) {
  const [ok, setOk] = React.useState(false);
  return (
    <button
      type="button"
      aria-label={label}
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

function CrewMap({ incident, floor, members, plans, colorOf, now }: { incident: IncidentState; floor: number; members: TrackedCrew[]; plans: RitPlan[]; colorOf: (id: string) => string; now: number }) {
  const fl = incident.scene.floors.find((f) => f.level === floor);
  if (!fl) return null;
  const rooms = fl.rooms;
  const stairs = incident.scene.stairs.filter((s) => s.fromFloor <= floor && s.toFloor >= floor);
  const xs = rooms.flatMap((r) => [r.bounds.x - r.bounds.width / 2, r.bounds.x + r.bounds.width / 2]);
  const zs = rooms.flatMap((r) => [r.bounds.z - r.bounds.depth / 2, r.bounds.z + r.bounds.depth / 2]);
  const minX = Math.min(...xs) - 3;
  const maxX = Math.max(...xs) + 3;
  const minZ = Math.min(...zs) - 4;
  const maxZ = Math.max(...zs) + 3;
  const W = 660;
  const k = W / (maxX - minX);
  const H = (maxZ - minZ) * k;
  const X = (x: number) => (x - minX) * k;
  const Z = (z: number) => (z - minZ) * k;
  const fires = incident.scene.fireZones.filter((z) => z.floor === floor);
  const here = members.filter((m) => m.floor === floor && m.status !== 'standby');
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full rounded-sm border border-zinc-800 bg-zinc-950" data-testid="crew-map">
      <defs>
        <marker id="rit-arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse">
          <path d="M0,0 L10,5 L0,10 z" fill="#dc2626" />
        </marker>
      </defs>
      {rooms.map((r) => {
        const x = X(r.bounds.x - r.bounds.width / 2);
        const y = Z(r.bounds.z - r.bounds.depth / 2);
        const w = r.bounds.width * k;
        const h = r.bounds.depth * k;
        return (
          <g key={r.id}>
            <rect x={x} y={y} width={w} height={h} fill="var(--color-zinc-800)" fillOpacity={0.55} stroke="var(--color-zinc-600)" />
            <text x={x + 4} y={y + 11} fontSize={9.5} fill="var(--color-zinc-400)">
              {shortName(r.name).slice(0, w > 110 ? 20 : 8)}
            </text>
          </g>
        );
      })}
      {fires.map((f) => (
        <circle key={f.id} cx={X(f.position[0])} cy={Z(f.position[2])} r={f.radiusMeters * k} fill={f.hasFlames ? '#f97316' : '#71717a'} fillOpacity={f.hasFlames ? 0.28 : 0.15} stroke={f.hasFlames ? '#f97316' : 'none'} strokeDasharray="3 2" />
      ))}
      {stairs.map((s) => (
        <g key={s.id}>
          <rect x={X(s.position.x - s.position.width / 2)} y={Z(s.position.z - s.position.depth / 2)} width={s.position.width * k} height={s.position.depth * k} fill="#064e3b" fillOpacity={0.5} stroke="#34d399" strokeDasharray="3 2" />
          <text x={X(s.position.x)} y={Z(s.position.z + s.position.depth / 2) + 10} textAnchor="middle" fontSize={9} fill="#6ee7b7">
            {s.name.replace('특별피난계단', '특피').replace('피난계단', '계단')}
          </text>
        </g>
      ))}
      {/* 대원 이동 경로 (발자국) */}
      {here.map((m) => {
        const pts = m.trail.filter((p) => p.floor === floor);
        if (pts.length < 2) return null;
        return <polyline key={`t-${m.id}`} points={pts.map((p) => `${X(p.x)},${Z(p.z)}`).join(' ')} fill="none" stroke={colorOf(m.id)} strokeOpacity={m.status === 'exited' ? 0.25 : 0.7} strokeWidth={1.6} strokeDasharray="2 2" />;
      })}
      {/* RIT 진입로 */}
      {plans
        .filter((p) => p.floor === floor)
        .map((p) => {
          const pts = p.route.filter((r) => r.floor === floor);
          return pts.length >= 2 ? (
            <polyline key={`r-${p.memberId}`} points={pts.map((r) => `${X(r.x)},${Z(r.z)}`).join(' ')} fill="none" stroke="#dc2626" strokeWidth={3.5} strokeOpacity={0.9} markerEnd="url(#rit-arrow)" data-testid="rit-route" />
          ) : null;
        })}
      {/* 현재 위치 + 오차 원 */}
      {here
        .filter((m) => m.status !== 'exited')
        .map((m) => {
          const emerg = isEmergency(m.status);
          const r = searchRadius(m, now).radiusM;
          const c = emerg ? '#dc2626' : colorOf(m.id);
          const left = X(m.x) > W * 0.72;
          return (
            <g key={`p-${m.id}`} data-testid="crew-dot" data-status={m.status}>
              <circle cx={X(m.x)} cy={Z(m.z)} r={r * k} fill={c} fillOpacity={emerg ? 0.22 : 0.12} stroke={c} strokeOpacity={0.8} strokeDasharray={emerg ? undefined : '4 3'} />
              {emerg && <circle cx={X(m.x)} cy={Z(m.z)} r={r * k} fill="none" stroke="#f87171" strokeWidth={2} className="animate-ping" style={{ transformOrigin: `${X(m.x)}px ${Z(m.z)}px` }} />}
              <circle cx={X(m.x)} cy={Z(m.z)} r={emerg ? 6 : 4.5} fill={c} stroke="var(--color-zinc-950)" strokeWidth={1.5} />
              <text x={X(m.x) + (left ? -8 : 8)} y={Z(m.z) - 6} textAnchor={left ? 'end' : 'start'} fontSize={10.5} fontWeight={700} fill={emerg ? '#fecaca' : 'var(--color-zinc-200)'} paintOrder="stroke" stroke="var(--color-zinc-950)" strokeWidth={3}>
                {m.unit} {m.role}
                {emerg ? ` · ${CREW_STATUS_LABEL[m.status]}` : ''}
              </text>
              <text x={X(m.x) + (left ? -8 : 8)} y={Z(m.z) + 6} textAnchor={left ? 'end' : 'start'} fontSize={9} fill="var(--color-zinc-400)">
                ±{Math.round(r)} m
              </text>
            </g>
          );
        })}
      <text x={W - 6} y={H - 6} textAnchor="end" fontSize={9} fill="var(--color-zinc-500)">
        ↑ 북 · 점선 원 = 오차 범위 · 점선 = 대원이 지나온 길 · 분홍 굵은 선 = RIT 진입로
      </text>
    </svg>
  );
}

function RitCard({ incident, plan, member, by, now }: { incident: IncidentState; plan: RitPlan; member: TrackedCrew; by: string; now: number }) {
  const alert = (incident.commandAlerts ?? []).find((a) => a.feedId === `crew:${member.id}` && (a.status === 'new' || a.status === 'relayed'));
  const act = (action: string) =>
    alert &&
    fetch(`/api/alerts/${alert.id}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action, by }) }).catch(() => undefined);
  const breakdown = errorBreakdown(member, now);
  return (
    <div data-testid="rit-card" className="rounded-sm border-2 border-red-500 bg-red-600/10 p-2">
      <div className="flex flex-wrap items-center gap-1.5">
        <span className={`rounded-xs px-1.5 py-px text-[10px] font-bold ${STATUS_STYLE[member.status]}`}>{CREW_STATUS_LABEL[member.status]}</span>
        <span className="text-[13px] font-bold text-zinc-50">
          {member.unit} {member.role}
          {member.name ? ` ${member.name}` : ''}
        </span>
        {member.demo && <span className="rounded-xs border border-zinc-700 px-1 text-[9px] text-zinc-400">시연</span>}
        <span className="ml-auto text-[11px] text-red-200">→ RIT {plan.ritUnit}</span>
      </div>
      <div className="mt-1 grid grid-cols-2 gap-1 text-[11px] sm:grid-cols-4">
        <div className="rounded-xs bg-zinc-900/70 p-1">
          <div className="text-[9.5px] text-zinc-500">위치</div>
          <b className="text-zinc-100">
            {floorLabel(plan.floor)} {shortName(plan.roomName)}
          </b>
        </div>
        <div className="rounded-xs bg-zinc-900/70 p-1">
          <div className="text-[9.5px] text-zinc-500">오차 반경 (수색 범위)</div>
          <b className="text-zinc-100">
            ±{Math.round(plan.radiusM)} m · {plan.areaM2} m²
          </b>
        </div>
        <div className="rounded-xs bg-zinc-900/70 p-1">
          <div className="text-[9.5px] text-zinc-500">진입로 거리</div>
          <b className="text-zinc-100">{plan.routeLengthM} m</b>
        </div>
        <div className="rounded-xs bg-zinc-900/70 p-1">
          <div className="text-[9.5px] text-zinc-500">RIT 도달 예상</div>
          <b className="text-zinc-100">
            {plan.etaMin[0]}~{plan.etaMin[1]}분
          </b>
        </div>
      </div>
      <div className="mt-1 text-[11px] text-zinc-300">
        진입로: <b className="text-zinc-100">{plan.entryLabel}</b> → {plan.routeText.join(' → ') || '진입 지점 부근'}
      </div>
      {plan.nearbyRooms.length > 0 && <div className="mt-0.5 text-[10.5px] text-zinc-400">오차 범위에 걸친 곳: {plan.nearbyRooms.map(shortName).join(', ')}</div>}
      {plan.fireNearby && <div className="mt-0.5 text-[10.5px] font-semibold text-orange-300">화점 인접: {plan.fireNearby} — 엄호 관창 확보</div>}

      <div className="mt-1.5 flex items-start gap-1.5 rounded-xs border border-zinc-700 bg-zinc-950 p-1.5 text-[11.5px] leading-snug text-amber-100" data-testid="rit-radio">
        <Radio className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-300" />
        <span className="flex-1">{plan.radio}</span>
        <CopyButton text={plan.radio} label="RIT 무전 문구 복사" />
      </div>
      {plan.selfRescueRadio && (
        <div className="mt-1 flex items-start gap-1.5 rounded-xs border border-zinc-800 bg-zinc-950 p-1.5 text-[11px] leading-snug text-sky-100">
          <span className="shrink-0 rounded-xs bg-sky-700 px-1 text-[9px] font-bold text-white">고립 대원에게</span>
          <span className="flex-1">{plan.selfRescueRadio}</span>
          <CopyButton text={plan.selfRescueRadio} label="탈출 방향 무전 문구 복사" />
        </div>
      )}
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
        {alert?.relayedAt && <span className="text-[10px] text-zinc-400">{new Date(alert.relayedAt).toLocaleTimeString('ko-KR', { hour12: false })} 전달</span>}
      </div>
      <details className="mt-1 text-[10px] text-zinc-400">
        <summary className="cursor-pointer text-zinc-300">오차 ±{Math.round(plan.radiusM)} m는 어떻게 나왔나</summary>
        <ul className="mt-0.5 space-y-0.5">
          {breakdown.map((b) => (
            <li key={b.label}>
              <b className="text-zinc-200">
                {b.label} {b.m} m
              </b>{' '}
              — {b.note}
            </li>
          ))}
        </ul>
      </details>
    </div>
  );
}

export function CrewTrackingWorkspace({ incident, by }: { incident: IncidentState; by: string }) {
  const now = useNow();
  const tracking = incident.crewTracking;
  const a = incident.crewAssessment;
  const members = React.useMemo(() => {
    const ms = tracking?.members ?? [];
    const order = a?.order ?? ms.map((m) => m.id);
    return [...ms].sort((x, y) => order.indexOf(x.id) - order.indexOf(y.id));
  }, [tracking, a]);
  const colorOf = React.useCallback((id: string) => COLORS[Math.max(0, (tracking?.members ?? []).findIndex((m) => m.id === id)) % COLORS.length], [tracking]);
  const plans = a?.plans ?? [];
  const floors = incident.scene.floors.map((f) => f.level);
  const autoFloor = plans[0]?.floor ?? members.find((m) => m.status !== 'standby' && m.status !== 'exited')?.floor ?? floors[0];
  const [pick, setPick] = React.useState<number | null>(null);
  const floor = pick ?? autoFloor;
  const [showLink, setShowLink] = React.useState(false);
  const [info, setInfo] = React.useState<{ ips: string[]; httpPort: number; httpsPort: number | null } | null>(null);
  React.useEffect(() => {
    if (!showLink) return;
    fetch('/api/server-info')
      .then((r) => r.json())
      .then(setInfo)
      .catch(() => setInfo(null));
  }, [showLink]);
  const urls = info?.ips.length
    ? info.ips.map((ip) => (info.httpsPort ? `https://${ip}:${info.httpsPort}/crew` : `http://${ip}:${info.httpPort}/crew`))
    : [`${window.location.origin}/crew`];
  const demoOn = members.some((m) => m.demo);
  const [mode, setMode] = React.useState<'phone' | 'app'>('phone');
  const missing = (incident.phoneLocate?.members ?? []).filter((m) => m.status === 'missing').length;
  const startDemo = () => fetch('/api/crew/demo/start', { method: 'POST' }).catch(() => undefined);
  const stopDemo = () => fetch('/api/crew/demo/stop', { method: 'POST' }).catch(() => undefined);

  return (
    <div data-testid="crew-workspace" className="flex h-full flex-col overflow-hidden bg-zinc-950 text-zinc-200">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-800 px-3 py-2">
        <div>
          <div className="flex items-center gap-2">
            <Footprints className="h-4 w-4 text-red-300" />
            <h2 className="text-sm font-semibold text-zinc-100">대원 위치 추적 · RIT</h2>
            <span className="text-[10.5px] text-zinc-500">
              안에 <b className="text-zinc-200">{a?.inside ?? 0}명</b> · 위급 <b className={a?.emergencies ? 'text-red-300' : 'text-zinc-200'}>{a?.emergencies ?? 0}</b> · 예비 경보 {a?.warnings ?? 0} · 탈출 {a?.exited ?? 0}
            </span>
          </div>
          <div className="mt-0.5 text-[10.5px] text-zinc-500">
            {mode === 'phone'
              ? '미확인 대원의 휴대전화 번호로 통신사 측위(기지국·GPS·와이파이) 조회 → 도면·투입 층·마지막 무전 위치와 겹쳐 RIT 수색 순서 (SOP 104 2.4 · 204)'
              : '보조 수단: 대원 휴대폰 앱의 걸음·방향 센서로 위치를 이어 그림 → 움직임 없음·쓰러짐·MAYDAY·통신 두절 시 RIT 진입로 (SOP 100 4.6 · 104 2.4 · 204)'}
          </div>
        </div>
        <div className="flex items-center gap-1.5">
          <div className="mr-2 flex overflow-hidden rounded-xs border border-zinc-700 text-[11px]">
            <button type="button" data-testid="crew-mode-phone" onClick={() => setMode('phone')} className={`px-2 py-1 ${mode === 'phone' ? 'bg-red-500 font-semibold text-black' : 'text-zinc-300 hover:bg-zinc-800'}`}>
              번호로 찾기{missing ? ` · 미확인 ${missing}` : ''}
            </button>
            <button type="button" data-testid="crew-mode-app" onClick={() => setMode('app')} className={`px-2 py-1 ${mode === 'app' ? 'bg-red-500 font-semibold text-black' : 'text-zinc-300 hover:bg-zinc-800'}`}>
              앱 걸음 추적 (보조)
            </button>
          </div>
          {mode === 'app' && (
          <>
          <button type="button" onClick={() => setShowLink((v) => !v)} className="inline-flex items-center gap-1 rounded-xs border border-zinc-700 px-2 py-1 text-[11px] text-zinc-200 hover:bg-zinc-800">
            <Link2 className="h-3.5 w-3.5" /> 대원 휴대폰 연결
          </button>
          {demoOn ? (
            <button type="button" onClick={stopDemo} className="inline-flex items-center gap-1 rounded-xs border border-zinc-700 px-2 py-1 text-[11px] text-zinc-200 hover:bg-zinc-800">
              <Square className="h-3.5 w-3.5" /> 시연 종료
            </button>
          ) : (
            <button type="button" onClick={startDemo} data-testid="crew-demo-start" className="inline-flex items-center gap-1 rounded-xs bg-red-600 px-2 py-1 text-[11px] font-semibold text-white hover:bg-red-500">
              <Play className="h-3.5 w-3.5" /> 시연 (진입 대원 3명)
            </button>
          )}
          </>
          )}
        </div>
      </div>

      {mode === 'app' && showLink && (
        <div className="border-b border-zinc-800 bg-zinc-900/60 px-3 py-2 text-[11px] text-zinc-300">
          진입 대원 휴대폰(같은 와이파이·핫스팟)에서 열기:{' '}
          {urls.map((u) => (
            <code key={u} className="mr-2 rounded-xs bg-zinc-950 px-1 text-sky-200">
              {u}
            </code>
          ))}
          <div className="mt-0.5 text-zinc-500">https 주소는 '안전하지 않음' 경고가 나오면 '계속'을 누르세요 (센서·GPS는 https에서만 동작). 휴대폰은 방화복 안쪽 가슴 주머니에 세워 넣고 화면 켜둠 유지.</div>
        </div>
      )}

      <div className="min-h-0 flex-1 overflow-y-auto p-3">
        {mode === 'phone' ? (
          <PhoneLocatePanel incident={incident} by={by} />
        ) : (
        <>
        {!members.length ? (
          <div className="rounded-sm border border-dashed border-zinc-700 p-6 text-center text-[12px] text-zinc-400">
            아직 연결된 대원 휴대폰이 없습니다. '대원 휴대폰 연결' 주소를 진입 대원 휴대폰에서 열거나, '시연'을 눌러 보세요.
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-3 xl:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
            <div>
              <div className="mb-1 flex gap-1">
                {floors.map((f) => {
                  const n = members.filter((m) => m.floor === f && m.status !== 'exited' && m.status !== 'standby').length;
                  const e = members.some((m) => m.floor === f && isEmergency(m.status));
                  return (
                    <button
                      key={f}
                      type="button"
                      onClick={() => setPick(f)}
                      className={`rounded-xs border px-1.5 py-0.5 text-[10.5px] ${f === floor ? 'border-red-400 bg-red-500/20 text-red-100' : e ? 'border-red-600 text-red-300' : 'border-zinc-700 text-zinc-400'}`}
                    >
                      {floorLabel(f)} {n ? `· ${n}명` : ''}
                    </button>
                  );
                })}
                {pick !== null && (
                  <button type="button" onClick={() => setPick(null)} className="ml-auto text-[10px] text-zinc-500 hover:text-zinc-300">
                    위급 층 자동
                  </button>
                )}
              </div>
              <CrewMap incident={incident} floor={floor} members={members} plans={plans} colorOf={colorOf} now={now} />

              {a && a.rollCall.length > 0 && (
                <div data-testid="crew-rollcall" className="mt-2 rounded-sm border border-zinc-800 bg-zinc-900/50 p-2">
                  <div className="flex items-center gap-1 text-[11.5px] font-semibold text-zinc-200">
                    <Users className="h-3.5 w-3.5" /> 인원점검 (휴대폰 기준) — 아직 안에 {a.rollCall.length}명
                  </div>
                  <div className="mt-1 flex flex-wrap gap-1">
                    {a.rollCall.map((r) => (
                      <span key={r.id} className={`rounded-xs px-1.5 py-0.5 text-[10.5px] ${isEmergency(r.status) ? 'bg-red-600/30 text-red-100' : 'bg-zinc-800 text-zinc-300'}`}>
                        {r.label} · {floorLabel(r.floor)} {r.place}
                      </span>
                    ))}
                  </div>
                  <div className="mt-0.5 text-[9.5px] text-zinc-500">긴급탈출 2차 전파 후 인원점검(SOP 104 2.3)에 대조 — 휴대폰이 없는 대원은 무전으로 확인</div>
                </div>
              )}
            </div>

            <div className="space-y-2">
              {plans.map((p) => {
                const m = members.find((x) => x.id === p.memberId);
                return m ? <RitCard key={p.memberId} incident={incident} plan={p} member={m} by={by} now={now} /> : null;
              })}
              <div className="space-y-1">
                {members.map((m) => {
                  const silent = Math.max(0, Math.round((now - Date.parse(m.lastHeartbeatAt)) / 1000));
                  const still = Math.max(0, Math.round((now - Date.parse(m.lastMoveAt)) / 1000));
                  return (
                    <div key={m.id} data-testid="crew-member" data-status={m.status} className="flex items-center gap-2 rounded-sm border border-zinc-800 bg-zinc-900/60 p-1.5">
                      <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: colorOf(m.id) }} />
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1">
                          <span className="text-[12px] font-semibold text-zinc-100">
                            {m.unit} {m.role}
                          </span>
                          <span className={`rounded-xs px-1 text-[9.5px] font-bold ${STATUS_STYLE[m.status]}`}>{CREW_STATUS_LABEL[m.status]}</span>
                        </div>
                        <div className="text-[10.5px] text-zinc-400">
                          {m.status === 'standby'
                            ? '진입 지점 선택 전'
                            : m.status === 'exited'
                              ? `탈출 ${m.exitedAt ? new Date(m.exitedAt).toLocaleTimeString('ko-KR', { hour12: false }) : ''}`
                              : `${floorLabel(m.floor)} ${shortName(a?.rollCall.find((r) => r.id === m.id)?.place ?? '')} · ±${Math.round(m.errM)} m · ${Math.round(m.distanceM)} m 이동 · 정지 ${still}초 · 신호 ${silent}초 전`}
                          {typeof m.battery === 'number' && ` · 배터리 ${Math.round(m.battery * 100)}%`}
                          {m.floorBasis === 'manual' && ' · 층=대원 입력'}
                        </div>
                      </div>
                      {m.status === 'still_warning' && <Siren className="h-4 w-4 shrink-0 text-amber-400" />}
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        )}

        <details className="mt-3 rounded-sm border border-zinc-800 bg-zinc-900/40 p-2 text-[10.5px] text-zinc-400" data-testid="crew-accuracy">
          <summary className="flex cursor-pointer items-center gap-1 text-[11.5px] font-semibold text-zinc-200">
            <Info className="h-3.5 w-3.5" /> 정확도(오차 범위)와 한계
          </summary>
          <table className="mt-1.5 w-full text-left">
            <thead className="text-zinc-500">
              <tr>
                <th className="pr-2 font-normal">상황</th>
                <th className="pr-2 font-normal">방법</th>
                <th className="font-normal">오차</th>
              </tr>
            </thead>
            <tbody className="text-zinc-300">
              <tr>
                <td className="pr-2">건물 밖·개방 공간</td>
                <td className="pr-2">휴대폰 GPS</td>
                <td>보통 ±5 m 안팎 (15 m보다 나쁘면 안 씀)</td>
              </tr>
              <tr>
                <td className="pr-2">진입 직후</td>
                <td className="pr-2">진입 지점(도면 계단·출입구)</td>
                <td>±2~3 m</td>
              </tr>
              <tr>
                <td className="pr-2">건물 안·지하 걸어서 이동</td>
                <td className="pr-2">걸음 추정 항법(PDR)</td>
                <td>이동 거리의 약 5% 누적 (50 m → ±2.5 m 추가, 100 m → ±5 m 추가)</td>
              </tr>
              <tr>
                <td className="pr-2">철골·전기설비 근처</td>
                <td className="pr-2">방향 센서 흔들림</td>
                <td>이동 거리의 약 8%</td>
              </tr>
              <tr>
                <td className="pr-2">기어가기·포복</td>
                <td className="pr-2">걸음이 안 잡힘</td>
                <td>위치는 멈춘 채 초당 0.4 m씩 오차 증가</td>
              </tr>
              <tr>
                <td className="pr-2">계단 도착 버튼</td>
                <td className="pr-2">도면 계단 위치로 보정</td>
                <td>±2 m로 되돌림</td>
              </tr>
              <tr>
                <td className="pr-2">층</td>
                <td className="pr-2">진입 층 + 대원 층 버튼</td>
                <td>버튼을 안 누르면 틀릴 수 있음 (브라우저는 기압계 못 씀)</td>
              </tr>
            </tbody>
          </table>
          <ul className="mt-1.5 space-y-0.5">
            <li>· 휴대폰 화면이 꺼지거나 다른 앱으로 가면 브라우저가 센서를 멈춥니다 → '통신 두절'로 표시. 실제 배치는 전용 앱(백그라운드 동작·기압계로 층 판단)을 권장.</li>
            <li>· 오차 반경은 연구에서 측정된 휴대폰 PDR 오차(이동 거리의 3~5%)를 보수적으로 잡은 추정치입니다. 실제 오차는 휴대폰 기종·넣는 위치·걸음걸이에 따라 다릅니다.</li>
            <li>· 열·물에 의한 휴대폰 고장, 배터리 소모가 있으므로 개인용 안전경보장치(PASS)·무전을 대신하지 않고 보조합니다.</li>
          </ul>
          <div className="mt-1 flex flex-wrap gap-1">
            {['SOP 100 4.6 신속동료구조팀(RIT)', 'SOP 104 2.4 미확인 대원 → RIT 투입', 'SOP 204 대원고립상황 대응절차'].map((b) => (
              <span key={b} className="inline-flex items-center gap-0.5 rounded-xs border border-zinc-700 px-1 font-mono text-[9px] text-zinc-400">
                <BookOpen className="h-2.5 w-2.5" />
                {b}
              </span>
            ))}
          </div>
        </details>
        </>
        )}
      </div>
    </div>
  );
}
