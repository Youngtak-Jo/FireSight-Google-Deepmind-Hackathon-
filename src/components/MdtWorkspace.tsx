import { crewShort } from '../lib/crew';
import { initialDetector, stepDetector, PHASE_KO, type ArrivalTarget, type DetectorPhase, type DetectorState, type PositionFix } from '../lib/auto-arrival';
import { haversine } from '../lib/vehicle-placement';
import { VehicleArt, type VehicleArtKind } from './VehicleArt';
import * as React from 'react';
import {
  Navigation,
  Siren,
  Hospital,
  ShieldAlert,
  Clock,
  Route as RouteIcon,
  Bus,
  CornerDownRight,
  Scale,
  RefreshCw,
  TriangleAlert,
  Volume2,
  VolumeX,
  Play,
  Square,
  LocateFixed,
  WifiOff,
  FileText,
  BedDouble,
} from 'lucide-react';
import type { IncidentState, ResponseUnit } from '../lib/incident-engine';
import type { EmergencyPlan, Maneuver, RouteAnalysis } from '../lib/emergency-routing';
import { buildRouteLine, buildCues, dueAnnouncements, locateOnRoute, nextCue, pointAt, startText, type LngLat } from '../lib/mdt-voice';
import {
  saveRoute,
  loadRoute,
  saveDispatchCards,
  loadDispatchCards,
  isNetworkFailure,
  ageText,
  type DispatchCard,
} from '../lib/mdt-offline';

type Mission = 'dispatch' | 'transport';

interface MdtResponse {
  fetchedAt: string;
  unit: ResponseUnit;
  mission: Mission;
  origin: { lat: number; lng: number; label: string };
  destination: { lat: number; lng: number; label: string };
  plan: EmergencyPlan;
  lastMile: { ok: boolean; text: string } | null;
  busLanes: { status: string; message?: string };
  routeCount: number;
}

interface HospitalHit {
  name: string;
  address: string;
  phone?: string;
  lat: number;
  lng: number;
  distanceM: number;
  division?: string;
  beds?: {
    erBeds: number | null;
    ct: boolean | null;
    mri: boolean | null;
    angio: boolean | null;
    ventilator: boolean | null;
    updatedAt?: string;
  } | null;
}

/** 한국어 음성 (브라우저 내장) */
function speak(text: string) {
  try {
    const synth = window.speechSynthesis;
    if (!synth) return;
    const u = new SpeechSynthesisUtterance(text);
    u.lang = 'ko-KR';
    u.rate = 1.05;
    const ko = synth.getVoices().find((v) => v.lang?.startsWith('ko'));
    if (ko) u.voice = ko;
    synth.speak(u);
  } catch {
    /* 음성 미지원 */
  }
}

function stopSpeaking() {
  try {
    window.speechSynthesis?.cancel();
  } catch {
    /* 없음 */
  }
}

const STATE_COLOR: Record<number, string> = { 1: '#ef4444', 2: '#f97316', 3: '#eab308', 4: '#22c55e', 6: '#a855f7', 0: '#a1a1aa' };
const STATE_KO: Record<number, string> = { 0: '정보 없음', 1: '정체', 2: '지체', 3: '서행', 4: '원활', 6: '통행 불가' };

const fmt = (s: number) => {
  const m = Math.floor(s / 60);
  const r = Math.round(s % 60);
  return m ? `${m}분 ${r}초` : `${r}초`;
};
const km = (m: number) => (m >= 1000 ? `${(m / 1000).toFixed(1)}km` : `${Math.round(m)}m`);

const MANEUVER_STYLE: Record<Maneuver['kind'], string> = {
  central_bus_lane: 'border-sky-500/60 bg-sky-950/40',
  curb_bus_lane: 'border-sky-500/40 bg-sky-950/20',
  cross_center: 'border-amber-500/60 bg-amber-950/30',
  yield: 'border-orange-500/50 bg-orange-950/20',
  overtake: 'border-zinc-600 bg-zinc-900',
  speed: 'border-zinc-600 bg-zinc-900',
  signal: 'border-red-500/50 bg-red-950/25',
  blocked: 'border-purple-500/60 bg-purple-950/30',
  last_mile: 'border-red-500/60 bg-red-950/30',
};

function RouteMap({
  plan,
  origin,
  destination,
  vehicle,
}: {
  plan: EmergencyPlan;
  origin: MdtResponse['origin'];
  destination: MdtResponse['destination'];
  vehicle?: LngLat | null;
}) {
  const all: RouteAnalysis[] = [plan.best, ...plan.alternatives];
  const pts = all.flatMap((a) => a.segments.flatMap((s) => s.path)).concat([[origin.lng, origin.lat], [destination.lng, destination.lat]]);
  if (!pts.length) return null;
  const lat0 = pts.reduce((s, p) => s + p[1], 0) / pts.length;
  const kx = Math.cos((lat0 * Math.PI) / 180);
  const xs = pts.map((p) => p[0] * kx);
  const ys = pts.map((p) => p[1]);
  const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
  const W = 1000, H = 640, pad = 40;
  const sc = Math.min((W - 2 * pad) / Math.max(maxX - minX, 1e-6), (H - 2 * pad) / Math.max(maxY - minY, 1e-6));
  const P = (lng: number, lat: number) => [pad + (lng * kx - minX) * sc, H - pad - (lat - minY) * sc] as const;
  const d = (path: Array<[number, number]>) => path.map(([x, y], i) => `${i ? 'L' : 'M'}${P(x, y)[0].toFixed(1)},${P(x, y)[1].toFixed(1)}`).join(' ');
  const o = P(origin.lng, origin.lat);
  const t = P(destination.lng, destination.lat);
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="h-full w-full" data-testid="mdt-route-map">
      <rect width={W} height={H} fill="#09090b" />
      {plan.alternatives.map((a) =>
        a.segments.map((s, i) => <path key={`alt-${a.index}-${i}`} d={d(s.path)} stroke="#3f3f46" strokeWidth={6} fill="none" strokeLinecap="round" />)
      )}
      {plan.best.segments.map((s, i) =>
        s.busLane ? (
          <path key={`bl-${i}`} d={d(s.path)} stroke={s.busLane === 'central' ? '#38bdf8' : '#7dd3fc'} strokeWidth={16} fill="none" strokeLinecap="round" opacity={0.55} />
        ) : null
      )}
      {plan.best.segments.map((s, i) => (
        <path key={`seg-${i}`} d={d(s.path)} stroke={STATE_COLOR[s.state] ?? '#a1a1aa'} strokeWidth={7} fill="none" strokeLinecap="round" />
      ))}
      <circle cx={o[0]} cy={o[1]} r={13} fill="#fafafa" stroke="#09090b" strokeWidth={3} />
      <text x={o[0] + 18} y={o[1] + 6} fill="#fafafa" fontSize={22} fontWeight={700}>
        출발 · {origin.label}
      </text>
      <circle cx={t[0]} cy={t[1]} r={15} fill="#ef4444" stroke="#fff" strokeWidth={3} />
      <text x={t[0] + 20} y={t[1] + 7} fill="#fecaca" fontSize={22} fontWeight={700}>
        도착 · {destination.label}
      </text>
      {vehicle && (
        <g data-testid="mdt-vehicle">
          <circle cx={P(vehicle[0], vehicle[1])[0]} cy={P(vehicle[0], vehicle[1])[1]} r={22} fill="#f59e0b" opacity={0.25} />
          <circle cx={P(vehicle[0], vehicle[1])[0]} cy={P(vehicle[0], vehicle[1])[1]} r={11} fill="#f59e0b" stroke="#fff" strokeWidth={3} />
        </g>
      )}
    </svg>
  );
}

export function MdtWorkspace({ incident }: { incident: IncidentState }) {
  const units = React.useMemo(
    () => incident.scene.stagingCandidates.flatMap((s) => (s.units ?? []).map((u) => ({ u, staging: s.label.split('—')[0].trim() }))),
    [incident.scene.stagingCandidates]
  );
  const [callSign, setCallSign] = React.useState<string>('');
  const [mission, setMission] = React.useState<Mission>('dispatch');
  const [hospitals, setHospitals] = React.useState<HospitalHit[] | null>(null);
  const [hospital, setHospital] = React.useState<HospitalHit | null>(null);
  const [data, setData] = React.useState<MdtResponse | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [loading, setLoading] = React.useState(false);
  const [hospitalNote, setHospitalNote] = React.useState<string | null>(null);
  const [offlineSince, setOfflineSince] = React.useState<string | null>(null);
  const [voiceOn, setVoiceOn] = React.useState(false);
  const [simOn, setSimOn] = React.useState(false);
  const [gpsOn, setGpsOn] = React.useState(false);
  const [along, setAlong] = React.useState<number | null>(null);
  const [vehicle, setVehicle] = React.useState<LngLat | null>(null);
  const [offRouteM, setOffRouteM] = React.useState<number | null>(null);
  const spokenRef = React.useRef({ spoken: new Set<string>() });

  // 출동 지령 카드: 사건 상태가 바뀔 때마다 이 단말기에 저장 (통신 두절 대비)
  const liveCards = React.useMemo<DispatchCard[]>(() => {
    const fz = incident.scene.fireZones[0];
    const floorName = (lv: number) => incident.scene.floors.find((f) => f.level === lv)?.name ?? (lv < 0 ? `지하${-lv}층` : `${lv}층`);
    return incident.scene.stagingCandidates.flatMap((s) =>
      (s.units ?? []).map((u) => {
        const h = s.placement?.hydrants.find((x) => x.assignedTo?.split(', ').includes(u.callSign));
        return {
          callSign: u.callSign,
          kind: u.kind,
          role: u.role,
          stagingLabel: s.label.split('—')[0].trim(),
          building: incident.building?.name ?? '',
          address: incident.building?.address ?? '',
          responseLevel: incident.responseLevel && incident.responseLevel.level > 0 ? incident.responseLevel.label : undefined,
          fire: fz ? `${floorName(fz.floor)} ${fz.areaLabel} — ${fz.hasFlames ? '화염·연기' : '연기'}` : undefined,
          people: `구조대상자 ${incident.peopleSummary.totalReported}명${incident.peopleSummary.unknownLocationCount ? ` (위치 미상 ${incident.peopleSummary.unknownLocationCount}명)` : ''}`,
          crew: crewShort(u),
          hydrant: h ? `${h.kind} 소화전 ${h.distanceM}m${h.detail ? ` · ${h.detail}` : ''} (호스 약 ${h.hoses}본)` : undefined,
          trafficControl: s.placement?.trafficControl,
          warnings: (s.placement?.warnings ?? []).slice(0, 2),
          savedAt: new Date().toISOString(),
        };
      })
    );
  }, [incident]);
  React.useEffect(() => {
    if (liveCards.length) saveDispatchCards(liveCards);
  }, [liveCards]);
  const cards = liveCards.length ? liveCards : loadDispatchCards();
  const card = cards.find((c) => c.callSign === callSign) ?? null;
  // 이 차의 배치 안내 (선착대·후착대, 도착 순서 기준)
  const guide = incident.arrivalGuide?.items.find((i) => i.callSign === callSign) ?? null;
  const [arriveBusy, setArriveBusy] = React.useState(false);
  const reportArrival = React.useCallback(
    async (action: 'arrive' | 'place' | 'undo', extra?: Record<string, unknown>) => {
      if (!guide) return;
      setArriveBusy(true);
      try {
        await fetch('/api/placement/arrival', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ callSign: guide.callSign, action, ...extra }),
        });
        if (action === 'arrive')
          speak(`${extra?.auto ? '현장 도착 자동 기록. ' : ''}${guide.tag}. ${guide.slotLabel}. ${guide.position}.`);
      } finally {
        setArriveBusy(false);
      }
    },
    [guide]
  );

  // ---- 자동 현장 도착: 배치 자리 근처에 와서 멈추면 도착으로 기록 ----
  const [autoOn, setAutoOn] = React.useState<boolean>(() => {
    try {
      return localStorage.getItem('firesight.mdt.autoArrive') !== 'off';
    } catch {
      return true;
    }
  });
  const toggleAuto = () => {
    setAutoOn((v) => {
      try {
        localStorage.setItem('firesight.mdt.autoArrive', v ? 'off' : 'on');
      } catch {
        /* 저장 못 해도 동작 */
      }
      return !v;
    });
  };
  const [autoStatus, setAutoStatus] = React.useState<{
    phase: DetectorPhase | 'no_permission' | 'waiting_fix' | 'paused';
    distanceM?: number;
    accuracyM?: number | null;
    dwellLeftMs?: number | null;
  } | null>(null);
  const detectorRef = React.useRef<DetectorState>(initialDetector());
  // 잘못된 자동 기록을 되돌리면, 그 자리를 한 번 벗어날 때까지 다시 감지하지 않는다
  const pausedRef = React.useRef(false);
  const sendingRef = React.useRef(false);
  const target: ArrivalTarget | null =
    guide?.slotCoordinates && mission === 'dispatch'
      ? { ...guide.slotCoordinates, radiusM: guide.arrivalRadiusM ?? 50, label: guide.slotLabel }
      : null;
  const targetKey = target ? `${callSign}|${guide?.slotId}|${target.lat.toFixed(6)},${target.lng.toFixed(6)}` : '';
  const autoActive = autoOn && !!target && guide?.status === 'en_route';
  React.useEffect(() => {
    detectorRef.current = initialDetector();
    setAutoStatus(null);
  }, [targetKey]);

  const lastFixRef = React.useRef<{ fix: PositionFix; at: number } | null>(null);
  const feedFix = React.useCallback(
    (fix: PositionFix, repeat = false) => {
      if (!autoActive || !target || !guide) return;
      if (!repeat) lastFixRef.current = { fix, at: Date.now() };
      if (pausedRef.current) {
        const d = haversine(fix, target);
        if (d > target.radiusM * 2) pausedRef.current = false;
        else {
          setAutoStatus({ phase: 'paused', distanceM: Math.round(d), accuracyM: fix.accuracyM });
          return;
        }
      }
      const r = stepDetector(detectorRef.current, fix, target);
      detectorRef.current = r.state;
      setAutoStatus({ phase: r.phase, distanceM: r.distanceM, accuracyM: fix.accuracyM, dwellLeftMs: r.dwellLeftMs });
      if (r.arrivedNow && !sendingRef.current) {
        sendingRef.current = true;
        void reportArrival('arrive', { auto: true, distanceM: r.distanceM, accuracyM: fix.accuracyM ?? undefined }).finally(() => {
          sendingRef.current = false;
        });
      }
    },
    [autoActive, target?.lat, target?.lng, target?.radiusM, guide, reportArrival]
  );

  // 화면이 갱신돼도 위치 감시를 다시 시작하지 않도록 최신 함수를 ref로 넘긴다
  const feedRef = React.useRef(feedFix);
  feedRef.current = feedFix;

  // 단말기 위치 (경로 안내 GPS와 별개로 동작)
  React.useEffect(() => {
    if (!autoActive) return;
    if (!('geolocation' in navigator)) {
      setAutoStatus({ phase: 'no_permission' });
      return;
    }
    setAutoStatus((s) => s ?? { phase: 'waiting_fix' });
    const id = navigator.geolocation.watchPosition(
      (pos) =>
        feedRef.current({
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
          accuracyM: pos.coords.accuracy,
          speedMps: pos.coords.speed,
          t: pos.timestamp || Date.now(),
        }),
      (err) => {
        if (err.code === err.PERMISSION_DENIED) setAutoStatus({ phase: 'no_permission' });
      },
      { enableHighAccuracy: true, maximumAge: 1000, timeout: 20000 }
    );
    return () => navigator.geolocation.clearWatch(id);
  }, [autoActive]);

  React.useEffect(() => {
    if (!callSign && cards.length) setCallSign(cards[0].callSign);
  }, [cards, callSign]);

  React.useEffect(() => {
    if (mission !== 'transport' || hospitals) return;
    fetch('/api/mdt/hospitals')
      .then((r) => r.json())
      .then((j) => {
        if (j.hospitals) {
          setHospitals(j.hospitals);
          setHospitalNote(j.note ?? null);
        } else setError(j.error || '병원을 찾지 못했습니다.');
      })
      .catch(() => setError('병원 검색 실패'));
  }, [mission, hospitals]);

  const load = React.useCallback(async () => {
    if (!callSign) return;
    if (mission === 'transport' && !hospital) {
      setData(null);
      return;
    }
    setLoading(true);
    setError(null);
    let status: number | null = null;
    try {
      const r = await fetch('/api/mdt/route', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ callSign, mission, hospital }),
      });
      status = r.status;
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`);
      setData(j);
      setOfflineSince(null);
      saveRoute(callSign, mission, j);
    } catch (e: any) {
      // 통신이 끊기면 이 단말기에 저장된 마지막 경로를 보여 준다
      const cached = isNetworkFailure(status) ? loadRoute<MdtResponse>(callSign, mission) : null;
      if (cached) {
        setData(cached.data);
        setOfflineSince(cached.savedAt);
      } else {
        setError(isNetworkFailure(status) ? '통신이 끊겼고 이 차량의 저장된 경로가 없습니다. 지령 카드와 무전으로 출동하세요.' : String(e?.message || e));
        setData(null);
      }
    } finally {
      setLoading(false);
    }
  }, [callSign, mission, hospital]);

  React.useEffect(() => {
    void load();
  }, [load]);

  // ---- 음성 안내·주행 시뮬레이션·GPS ----
  const line = React.useMemo(() => (data ? buildRouteLine(data.plan.best.segments) : null), [data]);
  const cues = React.useMemo(() => (data && line ? buildCues(data.plan, line) : []), [data, line]);
  const arrivalText = React.useMemo(() => {
    const base = data?.lastMile?.text;
    if (!guide || data?.mission === 'transport') return base;
    const g = `배치 안내: ${guide.slotLabel}, ${guide.position}.`;
    return base ? `${base} ${g}` : g;
  }, [data, guide]);

  // 경로가 바뀌면 안내 상태 초기화
  React.useEffect(() => {
    spokenRef.current = { spoken: new Set() };
    setAlong(null);
    setVehicle(null);
    setSimOn(false);
    setOffRouteM(null);
  }, [data]);

  const startVoice = React.useCallback(() => {
    if (!data) return;
    setVoiceOn(true);
    speak(startText(data.plan, data.destination.label, data.unit.callSign));
  }, [data]);

  const onProgress = React.useCallback(
    (a: number) => {
      if (!line) return;
      setAlong(a);
      const texts = dueAnnouncements(cues, line, a, spokenRef.current, arrivalText);
      if (voiceOn) texts.forEach(speak);
    },
    [line, cues, voiceOn, arrivalText]
  );

  // 주행 시뮬레이션: 긴급 기동 평균 속도의 8배로 경로를 따라 이동 (시연·훈련용)
  React.useEffect(() => {
    if (!simOn || !line || !data) return;
    const mps = (data.plan.best.distanceM / Math.max(1, data.plan.best.emergencyS)) * 8;
    let a = along ?? 0;
    const id = window.setInterval(() => {
      a = Math.min(line.totalM, a + mps * 0.25);
      setVehicle(pointAt(line, a));
      onProgress(a);
      if (a >= line.totalM) setSimOn(false);
    }, 250);
    return () => window.clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [simOn, line, data]);

  // GPS 따라가기 (단말기 위치 권한 필요)
  React.useEffect(() => {
    if (!gpsOn || !line || !('geolocation' in navigator)) return;
    let warned = false;
    const id = navigator.geolocation.watchPosition(
      (pos) => {
        const p: LngLat = [pos.coords.longitude, pos.coords.latitude];
        setVehicle(p);
        const loc = locateOnRoute(line, p);
        setOffRouteM(Math.round(loc.offM));
        if (loc.offM > 80) {
          if (!warned && voiceOn) speak('경로를 벗어났습니다. 다시 탐색합니다.');
          warned = true;
          void load();
          return;
        }
        onProgress(loc.alongM);
      },
      () => setGpsOn(false),
      { enableHighAccuracy: true, maximumAge: 2000, timeout: 15000 }
    );
    return () => navigator.geolocation.clearWatch(id);
  }, [gpsOn, line, onProgress, voiceOn, load]);

  // 주행 시뮬레이션 위치도 자동 도착 감지에 넣는다 (시연·훈련)
  React.useEffect(() => {
    if (!vehicle || gpsOn) return;
    feedRef.current({ lat: vehicle[1], lng: vehicle[0], accuracyM: 5, t: Date.now() });
  }, [vehicle, gpsOn]);
  // 멈춰 있으면 단말기가 새 위치를 잘 안 보낸다. 새 위치가 2초 넘게 없고, 마지막 위치에서 단말기가
  // 움직이는 속도를 알려 주지 않았으면 '그 자리에 서 있음'으로 보고 마지막 위치를 1초마다 다시 넣어
  // 정차 시간이 흐르게 한다. (마지막 위치가 30초보다 오래됐거나 흐리면 넣지 않음)
  React.useEffect(() => {
    if (!autoActive) return;
    const id = window.setInterval(() => {
      const last = lastFixRef.current;
      if (!last) return;
      const age = Date.now() - last.at;
      const deviceMoving = last.fix.speedMps != null && last.fix.speedMps > 2.5;
      if (age < 2000 || age > 30000 || deviceMoving || (last.fix.accuracyM ?? 0) > 30) return;
      feedRef.current({ ...last.fix, speedMps: null, t: Date.now() }, true);
    }, 1000);
    return () => window.clearInterval(id);
  }, [autoActive]);

  const upcoming = along != null ? nextCue(cues, along) : null;

  if (!units.length && !cards.length) {
    return (
      <div className="flex h-full items-center justify-center bg-zinc-950 p-6 text-center text-sm text-zinc-400">
        출동 차량이 정해지면 MDT 경로 안내가 열립니다. (데모 3: 코엑스로 시험해 보세요)
      </div>
    );
  }

  const plan = data?.plan;
  const saved = plan ? Math.max(0, plan.best.normalS - plan.best.emergencyS) : 0;

  return (
    <div data-testid="mdt-workspace" className="flex h-full w-full flex-col overflow-hidden bg-zinc-950 text-zinc-100">
      {/* 차량·임무 선택 */}
      <div className="shrink-0 space-y-2 border-b border-zinc-800 p-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 text-sm font-bold text-red-400">
            <Siren className="h-4 w-4" /> MDT 긴급 경로
          </span>
          <div className="inline-flex overflow-hidden rounded-md border border-zinc-700">
            {(['dispatch', 'transport'] as const).map((m) => (
              <button
                key={m}
                type="button"
                data-testid={`mdt-mission-${m}`}
                onClick={() => setMission(m)}
                className={`px-4 py-2 text-base font-bold ${mission === m ? (m === 'dispatch' ? 'bg-red-600 text-white' : 'bg-emerald-600 text-white') : 'bg-zinc-900 text-zinc-300'}`}
              >
                {m === 'dispatch' ? '출동' : '병원 이송'}
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={() => void load()}
            className="ml-auto inline-flex items-center gap-1.5 rounded-md border border-zinc-700 bg-zinc-900 px-3 py-2 text-sm font-semibold"
          >
            <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} /> 다시 탐색
          </button>
        </div>
        <div className="flex gap-1.5 overflow-x-auto pb-1">
          {(units.length ? units.map((x) => x.u) : cards.map((c) => ({ callSign: c.callSign, kind: c.kind })))
            .filter((u) => (mission === 'transport' ? u.kind === 'ambulance' : true))
            .map((u) => (
              <button
                key={u.callSign}
                type="button"
                onClick={() => setCallSign(u.callSign)}
                className={`flex shrink-0 flex-col items-center rounded-md border px-2 pb-1 pt-0.5 text-sm font-bold ${
                  callSign === u.callSign ? 'border-red-600 bg-red-600/15 text-zinc-50 ring-2 ring-red-600' : 'border-zinc-700 bg-zinc-900 text-zinc-200'
                }`}
              >
                <VehicleArt kind={u.kind as VehicleArtKind} width={64} />
                {u.callSign}
              </button>
            ))}
        </div>
        {mission === 'transport' && (
          <div className="flex gap-1.5 overflow-x-auto pb-1" data-testid="mdt-hospitals">
            {(hospitals ?? []).map((h) => (
              <button
                key={`${h.name}-${h.lat}`}
                type="button"
                onClick={() => setHospital(h)}
                className={`shrink-0 rounded-md border px-3 py-1.5 text-left text-xs ${
                  hospital?.name === h.name ? 'border-emerald-400 bg-emerald-900/50' : 'border-zinc-700 bg-zinc-900'
                }`}
              >
                <div className="flex items-center gap-1 text-sm font-bold">
                  <Hospital className="h-3.5 w-3.5 text-emerald-400" />
                  {h.name}
                </div>
                <div className="text-zinc-400">{km(h.distanceM)} · {h.phone ?? '전화 미상'}</div>
                {h.beds && (
                  <div className="mt-0.5 flex flex-wrap items-center gap-1 text-[11px]">
                    <span
                      className={`inline-flex items-center gap-0.5 rounded px-1 font-bold ${
                        (h.beds.erBeds ?? 0) > 0 ? 'bg-emerald-600 text-white' : 'bg-red-600 text-white'
                      }`}
                    >
                      <BedDouble className="h-3 w-3" /> 응급실 {h.beds.erBeds ?? '?'}
                    </span>
                    {h.beds.ct && <span className="rounded border border-zinc-600 px-1">CT</span>}
                    {h.beds.mri && <span className="rounded border border-zinc-600 px-1">MRI</span>}
                    {h.beds.angio && <span className="rounded border border-zinc-600 px-1">혈관조영</span>}
                    {h.beds.ventilator && <span className="rounded border border-zinc-600 px-1">인공호흡기</span>}
                    {h.beds.updatedAt && <span className="text-zinc-500">{h.beds.updatedAt}</span>}
                  </div>
                )}
              </button>
            ))}
            {!hospitals && <span className="text-xs text-zinc-400">주변 응급실 찾는 중…</span>}
          </div>
        )}
        {mission === 'transport' && hospitalNote && <div className="text-[11px] text-zinc-400">{hospitalNote}</div>}
        {guide && mission === 'dispatch' && (
          <div data-testid="mdt-placement" className="rounded-md border-2 border-red-500/70 bg-zinc-900 px-3 py-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className={`rounded px-2 py-0.5 text-xs font-black ${guide.tag === '선착대' ? 'bg-red-600 text-white' : 'border border-zinc-500 text-zinc-200'}`}>
                {guide.tag} · {guide.order}번째 도착{guide.status === 'en_route' ? ' 예정' : ''}
              </span>
              <span className="text-xs text-zinc-400">{guide.dutyLabel}</span>
              <span className="ml-auto text-xs font-semibold text-zinc-300">
                {guide.status === 'en_route' ? '오는 중' : guide.status === 'arrived' ? '도착 · 배치 중' : '배치 완료'}
              </span>
            </div>
            <div className="mt-1 text-xl font-black text-zinc-100" data-testid="mdt-placement-slot">
              내 차 배치: {guide.slotLabel}
            </div>
            <div className="text-base font-semibold text-amber-200">{guide.position}</div>
            {guide.keepClear.length > 0 && <div className="mt-0.5 text-sm text-zinc-200">비울 곳: {guide.keepClear.join(' · ')}</div>}
            <div className={`text-sm ${guide.newClosure ? 'text-amber-200' : 'text-emerald-300'}`}>{guide.traffic}</div>
            {guide.cautions.slice(0, 2).map((c) => (
              <div key={c} className="text-sm text-amber-200">
                ⚠ {c}
              </div>
            ))}
            <div className="mt-1.5 flex flex-wrap gap-2">
              {guide.status === 'en_route' && (
                <button
                  type="button"
                  data-testid="mdt-arrive"
                  disabled={arriveBusy}
                  onClick={() => void reportArrival('arrive')}
                  className="rounded-md bg-red-600 px-4 py-2 text-base font-black text-white hover:bg-red-500 disabled:opacity-50"
                >
                  현장 도착
                </button>
              )}
              {guide.status === 'arrived' && (
                <button
                  type="button"
                  data-testid="mdt-placed"
                  disabled={arriveBusy}
                  onClick={() => void reportArrival('place')}
                  className="rounded-md bg-emerald-600 px-4 py-2 text-base font-black text-white hover:bg-emerald-500 disabled:opacity-50"
                >
                  안내대로 배치 완료
                </button>
              )}
              {guide.status !== 'placed' && (
                <span className="self-center text-xs text-zinc-400">
                  도착을 누르면 다음 후착대 안내가 다시 계산되어 모든 화면에 공유됩니다
                </span>
              )}
            </div>
            <div className="mt-1.5 flex flex-wrap items-center gap-2 border-t border-zinc-800 pt-1.5 text-sm" data-testid="mdt-auto-arrival">
              <button
                type="button"
                onClick={toggleAuto}
                data-testid="mdt-auto-toggle"
                className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-bold ${
                  autoOn ? 'bg-sky-600 text-white' : 'border border-zinc-700 bg-zinc-900 text-zinc-300'
                }`}
              >
                <LocateFixed className="h-3.5 w-3.5" />
                자동 현장 도착 {autoOn ? '켜짐' : '꺼짐'}
              </button>
              {guide.status === 'en_route' && autoOn && (
                <span data-testid="mdt-auto-status" className="text-xs text-zinc-300">
                  {autoStatus?.phase === 'no_permission'
                    ? '위치 권한이 없어 자동 도착을 쓸 수 없음 — 도착 버튼을 눌러 주세요'
                    : autoStatus?.phase === 'paused'
                      ? `자동 기록을 취소함 — 이 자리를 벗어났다 다시 오면 감지 (${autoStatus.distanceM}m)`
                      : !autoStatus || autoStatus.phase === 'waiting_fix'
                        ? '위치 받는 중…'
                        : `${PHASE_KO[autoStatus.phase as DetectorPhase]} · 배치 자리까지 ${
                            autoStatus.distanceM! >= 1000 ? `${(autoStatus.distanceM! / 1000).toFixed(1)}km` : `${autoStatus.distanceM}m`
                          }${autoStatus.accuracyM != null ? ` · 정확도 ±${Math.round(autoStatus.accuracyM)}m` : ''}${
                            autoStatus.phase === 'dwelling' && autoStatus.dwellLeftMs != null
                              ? ` · ${Math.ceil(autoStatus.dwellLeftMs / 1000)}초 더 정차하면 도착`
                              : ''
                          }`}
                </span>
              )}
              {guide.status === 'en_route' && autoOn && (
                <span className="w-full text-[11px] text-zinc-500">
                  배치 자리 {guide.arrivalRadiusM ?? 50}m 안에서 멈추면(시속 9km 이하 8초) 자동으로 도착을 기록합니다. 지나가거나 반경 밖 신호 대기는 도착이 아닙니다.
                </span>
              )}
              {guide.autoArrived && guide.status !== 'en_route' && (
                <span data-testid="mdt-auto-recorded" className="text-xs text-sky-200">
                  위치로 자동 기록됨
                  {guide.arrivedAt ? ` (${new Date(guide.arrivedAt).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' })})` : ''} — 아직 도착 전이면{' '}
                  <button
                    type="button"
                    data-testid="mdt-auto-undo"
                    disabled={arriveBusy}
                    onClick={() => {
                      pausedRef.current = true;
                      detectorRef.current = initialDetector();
                      void reportArrival('undo');
                    }}
                    className="font-bold text-amber-300 underline"
                  >
                    되돌리기
                  </button>
                </span>
              )}
            </div>
          </div>
        )}
        {card && (
          <details data-testid="mdt-dispatch-card" className="rounded-md border border-zinc-700 bg-zinc-900/80 px-3 py-1.5 text-sm" open>
            <summary className="cursor-pointer font-bold">
              <FileText className="mr-1 inline h-4 w-4 text-amber-400" />
              지령 — {card.building} · {card.stagingLabel}
              {card.responseLevel ? ` · ${card.responseLevel}` : ''}
            </summary>
            <div className="mt-1 grid gap-0.5 text-[13px] text-zinc-200">
              <div>{card.address}</div>
              <div>임무: {card.role}</div>
              {card.crew && <div className="text-zinc-400">탑승: {card.crew}</div>}
              {card.fire && <div>화점: {card.fire}</div>}
              {card.people && <div>{card.people}</div>}
              {card.hydrant && <div className="text-sky-200">소화전: {card.hydrant}</div>}
              {card.trafficControl && <div className="text-zinc-400">교통: {card.trafficControl}</div>}
              {card.warnings.map((w) => (
                <div key={w} className="text-amber-200">
                  ⚠ {w}
                </div>
              ))}
            </div>
          </details>
        )}
      </div>

      {offlineSince && (
        <div data-testid="mdt-offline" className="mx-2 mt-2 rounded-md border border-amber-500/60 bg-amber-950/40 px-3 py-2 text-sm font-semibold text-amber-100">
          <WifiOff className="mr-1 inline h-4 w-4" />
          통신 두절 — {new Date(offlineSince).toLocaleTimeString('ko-KR')}({ageText(offlineSince)})에 받은 경로를 보여 줍니다. 실시간 교통은 반영 안 됨, 무전으로 상황 확인
        </div>
      )}
      {data && (
        <div className="mx-2 mt-2 flex flex-wrap items-center gap-2" data-testid="mdt-voice-controls">
          <button
            type="button"
            onClick={() => (voiceOn ? (setVoiceOn(false), stopSpeaking()) : startVoice())}
            className={`inline-flex items-center gap-1.5 rounded-md px-3 py-2 text-sm font-bold ${voiceOn ? 'bg-sky-600 text-white' : 'border border-zinc-700 bg-zinc-900'}`}
          >
            {voiceOn ? <Volume2 className="h-4 w-4" /> : <VolumeX className="h-4 w-4" />}
            음성 안내 {voiceOn ? '켜짐' : '꺼짐'}
          </button>
          <button
            type="button"
            data-testid="mdt-sim"
            onClick={() => {
              if (!simOn && !voiceOn) startVoice();
              setGpsOn(false);
              setSimOn(!simOn);
            }}
            className={`inline-flex items-center gap-1.5 rounded-md px-3 py-2 text-sm font-bold ${simOn ? 'bg-amber-500 text-black' : 'border border-zinc-700 bg-zinc-900'}`}
          >
            {simOn ? <Square className="h-4 w-4" /> : <Play className="h-4 w-4" />}
            {simOn ? '시뮬레이션 멈춤' : '주행 시뮬레이션'}
          </button>
          <button
            type="button"
            onClick={() => {
              setSimOn(false);
              setGpsOn(!gpsOn);
            }}
            className={`inline-flex items-center gap-1.5 rounded-md px-3 py-2 text-sm font-bold ${gpsOn ? 'bg-emerald-600 text-white' : 'border border-zinc-700 bg-zinc-900'}`}
          >
            <LocateFixed className="h-4 w-4" />
            GPS 따라가기 {gpsOn ? '켜짐' : ''}
          </button>
          {offRouteM != null && gpsOn && <span className="text-xs text-zinc-400">경로에서 {offRouteM}m</span>}
        </div>
      )}
      {upcoming && (
        <div data-testid="mdt-next-cue" className="mx-2 mt-2 rounded-lg border-2 border-amber-400 bg-zinc-900 px-4 py-2">
          <div className="text-3xl font-black text-amber-300">{upcoming.remainingM >= 1000 ? `${(upcoming.remainingM / 1000).toFixed(1)}km` : `${Math.round(upcoming.remainingM / 10) * 10}m`} 앞</div>
          <div className="text-xl font-bold">{upcoming.cue.maneuver.title}</div>
          <div className="text-sm text-zinc-300">{upcoming.cue.maneuver.road}</div>
        </div>
      )}

      {error && (
        <div className="m-2 rounded-md border border-red-500/50 bg-red-950/40 p-3 text-sm text-red-200">
          <TriangleAlert className="mr-1 inline h-4 w-4" />
          {error}
        </div>
      )}
      {mission === 'transport' && !hospital && !error && (
        <div className="m-2 text-sm text-zinc-400">이송할 병원을 고르세요. 수용 가능 여부·병상은 구급상황관리센터로 확인하세요.</div>
      )}

      {plan && data && (
        <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto p-2 lg:flex-row lg:overflow-hidden">
          {/* 왼쪽: 도착 시간 + 지도 */}
          <div className="flex shrink-0 flex-col gap-2 lg:min-h-0 lg:w-[58%] lg:shrink">
            <div className="grid grid-cols-3 gap-2" data-testid="mdt-eta">
              <div className="col-span-2 rounded-lg border border-red-500/50 bg-red-950/30 p-3">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-red-300">
                  <VehicleArt kind={data.unit.kind} width={56} />
                  <Clock className="h-3.5 w-3.5" /> 긴급 기동 예상 ({data.unit.callSign} → {data.destination.label})
                </div>
                <div className="text-4xl font-black tracking-tight">{fmt(plan.best.emergencyS)}</div>
                <div className="text-sm text-zinc-300">
                  {km(plan.best.distanceM)} · 일반 차량 {fmt(plan.best.normalS)}
                  {saved > 0 && <b className="ml-1 text-emerald-300">−{fmt(saved)}</b>}
                </div>
              </div>
              <div className="rounded-lg border border-zinc-700 bg-zinc-900 p-3 text-xs text-zinc-300">
                <div className="flex items-center gap-1 font-semibold">
                  <RouteIcon className="h-3.5 w-3.5" /> 경로 {data.routeCount}개 비교
                </div>
                <div>정체·지체 {km(plan.best.congestedM)}</div>
                <div className="text-sky-300">
                  <Bus className="mr-1 inline h-3 w-3" />
                  중앙 {km(plan.best.busLaneM.central)}
                  {plan.best.busLaneM.curb ? ` · 가로변 ${km(plan.best.busLaneM.curb)}` : ''}
                </div>
              </div>
            </div>
            <div className="rounded-md border border-zinc-800 bg-zinc-900/60 px-3 py-2 text-sm" data-testid="mdt-why">
              <Navigation className="mr-1 inline h-4 w-4 text-amber-400" />
              {plan.why}
            </div>
            {data.lastMile && (
              <div
                data-testid="mdt-last-mile"
                className={`rounded-md border px-3 py-2 text-sm font-semibold ${data.lastMile.ok ? 'border-emerald-500/50 bg-emerald-950/30 text-emerald-200' : 'border-red-500/60 bg-red-950/40 text-red-200'}`}
              >
                <CornerDownRight className="mr-1 inline h-4 w-4" />
                {data.lastMile.text}
              </div>
            )}
            <div className="relative h-[300px] shrink-0 overflow-hidden rounded-lg border border-zinc-800 lg:h-auto lg:min-h-[260px] lg:flex-1">
              <RouteMap plan={plan} origin={data.origin} destination={data.destination} vehicle={vehicle} />
              <div className="absolute bottom-1 left-1 flex flex-wrap gap-2 rounded bg-zinc-950/85 px-2 py-1 text-[10px]">
                {[4, 3, 2, 1].map((s) => (
                  <span key={s} className="inline-flex items-center gap-1">
                    <span className="inline-block h-1.5 w-4 rounded" style={{ background: STATE_COLOR[s] }} />
                    {STATE_KO[s]}
                  </span>
                ))}
                <span className="inline-flex items-center gap-1 text-sky-300">
                  <span className="inline-block h-2.5 w-4 rounded bg-sky-400/60" /> 버스전용차로
                </span>
                <span className="text-zinc-500">회색: 다른 후보 경로</span>
              </div>
            </div>
          </div>

          {/* 오른쪽: 기동 안내 */}
          <div className="flex shrink-0 flex-col gap-2 lg:min-h-0 lg:w-[42%] lg:shrink lg:overflow-y-auto">
            <div className="text-sm font-bold text-zinc-200">구간별 긴급 기동 안내</div>
            {plan.best.maneuvers.length === 0 && (
              <div className="rounded-md border border-zinc-800 p-3 text-sm text-zinc-400">정체 구간 없음 — 속도 제한 특례 범위에서 안전 운행</div>
            )}
            {plan.best.maneuvers.map((m, i) => (
              <div key={`${m.kind}-${m.road}-${i}`} data-testid="mdt-maneuver" className={`rounded-lg border p-3 ${MANEUVER_STYLE[m.kind]}`}>
                <div className="flex items-baseline justify-between gap-2">
                  <div className="text-lg font-black leading-tight">{m.title}</div>
                  {m.savedS > 0 && <div className="shrink-0 font-mono text-sm text-emerald-300">−{fmt(m.savedS)}</div>}
                </div>
                <div className="text-sm text-zinc-300">
                  {m.road}
                  {m.distanceM > 0 && ` · ${km(m.distanceM)}`}
                  {m.state > 0 && <span style={{ color: STATE_COLOR[m.state] }}> · {STATE_KO[m.state]}</span>}
                </div>
                <div className="mt-1 text-sm text-zinc-200">{m.detail}</div>
                {m.law.length > 0 && (
                  <div className="mt-1 flex flex-wrap gap-1">
                    {m.law.map((l) => (
                      <span key={l} className="rounded border border-zinc-600 px-1.5 py-0.5 text-[10px] text-zinc-300">
                        <Scale className="mr-0.5 inline h-2.5 w-2.5" />
                        {l}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            ))}
            <div className="rounded-lg border border-amber-500/40 bg-amber-950/20 p-3 text-xs text-amber-100" data-testid="mdt-safety">
              <div className="mb-1 flex items-center gap-1 font-bold">
                <ShieldAlert className="h-3.5 w-3.5" /> 안전·법적 주의
              </div>
              <ul className="list-disc space-y-0.5 pl-4">
                {plan.safety.map((s) => (
                  <li key={s}>{s}</li>
                ))}
              </ul>
            </div>
            <div className="text-[10px] text-zinc-500">
              실시간 교통: 카카오모빌리티 ({new Date(data.fetchedAt).toLocaleTimeString('ko-KR')}) · 버스전용차로:{' '}
              {data.busLanes.status === 'ok' ? `서울시 교통운영과 OA-22396 — ${data.busLanes.message}` : `미연결 (${data.busLanes.message ?? '불러오는 중'})`} ·
              긴급 기동 시간은 가정값으로 계산한 예상치
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
