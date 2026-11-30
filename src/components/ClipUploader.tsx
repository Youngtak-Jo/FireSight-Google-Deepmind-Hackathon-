import * as React from 'react';
import { Film, Upload } from 'lucide-react';
import { sampleTimes } from '../lib/clip-review';

/**
 * 고프로 기록 영상 올리기 — 영상 파일은 올리지 않고, 이 기기에서 일정 간격으로 장면만 뽑아 보낸다.
 * (고프로 원본은 수 GB라 현장 통신으로 올리기 어렵다)
 */
const MAX_W = 960;

function seek(v: HTMLVideoElement, t: number) {
  return new Promise<void>((resolve, reject) => {
    const done = () => {
      v.removeEventListener('seeked', done);
      v.removeEventListener('error', fail);
      resolve();
    };
    const fail = () => {
      v.removeEventListener('seeked', done);
      reject(new Error('영상을 읽을 수 없습니다'));
    };
    v.addEventListener('seeked', done, { once: true });
    v.addEventListener('error', fail, { once: true });
    v.currentTime = t;
  });
}

export function ClipUploader({ compact = false }: { compact?: boolean }) {
  const [unit, setUnit] = React.useState('');
  const [role, setRole] = React.useState<'suppression_cam' | 'rescue_cam'>('suppression_cam');
  const [member, setMember] = React.useState('');
  const [entry, setEntry] = React.useState('');
  const [progress, setProgress] = React.useState<{ done: number; total: number } | null>(null);
  const [msg, setMsg] = React.useState('');
  const fileRef = React.useRef<HTMLInputElement>(null);

  const run = async (file: File) => {
    setMsg('');
    if (!unit.trim()) {
      setMsg('고프로를 착용한 대원의 호출명을 먼저 입력하세요.');
      return;
    }
    const url = URL.createObjectURL(file);
    const v = document.createElement('video');
    v.muted = true;
    v.preload = 'auto';
    v.src = url;
    try {
      await new Promise<void>((res, rej) => {
        v.onloadedmetadata = () => res();
        v.onerror = () => rej(new Error('이 영상 형식을 읽을 수 없습니다. 고프로 앱에서 H.264(호환) 형식으로 내보내 보세요.'));
      });
      const times = sampleTimes(v.duration);
      if (!times.length) throw new Error('영상 길이를 알 수 없습니다.');
      const r = await fetch('/api/clips', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ unit, role, member, entryLabel: entry, durationSec: v.duration, expectedFrames: times.length, fileName: file.name }),
      });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || '판독 시작 실패');
      const id = j.clip.id as string;
      setProgress({ done: 0, total: times.length });
      const c = document.createElement('canvas');
      for (let i = 0; i < times.length; i++) {
        try {
          await seek(v, times[i]);
          const scale = Math.min(1, MAX_W / v.videoWidth);
          c.width = Math.round(v.videoWidth * scale);
          c.height = Math.round(v.videoHeight * scale);
          c.getContext('2d')!.drawImage(v, 0, 0, c.width, c.height);
          await fetch(`/api/clips/${id}/frame`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ t: times[i], imageDataUrl: c.toDataURL('image/jpeg', 0.65) }),
          });
        } catch {
          /* 이 장면은 건너뜀 */
        }
        setProgress({ done: i + 1, total: times.length });
      }
      await fetch(`/api/clips/${id}/finish`, { method: 'POST' });
      setMsg(`${times.length}장면을 보냈습니다. AI 판독이 끝나면 교대 진입조 브리핑이 지휘 경보로 올라옵니다.`);
    } catch (e) {
      setMsg(e instanceof Error ? e.message : '실패');
    } finally {
      URL.revokeObjectURL(url);
      setProgress(null);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const inputCls = compact
    ? 'mt-0.5 w-full rounded-xs border border-zinc-700 bg-zinc-950 px-1.5 py-1 text-[11px]'
    : 'mt-0.5 w-full rounded-sm border border-zinc-700 bg-zinc-900 px-2 py-2 text-[14px]';
  const labelCls = compact ? 'block text-[10.5px] text-zinc-400' : 'block text-[12px]';
  return (
    <div data-testid="clip-uploader" className="space-y-1.5">
      <div className="grid grid-cols-2 gap-1.5">
        <label className={labelCls}>
          착용 대원 호출명
          <input value={unit} onChange={(e) => setUnit(e.target.value)} placeholder="예: 삼성펌프" className={inputCls} />
        </label>
        <label className={labelCls}>
          소속
          <select value={role} onChange={(e) => setRole(e.target.value as typeof role)} className={inputCls}>
            <option value="suppression_cam">진압대</option>
            <option value="rescue_cam">구조대</option>
          </select>
        </label>
        <label className={labelCls}>
          대원 (선택)
          <input value={member} onChange={(e) => setMember(e.target.value)} placeholder="예: 관창수" className={inputCls} />
        </label>
        <label className={labelCls}>
          진입 구역
          <input value={entry} onChange={(e) => setEntry(e.target.value)} placeholder="예: 지하1층 식당가" className={inputCls} />
        </label>
      </div>
      <label
        className={`flex cursor-pointer items-center justify-center gap-1.5 rounded-sm border border-dashed border-zinc-600 ${compact ? 'py-1.5 text-[11px]' : 'py-3 text-[14px]'} text-zinc-200 hover:bg-zinc-900 ${progress ? 'pointer-events-none opacity-60' : ''}`}
      >
        {progress ? <Upload className="h-4 w-4 animate-pulse" /> : <Film className="h-4 w-4" />}
        {progress ? `장면 보내는 중 ${progress.done}/${progress.total}` : '고프로 영상 파일 선택 (활동 후)'}
        <input ref={fileRef} type="file" accept="video/*" className="hidden" onChange={(e) => e.target.files?.[0] && run(e.target.files[0])} />
      </label>
      <div className="text-[10px] text-zinc-500">
        영상 원본은 올리지 않고, 이 기기에서 5초 이상 간격으로 최대 40장면만 뽑아 보냅니다. 원본 파일은 화재조사관 증거 자료로 따로 보존하세요.
      </div>
      {msg && <div className="text-[11px] text-amber-200">{msg}</div>}
    </div>
  );
}
