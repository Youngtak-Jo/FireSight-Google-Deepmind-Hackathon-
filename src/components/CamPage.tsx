import * as React from 'react';
import { Camera, Film, Image as ImageIcon, Square, Video } from 'lucide-react';
import { FEED_ROLE_LABEL, type FeedRole, type FrameAnalysis } from '../lib/scene-video';

/**
 * 웨어러블캠·현장영상 연결 페이지 (/cam)
 * 휴대폰 카메라(또는 웨어러블캠을 연결한 휴대폰)·녹화 영상에서 3초마다 한 장면을 서버로 보낸다.
 */
const SEND_EVERY_MS = 3000;
const MAX_W = 960;

type Mode = 'idle' | 'camera' | 'file';

function grab(video: HTMLVideoElement): string | null {
  if (!video.videoWidth) return null;
  const scale = Math.min(1, MAX_W / video.videoWidth);
  const c = document.createElement('canvas');
  c.width = Math.round(video.videoWidth * scale);
  c.height = Math.round(video.videoHeight * scale);
  c.getContext('2d')!.drawImage(video, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', 0.65);
}

async function imageFileToDataUrl(file: File): Promise<string> {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const scale = Math.min(1, MAX_W / img.naturalWidth);
    const c = document.createElement('canvas');
    c.width = Math.round(img.naturalWidth * scale);
    c.height = Math.round(img.naturalHeight * scale);
    c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', 0.7);
  } finally {
    URL.revokeObjectURL(url);
  }
}

export function CamPage() {
  const saved = (() => {
    try {
      return JSON.parse(localStorage.getItem('firesight-cam') || '{}');
    } catch {
      return {};
    }
  })();
  const [unit, setUnit] = React.useState<string>(saved.unit ?? '');
  const [role, setRole] = React.useState<FeedRole>(saved.role ?? 'suppression_cam');
  const [member, setMember] = React.useState<string>(saved.member ?? '');
  const [loc, setLoc] = React.useState<string>(saved.loc ?? '');
  const [feedId, setFeedId] = React.useState<string | null>(saved.feedId ?? null);
  const [mode, setMode] = React.useState<Mode>('idle');
  const [sent, setSent] = React.useState(0);
  const [msg, setMsg] = React.useState('');
  const [analysis, setAnalysis] = React.useState<FrameAnalysis | null>(null);
  const [alerts, setAlerts] = React.useState<Array<{ title: string; status: string; command: string }>>([]);
  const [aiEnabled, setAiEnabled] = React.useState<boolean | null>(null);
  const videoRef = React.useRef<HTMLVideoElement>(null);
  const streamRef = React.useRef<MediaStream | null>(null);
  const timerRef = React.useRef<number | null>(null);
  const secure = window.isSecureContext;

  const persist = (id: string | null) =>
    localStorage.setItem('firesight-cam', JSON.stringify({ unit, role, member, loc, feedId: id }));

  const register = async (): Promise<string | null> => {
    if (!unit.trim()) {
      setMsg('호출명(예: 삼성펌프)을 먼저 입력하세요.');
      return null;
    }
    const r = await fetch('/api/feeds/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ feedId, unit, role, member, locationLabel: loc }),
    });
    const j = await r.json();
    if (!r.ok) {
      setMsg(j.error || '연결 실패');
      return null;
    }
    setFeedId(j.feed.id);
    setAiEnabled(!!j.aiEnabled);
    persist(j.feed.id);
    return j.feed.id as string;
  };

  const send = async (id: string, dataUrl: string) => {
    try {
      const r = await fetch(`/api/feeds/${id}/frame`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ imageDataUrl: dataUrl, locationLabel: loc }),
      });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || '전송 실패');
      setSent((n) => n + 1);
      setAnalysis(j.analysis);
      setAlerts(j.alerts ?? []);
      setAiEnabled(!!j.aiEnabled);
      setMsg('');
    } catch (e) {
      setMsg(e instanceof Error ? e.message : '전송 실패 — 통신 확인');
    }
  };

  const stop = () => {
    if (timerRef.current) window.clearInterval(timerRef.current);
    timerRef.current = null;
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    if (videoRef.current) {
      videoRef.current.pause();
      videoRef.current.removeAttribute('src');
      videoRef.current.srcObject = null;
    }
    setMode('idle');
  };

  const loop = (id: string) => {
    if (timerRef.current) window.clearInterval(timerRef.current);
    timerRef.current = window.setInterval(() => {
      const v = videoRef.current;
      if (!v || v.paused || v.ended) return;
      const d = grab(v);
      if (d) void send(id, d);
    }, SEND_EVERY_MS);
  };

  const startCamera = async () => {
    const id = await register();
    if (!id) return;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment', width: { ideal: 1280 } }, audio: false });
      streamRef.current = stream;
      const v = videoRef.current!;
      v.srcObject = stream;
      await v.play();
      setMode('camera');
      loop(id);
    } catch {
      setMsg('카메라를 켤 수 없습니다. 카메라 권한을 허용했는지 확인하세요.');
    }
  };

  const startFile = async (file: File) => {
    const id = await register();
    if (!id) return;
    const v = videoRef.current!;
    v.srcObject = null;
    v.src = URL.createObjectURL(file);
    v.loop = true;
    v.muted = true;
    await v.play();
    setMode('file');
    loop(id);
  };

  const sendPhoto = async (file: File) => {
    const id = await register();
    if (!id) return;
    await send(id, await imageFileToDataUrl(file));
  };

  React.useEffect(() => () => stop(), []);

  return (
    <div className="min-h-screen bg-zinc-950 p-3 text-zinc-100">
      <div className="mx-auto max-w-md">
        <div className="flex items-center gap-2">
          <Video className="h-5 w-5 text-sky-300" />
          <h1 className="text-base font-bold">FireSight 현장 영상 연결</h1>
        </div>
        <p className="mt-1 text-[12px] text-zinc-400">
          웨어러블캠·현장영상을 3초마다 한 장면씩 지휘부로 보냅니다. AI가 위험 징후를 찾으면 지휘관이 무전으로 알려줍니다.
        </p>

        <div className="mt-3 space-y-2">
          <label className="block text-[12px]">
            호출명 (무전 호출 부호)
            <input
              value={unit}
              onChange={(e) => setUnit(e.target.value)}
              placeholder="예: 삼성펌프, 삼성100"
              disabled={mode !== 'idle'}
              className="mt-0.5 w-full rounded-sm border border-zinc-700 bg-zinc-900 px-2 py-2 text-[15px]"
            />
          </label>
          <label className="block text-[12px]">
            영상 종류
            <select
              value={role}
              onChange={(e) => setRole(e.target.value as FeedRole)}
              disabled={mode !== 'idle'}
              className="mt-0.5 w-full rounded-sm border border-zinc-700 bg-zinc-900 px-2 py-2 text-[15px]"
            >
              {(Object.keys(FEED_ROLE_LABEL) as FeedRole[]).map((r) => (
                <option key={r} value={r}>
                  {FEED_ROLE_LABEL[r]}
                </option>
              ))}
            </select>
          </label>
          <div className="grid grid-cols-2 gap-2">
            <label className="block text-[12px]">
              대원 (선택)
              <input value={member} onChange={(e) => setMember(e.target.value)} placeholder="예: 관창수" disabled={mode !== 'idle'} className="mt-0.5 w-full rounded-sm border border-zinc-700 bg-zinc-900 px-2 py-2 text-[14px]" />
            </label>
            <label className="block text-[12px]">
              위치
              <input value={loc} onChange={(e) => setLoc(e.target.value)} placeholder="예: 지하1층 북측 통로" className="mt-0.5 w-full rounded-sm border border-zinc-700 bg-zinc-900 px-2 py-2 text-[14px]" />
            </label>
          </div>
        </div>

        <div className="relative mt-3 aspect-video overflow-hidden rounded-sm border border-zinc-800 bg-black">
          <video ref={videoRef} playsInline muted className="h-full w-full object-cover" />
          {mode === 'idle' && <div className="absolute inset-0 flex items-center justify-center text-[12px] text-zinc-500">영상 꺼짐</div>}
          {mode !== 'idle' && (
            <span className="absolute left-2 top-2 flex items-center gap-1 rounded-xs bg-red-600 px-1.5 py-0.5 text-[11px] font-bold">● 전송 중 · {sent}장</span>
          )}
        </div>

        {mode === 'idle' ? (
          <div className="mt-2 grid grid-cols-1 gap-2">
            <button
              type="button"
              onClick={startCamera}
              disabled={!secure}
              className="inline-flex items-center justify-center gap-2 rounded-sm bg-sky-600 py-3 text-[15px] font-bold disabled:opacity-40"
            >
              <Camera className="h-5 w-5" /> 카메라 켜고 보내기
            </button>
            {!secure && <div className="text-[11px] text-amber-300">실시간 카메라는 https 주소에서만 켜집니다. 아래 방법을 쓰세요.</div>}
            <label className="inline-flex cursor-pointer items-center justify-center gap-2 rounded-sm border border-zinc-700 bg-zinc-900 py-3 text-[14px]">
              <ImageIcon className="h-5 w-5" /> 사진 찍어 보내기
              <input type="file" accept="image/*" capture="environment" className="hidden" onChange={(e) => e.target.files?.[0] && sendPhoto(e.target.files[0])} />
            </label>
            <label className="inline-flex cursor-pointer items-center justify-center gap-2 rounded-sm border border-zinc-700 bg-zinc-900 py-3 text-[14px]">
              <Film className="h-5 w-5" /> 영상 파일로 시험
              <input type="file" accept="video/*" className="hidden" onChange={(e) => e.target.files?.[0] && startFile(e.target.files[0])} />
            </label>
          </div>
        ) : (
          <button type="button" onClick={stop} className="mt-2 inline-flex w-full items-center justify-center gap-2 rounded-sm bg-zinc-800 py-3 text-[15px] font-bold">
            <Square className="h-5 w-5" /> 보내기 중지
          </button>
        )}

        {msg && <div className="mt-2 rounded-sm bg-red-600/20 p-2 text-[12px] text-red-200">{msg}</div>}
        {aiEnabled === false && <div className="mt-2 text-[11px] text-amber-300">서버에 AI 키가 없어 영상은 전달되지만 자동 판단은 하지 않습니다.</div>}

        {analysis && (
          <div className="mt-3 rounded-sm border border-zinc-800 bg-zinc-900 p-2">
            <div className="text-[11px] text-zinc-400">AI 판단</div>
            <div className="text-[13px]">{analysis.summary}</div>
          </div>
        )}
        {alerts.length > 0 && (
          <div className="mt-2 space-y-1">
            {alerts.map((a, i) => (
              <div key={i} className="rounded-sm border border-amber-500/50 bg-amber-500/10 p-2 text-[12px]">
                <b>{a.title}</b> — {a.status === 'new' ? '지휘관 확인 중' : a.status === 'relayed' ? '무전 지시됨' : '복창 확인'}
                <div className="text-[11px] text-zinc-300">{a.command}</div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
