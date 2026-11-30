import * as React from 'react';
import { AlertTriangle, ArrowDown, ArrowUp, DoorOpen, Footprints, LogOut, MapPin, Siren } from 'lucide-react';
import { G, MOUNT_LABEL, StepDetector, circularMean, headingFromOrientation, isImpact, isMotion, type Mount } from '../lib/crew-sensors';
import type { CrewEntryPoint } from '../lib/crew-tracking';

/**
 * 대원 개인 휴대전화 위치 추적 페이지 (/crew)
 * 걸음·방향·움직임을 2초마다 서버로 보낸다. 30초 움직임이 없으면 휴대폰이 울리고(흔들면 해제), 45초면 지휘관에게 경보.
 * 신호가 끊기면 보내지 못한 걸음은 모아 두었다가 다시 연결되면 한꺼번에 보낸다.
 */
const SEND_EVERY_MS = 2000;
const STILL_WARN_MS = 30_000;
const ROLES = ['관창수', '관창보조', '진압대원', '구조대원', '구조대장', '진압대장', '기타'];
const STATUS_TEXT: Record<string, string> = {
  standby: '진입 전',
  active: '추적 중',
  still_warning: '움직임 없음 (예비)',
  still_alarm: '움직임 없음 — 지휘관 경보',
  fall: '쓰러짐 경보',
  mayday: 'MAYDAY 발신 중',
  comm_lost: '통신 두절',
  exited: '탈출 완료',
};

type Phase = 'setup' | 'entry' | 'active' | 'exited';
interface ServerMember {
  id: string;
  status: string;
  floor: number;
  errM: number;
  place: string | null;
  entry: string | null;
  distanceM: number;
  mayday: boolean;
}

const floorLabel = (f: number) => (f < 0 ? `지하${-f}층` : `${f}층`);

function beep(ctxRef: React.MutableRefObject<AudioContext | null>) {
  try {
    const ctx = (ctxRef.current ??= new AudioContext());
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = 'square';
    o.frequency.value = 3100;
    g.gain.value = 0.3;
    o.connect(g).connect(ctx.destination);
    o.start();
    o.stop(ctx.currentTime + 0.35);
  } catch {
    /* 소리 못 냄 */
  }
}

export function CrewPage() {
  const saved = (() => {
    try {
      return JSON.parse(localStorage.getItem('firesight-crew') || '{}');
    } catch {
      return {};
    }
  })();
  const [unit, setUnit] = React.useState<string>(saved.unit ?? '');
  const [role, setRole] = React.useState<string>(saved.role ?? '관창수');
  const [name, setName] = React.useState<string>(saved.name ?? '');
  const [mount, setMount] = React.useState<Mount>(saved.mount ?? 'chest_out');
  const [memberId, setMemberId] = React.useState<string | null>(saved.memberId ?? null);
  const [phase, setPhase] = React.useState<Phase>('setup');
  const [units, setUnits] = React.useState<string[]>([]);
  const [entries, setEntries] = React.useState<CrewEntryPoint[]>([]);
  const [building, setBuilding] = React.useState<string | null>(null);
  const [server, setServer] = React.useState<ServerMember | null>(null);
  const [msg, setMsg] = React.useState('');
  const [online, setOnline] = React.useState(true);
  const [pending, setPending] = React.useState(0);
  const [stillSec, setStillSec] = React.useState(0);
  const [stepsLocal, setStepsLocal] = React.useState(0);
  const [heading, setHeading] = React.useState<number | null>(null);
  const [sensorOk, setSensorOk] = React.useState({ motion: false, orientation: false, gps: false, wake: false });
  const [holding, setHolding] = React.useState(0);
  const [sensorsOn, setSensorsOn] = React.useState(false);
  const secure = window.isSecureContext;

  const q = React.useRef({
    steps: [] as Array<{ t: number; headingDeg: number; lengthM: number }>,
    crawlSec: 0,
    lastMotionAt: Date.now(),
    fall: null as null | { t: number; peakG: number },
    gps: null as null | { lat: number; lng: number; accuracyM: number; t: number },
    headings: [] as number[],
    headingSource: 'unknown' as 'fused' | 'compass' | 'unknown',
    headingDisturbed: false,
    floorDelta: 0,
    atStair: false,
    motionInWindow: false,
    stepsInWindow: 0,
  });
  const detector = React.useRef(new StepDetector());
  const audio = React.useRef<AudioContext | null>(null);
  const wake = React.useRef<WakeLockSentinel | null>(null);
  const geoWatch = React.useRef<number | null>(null);

  const persist = (id: string | null) => localStorage.setItem('firesight-crew', JSON.stringify({ unit, role, name, mount, memberId: id }));

  React.useEffect(() => {
    fetch('/api/crew')
      .then((r) => r.json())
      .then((j) => {
        setUnits(j.units ?? []);
        setEntries(j.entryPoints ?? []);
        setBuilding(j.building ?? null);
        const me = (j.tracking?.members ?? []).find((m: { id: string }) => m.id === saved.memberId);
        if (me && me.status !== 'standby' && me.status !== 'exited') setPhase('active');
      })
      .catch(() => setMsg('서버에 연결하지 못했습니다.'));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /* ── 센서 ── */
  const onMotion = React.useCallback((e: DeviceMotionEvent) => {
    const a = e.accelerationIncludingGravity;
    if (!a || a.x === null || a.y === null || a.z === null) return;
    const mag = Math.hypot(a.x, a.y, a.z);
    const rr = e.rotationRate;
    const rot = rr ? Math.max(Math.abs(rr.alpha ?? 0), Math.abs(rr.beta ?? 0), Math.abs(rr.gamma ?? 0)) : 0;
    const now = Date.now();
    const s = q.current;
    if (isMotion(mag, rot)) {
      s.lastMotionAt = now;
      s.motionInWindow = true;
    }
    if (isImpact(mag)) s.fall = { t: now, peakG: mag / G };
    const step = detector.current.push(mag, now);
    if (step) {
      const h = circularMean(s.headings.slice(-8));
      if (h !== null) {
        s.steps.push({ t: step.t, headingDeg: Math.round(h * 10) / 10, lengthM: Math.round(step.lengthM * 100) / 100 });
        if (s.steps.length > 1500) s.steps.splice(0, s.steps.length - 1500);
        s.stepsInWindow++;
        setStepsLocal((n) => n + 1);
      } else {
        // 방향을 모르는 걸음은 위치에 못 넣고 오차로만 반영 (기어가기와 같게)
        s.crawlSec += 0.5;
      }
    }
    setSensorOk((o) => (o.motion ? o : { ...o, motion: true }));
  }, []);

  const onOrientation = React.useCallback(
    (e: DeviceOrientationEvent & { webkitCompassHeading?: number; webkitCompassAccuracy?: number }) => {
      if (e.beta === null || e.gamma === null) return;
      const s = q.current;
      let alpha: number | null = null;
      if (typeof e.webkitCompassHeading === 'number') {
        // iOS: 나침반 방위 → W3C alpha (반시계)로 바꿔 쓴다
        alpha = (360 - e.webkitCompassHeading) % 360;
        s.headingSource = 'compass';
        s.headingDisturbed = typeof e.webkitCompassAccuracy === 'number' && (e.webkitCompassAccuracy < 0 || e.webkitCompassAccuracy > 25);
      } else if (e.absolute && e.alpha !== null) {
        alpha = e.alpha;
        s.headingSource = 'fused';
      }
      if (alpha === null) return;
      const h = headingFromOrientation(alpha, e.beta, e.gamma, mount);
      if (h === null) return;
      s.headings.push(h);
      if (s.headings.length > 30) s.headings.shift();
      setHeading(Math.round(h));
      setSensorOk((o) => (o.orientation ? o : { ...o, orientation: true }));
    },
    [mount]
  );

  const startSensors = React.useCallback(async () => {
    // iOS는 버튼을 눌러야 센서 권한을 물어본다
    const DM = DeviceMotionEvent as unknown as { requestPermission?: () => Promise<string> };
    const DO = DeviceOrientationEvent as unknown as { requestPermission?: () => Promise<string> };
    try {
      if (DM.requestPermission) await DM.requestPermission();
      if (DO.requestPermission) await DO.requestPermission();
    } catch {
      setMsg('센서 권한이 거부되었습니다. 설정에서 동작·방향 접근을 허용해 주세요.');
    }
    setSensorsOn(true);
    if ('geolocation' in navigator && geoWatch.current === null) {
      geoWatch.current = navigator.geolocation.watchPosition(
        (p) => {
          q.current.gps = { lat: p.coords.latitude, lng: p.coords.longitude, accuracyM: p.coords.accuracy, t: p.timestamp };
          setSensorOk((o) => ({ ...o, gps: true }));
        },
        () => undefined,
        { enableHighAccuracy: true, maximumAge: 2000, timeout: 15000 }
      );
    }
    try {
      wake.current = await (navigator as Navigator & { wakeLock?: { request: (t: 'screen') => Promise<WakeLockSentinel> } }).wakeLock?.request('screen') ?? null;
      setSensorOk((o) => ({ ...o, wake: !!wake.current }));
    } catch {
      setSensorOk((o) => ({ ...o, wake: false }));
    }
  }, []);

  // 센서 듣기 (휴대폰 위치 설정이 바뀌면 다시 연결)
  React.useEffect(() => {
    if (!sensorsOn) return;
    window.addEventListener('devicemotion', onMotion);
    window.addEventListener('deviceorientationabsolute', onOrientation as EventListener);
    window.addEventListener('deviceorientation', onOrientation as EventListener);
    return () => {
      window.removeEventListener('devicemotion', onMotion);
      window.removeEventListener('deviceorientationabsolute', onOrientation as EventListener);
      window.removeEventListener('deviceorientation', onOrientation as EventListener);
    };
  }, [sensorsOn, onMotion, onOrientation]);

  React.useEffect(() => {
    const again = async () => {
      if (document.visibilityState === 'visible' && phase === 'active' && !wake.current) {
        try {
          wake.current = (await (navigator as Navigator & { wakeLock?: { request: (t: 'screen') => Promise<WakeLockSentinel> } }).wakeLock?.request('screen')) ?? null;
        } catch {
          /* 무시 */
        }
      }
    };
    document.addEventListener('visibilitychange', again);
    return () => document.removeEventListener('visibilitychange', again);
  }, [phase]);

  /* ── 2초마다 보내기 (실패하면 모아 두었다가 다시) ── */
  const send = React.useCallback(
    async (extra: Record<string, unknown> = {}) => {
      if (!memberId) return;
      const s = q.current;
      const steps = s.steps.slice();
      // 걸음 없이 움직인 시간 = 기어가기
      if (s.motionInWindow && s.stepsInWindow === 0) s.crawlSec += SEND_EVERY_MS / 1000;
      s.motionInWindow = false;
      s.stepsInWindow = 0;
      const battery = await (navigator as Navigator & { getBattery?: () => Promise<{ level: number }> }).getBattery?.().then((b) => b.level).catch(() => undefined);
      const body = {
        at: Date.now(),
        steps,
        crawlSec: s.crawlSec || undefined,
        lastMotionAt: s.lastMotionAt,
        fall: s.fall ?? undefined,
        gps: s.gps ?? undefined,
        battery,
        headingSource: s.headingSource,
        headingDisturbed: s.headingDisturbed,
        floorDelta: s.floorDelta || undefined,
        atStair: s.atStair || undefined,
        ...extra,
      };
      try {
        const r = await fetch(`/api/crew/${memberId}/telemetry`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
        const j = await r.json();
        if (!r.ok) throw new Error(j.error);
        s.steps.splice(0, steps.length);
        s.crawlSec = 0;
        s.fall = null;
        s.gps = null;
        s.floorDelta = 0;
        s.atStair = false;
        setServer(j.member);
        setOnline(true);
      } catch {
        setOnline(false);
      }
      setPending(s.steps.length);
    },
    [memberId]
  );

  React.useEffect(() => {
    if (phase !== 'active') return;
    const id = window.setInterval(() => {
      send();
      const still = Math.floor((Date.now() - q.current.lastMotionAt) / 1000);
      setStillSec(still);
      if (still * 1000 >= STILL_WARN_MS) {
        beep(audio);
        navigator.vibrate?.([400, 150, 400]);
      }
    }, SEND_EVERY_MS);
    return () => window.clearInterval(id);
  }, [phase, send]);

  /* ── 버튼 ── */
  const register = async () => {
    if (!unit.trim()) {
      setMsg('소속 차량 호출명(예: 삼성펌프)을 입력하세요.');
      return;
    }
    await startSensors();
    const r = await fetch('/api/crew/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: memberId, unit, role, name }),
    });
    const j = await r.json();
    if (!r.ok) {
      setMsg(j.error ?? '등록 실패');
      return;
    }
    setMemberId(j.member.id);
    persist(j.member.id);
    setEntries(j.entryPoints ?? entries);
    setMsg('');
    setPhase('entry');
  };

  const enter = async (entryId: string) => {
    if (!memberId) return;
    detector.current = new StepDetector();
    q.current.steps = [];
    q.current.lastMotionAt = Date.now();
    const r = await fetch(`/api/crew/${memberId}/enter`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ entryId }) });
    const j = await r.json();
    if (!r.ok) {
      setMsg(j.error ?? '진입 시작 실패');
      return;
    }
    setServer(j.member);
    setStepsLocal(0);
    setPhase('active');
  };

  const exit = async () => {
    if (!memberId) return;
    await send();
    await fetch(`/api/crew/${memberId}/exit`, { method: 'POST' }).catch(() => undefined);
    setPhase('exited');
  };

  const mayday = async (on: boolean) => {
    if (!memberId) return;
    navigator.vibrate?.(on ? [800, 200, 800] : 100);
    const r = await fetch(`/api/crew/${memberId}/mayday`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ on }) }).catch(() => null);
    if (r?.ok) setServer((await r.json()).member);
  };

  // MAYDAY는 2초 길게 눌러야 (실수 방지)
  const holdTimer = React.useRef<number | null>(null);
  const holdStart = (on: boolean) => {
    const t0 = Date.now();
    holdTimer.current = window.setInterval(() => {
      const p = Math.min(1, (Date.now() - t0) / 2000);
      setHolding(p);
      if (p >= 1) {
        holdEnd();
        mayday(on);
      }
    }, 50);
  };
  const holdEnd = () => {
    if (holdTimer.current) window.clearInterval(holdTimer.current);
    holdTimer.current = null;
    setHolding(0);
  };

  const stillWarn = phase === 'active' && stillSec * 1000 >= STILL_WARN_MS;
  const big = 'w-full rounded-lg py-4 text-lg font-bold active:scale-[0.98]';

  return (
    <div className={`min-h-screen p-4 text-zinc-100 ${stillWarn ? 'animate-pulse bg-red-900' : 'bg-zinc-950'}`}>
      <header className="mb-3 flex items-center gap-2">
        <Footprints className="h-6 w-6 text-fuchsia-400" />
        <div>
          <h1 className="text-lg font-bold">대원 위치 추적</h1>
          <p className="text-xs text-zinc-400">{building ?? '현장'} · RIT 구조용</p>
        </div>
      </header>

      {!secure && (
        <div className="mb-3 rounded-md border border-amber-500 bg-amber-500/10 p-2 text-sm text-amber-100">
          https 주소로 열어야 센서·GPS를 쓸 수 있습니다. 지휘관 화면 &gt; 대원 위치 탭의 연결 주소를 쓰세요.
        </div>
      )}
      {msg && <div className="mb-3 rounded-md border border-red-500 bg-red-500/10 p-2 text-sm text-red-100">{msg}</div>}

      {phase === 'setup' && (
        <div className="space-y-3">
          <label className="block text-sm">
            소속 차량 (호출명)
            <input list="crew-units" value={unit} onChange={(e) => setUnit(e.target.value)} placeholder="예: 삼성펌프" className="mt-1 w-full rounded-md border border-zinc-700 bg-zinc-900 p-3 text-lg" />
            <datalist id="crew-units">
              {units.map((u) => (
                <option key={u} value={u} />
              ))}
            </datalist>
          </label>
          <div className="text-sm">
            임무
            <div className="mt-1 grid grid-cols-3 gap-1.5">
              {ROLES.map((r) => (
                <button key={r} type="button" onClick={() => setRole(r)} className={`rounded-md border py-2.5 text-base ${r === role ? 'border-fuchsia-400 bg-fuchsia-500/20' : 'border-zinc-700'}`}>
                  {r}
                </button>
              ))}
            </div>
          </div>
          <label className="block text-sm">
            이름 (선택)
            <input value={name} onChange={(e) => setName(e.target.value)} className="mt-1 w-full rounded-md border border-zinc-700 bg-zinc-900 p-3 text-lg" />
          </label>
          <div className="text-sm">
            휴대폰 넣는 위치
            <div className="mt-1 space-y-1.5">
              {(Object.keys(MOUNT_LABEL) as Mount[]).map((k) => (
                <button key={k} type="button" onClick={() => setMount(k)} className={`w-full rounded-md border p-2.5 text-left text-base ${k === mount ? 'border-fuchsia-400 bg-fuchsia-500/20' : 'border-zinc-700'}`}>
                  {MOUNT_LABEL[k]}
                </button>
              ))}
            </div>
            <p className="mt-1 text-xs text-zinc-400">방화복 안쪽 가슴 주머니에 세워 넣는 것을 권장합니다. 걷는 방향 = 휴대폰 앞쪽.</p>
          </div>
          <button type="button" onClick={register} className={`${big} bg-fuchsia-600`}>
            센서 허용 · 등록
          </button>
        </div>
      )}

      {phase === 'entry' && (
        <div className="space-y-2">
          <p className="text-sm text-zinc-300">어디로 진입합니까? 진입하는 순간 누르세요 — 이 지점이 위치 계산의 기준점입니다.</p>
          {entries.map((e) => (
            <button key={e.id} type="button" onClick={() => enter(e.id)} className="flex w-full items-center gap-2 rounded-lg border border-zinc-700 bg-zinc-900 p-3 text-left text-base active:bg-zinc-800">
              <DoorOpen className="h-5 w-5 shrink-0 text-emerald-400" />
              <span className="flex-1">{e.label}</span>
              <span className="text-xs text-zinc-500">±{e.errM} m</span>
            </button>
          ))}
          <SensorState ok={sensorOk} />
        </div>
      )}

      {phase === 'active' && (
        <div className="space-y-3">
          {!sensorsOn && (
            <button type="button" onClick={startSensors} className={`${big} border-2 border-amber-400 bg-amber-500/20 text-amber-100`}>
              센서 다시 켜기 (화면을 다시 연 경우)
            </button>
          )}
          {stillWarn && (
            <div className="rounded-lg border-2 border-white bg-red-600 p-3 text-center text-xl font-bold">
              <AlertTriangle className="mx-auto mb-1 h-8 w-8" />
              {stillSec}초 움직임 없음
              <div className="text-base font-normal">괜찮으면 휴대폰을 흔드세요 · 45초가 되면 지휘관에게 경보</div>
            </div>
          )}
          <div className="rounded-lg border border-zinc-700 bg-zinc-900 p-3">
            <div className="text-sm text-zinc-400">{STATUS_TEXT[server?.status ?? 'active'] ?? server?.status}</div>
            <div className="mt-1 flex items-baseline gap-2">
              <MapPin className="h-5 w-5 text-fuchsia-400" />
              <span className="text-2xl font-bold">{server ? floorLabel(server.floor) : '—'}</span>
              <span className="text-lg">{server?.place ?? ''}</span>
            </div>
            <div className="mt-1 text-sm text-zinc-300">
              오차 반경 약 <b className="text-white">±{server ? Math.round(server.errM) : '—'} m</b> · 진입 후 {server?.distanceM ?? 0} m · 걸음 {stepsLocal}
            </div>
            <div className="mt-1 text-xs text-zinc-500">
              {online ? '전송 중' : `연결 끊김 — 걸음 ${pending}개 모아 두는 중`} · 방향 {heading ?? '—'}° · 움직임 없음 {stillSec}초
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <button type="button" onClick={() => ((q.current.floorDelta = 1), send())} className={`${big} flex items-center justify-center gap-1 bg-zinc-800`}>
              <ArrowUp className="h-5 w-5" /> 한 층 위
            </button>
            <button type="button" onClick={() => ((q.current.floorDelta = -1), send())} className={`${big} flex items-center justify-center gap-1 bg-zinc-800`}>
              <ArrowDown className="h-5 w-5" /> 한 층 아래
            </button>
          </div>
          <button type="button" onClick={() => ((q.current.atStair = true), send())} className={`${big} bg-emerald-800`}>
            계단 도착 (위치 보정)
          </button>

          {server?.mayday ? (
            <button
              type="button"
              onPointerDown={() => holdStart(false)}
              onPointerUp={holdEnd}
              onPointerLeave={holdEnd}
              className={`${big} relative overflow-hidden border-2 border-white bg-red-700`}
            >
              <span className="absolute inset-y-0 left-0 bg-white/30" style={{ width: `${holding * 100}%` }} />
              MAYDAY 해제 (2초 누름)
            </button>
          ) : (
            <button
              type="button"
              onPointerDown={() => holdStart(true)}
              onPointerUp={holdEnd}
              onPointerLeave={holdEnd}
              className="relative w-full overflow-hidden rounded-lg bg-red-600 py-8 text-2xl font-black active:scale-[0.98]"
            >
              <span className="absolute inset-y-0 left-0 bg-white/30" style={{ width: `${holding * 100}%` }} />
              <Siren className="mx-auto mb-1 h-8 w-8" />
              MAYDAY (2초 길게)
            </button>
          )}

          <button type="button" onClick={exit} className={`${big} flex items-center justify-center gap-1 border border-zinc-600 bg-zinc-900`}>
            <LogOut className="h-5 w-5" /> 탈출 완료
          </button>
          <SensorState ok={sensorOk} />
          <p className="text-xs text-zinc-500">화면이 꺼지거나 다른 앱으로 가면 추적이 멈출 수 있습니다. 화면 켜둠 유지가 켜져 있는지 확인하세요.</p>
        </div>
      )}

      {phase === 'exited' && (
        <div className="space-y-3 text-center">
          <div className="rounded-lg border border-emerald-500 bg-emerald-500/10 p-4 text-xl font-bold text-emerald-100">탈출 완료 — 인원점검에 반영됨</div>
          <button type="button" onClick={() => setPhase('entry')} className={`${big} bg-zinc-800`}>
            다시 진입
          </button>
        </div>
      )}
    </div>
  );
}

function SensorState({ ok }: { ok: { motion: boolean; orientation: boolean; gps: boolean; wake: boolean } }) {
  const item = (on: boolean, label: string) => (
    <span className={`rounded px-1.5 py-0.5 ${on ? 'bg-emerald-600/30 text-emerald-200' : 'bg-zinc-800 text-zinc-500'}`}>{label}</span>
  );
  return (
    <div className="flex flex-wrap gap-1 text-xs">
      {item(ok.motion, '걸음 센서')}
      {item(ok.orientation, '방향 센서')}
      {item(ok.gps, 'GPS (실외)')}
      {item(ok.wake, '화면 켜둠')}
    </div>
  );
}
