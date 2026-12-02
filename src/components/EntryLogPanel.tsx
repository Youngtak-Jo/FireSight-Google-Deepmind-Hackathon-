import * as React from 'react';
import { ClipboardList, Mic, Send, Trash2, Check, DoorOpen, LogOut, MapPin } from 'lucide-react';
import type { IncidentState } from '../lib/incident-engine';
import type { CrewEntryPoint } from '../lib/crew-tracking';
import { VehicleArt } from './VehicleArt';
import type { ResponseUnitKind } from '../lib/incident-engine';
import { ENTRY_KIND_LABEL, ENTRY_SOURCE_LABEL, unitBoard, type ParsedEntry } from '../lib/entry-log';

const floorLabel = (f: number) => (f < 0 ? `지하${-f}층` : `${f}층`);
const hhmm = (iso: string) => new Date(iso).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit', hour12: false });
const post = (url: string, body: unknown = {}) =>
  fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then(async (r) => {
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error(j.error ?? '요청 실패'), { text: j.text });
    return j;
  });
const SOURCE_STYLE: Record<string, string> = {
  manual: 'border-zinc-600 text-zinc-300',
  naverworks: 'border-emerald-600 text-emerald-300',
  radio: 'border-amber-600 text-amber-300',
  timeline: 'border-sky-600 text-sky-300',
};

function ParsedChips({ p }: { p: ParsedEntry | null }) {
  if (!p) return <span className="text-[10.5px] text-zinc-500">대원군 호출명과 진입·위치·탈출을 적어 주세요</span>;
  const chip = 'rounded-xs bg-zinc-800 px-1 text-[10.5px] text-zinc-200';
  return (
    <span className="flex flex-wrap items-center gap-1">
      <span className={chip}>{p.unit}</span>
      <span className={chip}>
        {ENTRY_KIND_LABEL[p.kind]}
        {p.voice === 'order' ? ' (지시)' : ''}
      </span>
      {p.count && <span className={chip}>{p.count}명</span>}
      {p.floor !== undefined && <span className={chip}>{floorLabel(p.floor)}</span>}
      {p.entryLabel && <span className={chip}>{p.entryLabel.replace(/^지하\d층 |^\d층 /, '')}</span>}
      {p.roomLabel && <span className={chip}>{p.roomLabel}</span>}
      {p.missing.length > 0 && <span className="text-[10.5px] text-amber-300">빠진 것: {p.missing.join(', ')}</span>}
    </span>
  );
}

export function EntryLogPanel({ incident, by, entries }: { incident: IncidentState; by: string; entries: CrewEntryPoint[] }) {
  const log = incident.entryLog ?? [];
  const [now, setNow] = React.useState(Date.now());
  React.useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 15_000);
    return () => clearInterval(t);
  }, []);
  const board = React.useMemo(() => unitBoard(log, Math.max(now, Date.now())), [log, now]);
  const kindOf = React.useMemo(() => {
    const map = new Map<string, ResponseUnitKind>();
    for (const c of incident.scene.stagingCandidates) for (const u of c.units ?? []) map.set(u.callSign, u.kind);
    return (unit: string): ResponseUnitKind => map.get(unit) ?? (/100$|구조/.test(unit) ? 'rescue' : /구급/.test(unit) ? 'ambulance' : /탱크/.test(unit) ? 'tanker' : 'pump');
  }, [incident.scene.stagingCandidates]);
  const units = React.useMemo(() => {
    const set = new Set<string>();
    for (const c of incident.scene.stagingCandidates) for (const u of c.units ?? []) if (u.kind === 'pump' || u.kind === 'rescue' || u.kind === 'tanker') set.add(u.callSign);
    for (const m of incident.phoneLocate?.members ?? []) set.add(m.unit);
    return [...set];
  }, [incident.scene, incident.phoneLocate]);

  // 글로 기록
  const [text, setText] = React.useState('');
  const [parsed, setParsed] = React.useState<ParsedEntry | null>(null);
  const [err, setErr] = React.useState('');
  const [copyText, setCopyText] = React.useState('');
  React.useEffect(() => {
    if (!text.trim()) return setParsed(null);
    const t = setTimeout(() => {
      post('/api/entry-log/parse', { text })
        .then((j) => setParsed(j.parsed))
        .catch(() => setParsed(null));
    }, 250);
    return () => clearTimeout(t);
  }, [text]);

  // 눌러서 기록
  const [unit, setUnit] = React.useState('');
  const [entryId, setEntryId] = React.useState('');
  const [roomId, setRoomId] = React.useState('');
  const [count, setCount] = React.useState('');
  const floorOfEntry = entries.find((e) => e.id === entryId)?.floor;
  const rooms = incident.scene.floors.filter((f) => floorOfEntry === undefined || f.level === floorOfEntry).flatMap((f) => f.rooms.map((r) => ({ r, f: f.level })));

  // 무전 녹음
  const [radio, setRadio] = React.useState<{ transcript: string; candidates: Array<{ line: string; parsed: ParsedEntry }> } | null>(null);
  const [radioBusy, setRadioBusy] = React.useState(false);

  const record = (body: Record<string, unknown>) =>
    post('/api/entry-log', { ...body, by })
      .then(() => {
        setErr('');
        setText('');
      })
      .catch((e) => setErr(e.message));

  const field = 'rounded-xs border border-zinc-700 bg-zinc-950 px-1.5 py-1 text-[11px] text-zinc-100';
  const btn = 'inline-flex items-center gap-1 rounded-xs px-2 py-1 text-[11px] font-semibold';

  return (
    <div data-testid="entry-log-panel" className="rounded-sm border border-zinc-800 bg-zinc-900/40 p-2">
      <div className="flex flex-wrap items-center gap-1.5">
        <ClipboardList className="h-4 w-4 text-sky-300" />
        <span className="text-[12.5px] font-semibold text-zinc-100">진입 기록 (대원군)</span>
        <span className="text-[10.5px] text-zinc-500">통신담당이 한 번 기록하면 아래 명단의 투입 층·진입 지점·마지막 위치가 자동으로 채워짐 · 네이버웍스 글·무전 녹음도 읽음 (SOP 201 3.7)</span>
      </div>

      <div className="mt-1.5 grid grid-cols-1 gap-2 xl:grid-cols-2">
        {/* 진입 현황판 */}
        <div data-testid="unit-board" className="rounded-xs border border-zinc-800 bg-zinc-950/60 p-1.5">
          <div className="mb-1 text-[10.5px] text-zinc-500">진입 현황 — 안에 {board.filter((r) => r.state === 'inside').length}개 대원군</div>
          {!board.length && <div className="text-[10.5px] text-zinc-600">아직 기록 없음</div>}
          <div className="space-y-0.5">
            {board.map((r) => {
              const warn = r.state === 'inside' && (r.minutesInside ?? 0) >= 20;
              return (
                <div key={r.unit} className={`flex items-center gap-1.5 rounded-xs px-1 py-0.5 text-[11px] ${r.state === 'inside' ? 'bg-zinc-900' : 'opacity-50'}`}>
                  <VehicleArt kind={kindOf(r.unit)} width={44} className={`shrink-0 ${r.state === 'inside' ? '' : 'grayscale'}`} />
                  <b className="w-16 shrink-0 text-zinc-100">{r.unit}</b>
                  <span className="flex-1 truncate text-zinc-400">
                    {r.state === 'inside'
                      ? `${r.floor !== undefined ? floorLabel(r.floor) : '층?'} ${(r.lastLabel ?? r.entryLabel ?? '').replace(/^지하\d층 |^\d층 /, '')}${r.lastAt ? ` (${hhmm(r.lastAt)} 보고)` : ''}`
                      : `탈출 ${r.exitedAt ? hhmm(r.exitedAt) : ''}`}
                  </span>
                  {r.count && <span className="text-zinc-500">{r.count}명</span>}
                  {r.state === 'inside' && (
                    <span className={`shrink-0 font-semibold ${warn ? 'text-amber-300' : 'text-zinc-300'}`} title={warn ? '진입 20분 넘음 — 공기호흡기 잔량을 무전으로 확인' : undefined}>
                      {r.minutesInside}분째{warn ? ' · 공기 잔량 확인' : ''}
                    </span>
                  )}
                </div>
              );
            })}
          </div>
        </div>

        {/* 기록하기 */}
        <div className="space-y-1.5">
          <div className="flex gap-1">
            <input
              data-testid="entry-text"
              className={`${field} flex-1`}
              placeholder="예: 영동펌프 4명 지하1층 서측계단 진입"
              value={text}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && parsed && record({ text })}
            />
            <button type="button" disabled={!parsed} onClick={() => record({ text })} className={`${btn} bg-sky-600 text-white disabled:opacity-40`}>
              기록
            </button>
          </div>
          <div className="min-h-[18px]">{text.trim() ? <ParsedChips p={parsed} /> : null}</div>
          <div className="flex flex-wrap items-center gap-1">
            <select className={field} value={unit} onChange={(e) => setUnit(e.target.value)}>
              <option value="">대원군</option>
              {units.map((u) => (
                <option key={u}>{u}</option>
              ))}
            </select>
            <input className={`${field} w-12`} placeholder="인원" inputMode="numeric" value={count} onChange={(e) => setCount(e.target.value.replace(/\D/g, ''))} />
            <select className={`${field} max-w-[170px]`} value={entryId} onChange={(e) => setEntryId(e.target.value)}>
              <option value="">진입 지점</option>
              {entries.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.label}
                </option>
              ))}
            </select>
            <button type="button" disabled={!unit || !entryId} onClick={() => record({ unit, kind: 'enter', entryId, count: Number(count) || undefined })} className={`${btn} bg-red-700 text-white disabled:opacity-40`}>
              <DoorOpen className="h-3 w-3" /> 진입
            </button>
          </div>
          <div className="flex flex-wrap items-center gap-1">
            <select className={`${field} max-w-[200px]`} value={roomId} onChange={(e) => setRoomId(e.target.value)}>
              <option value="">보고 위치 (방)</option>
              {rooms.map(({ r, f }) => (
                <option key={r.id} value={r.id}>
                  {floorLabel(f)} {r.name.replace(/\s*\(.*?\)/g, '')}
                </option>
              ))}
            </select>
            <button type="button" disabled={!unit || !roomId} onClick={() => record({ unit, kind: 'report', roomId, entryId: entryId || undefined })} className={`${btn} bg-zinc-700 text-zinc-50 disabled:opacity-40`}>
              <MapPin className="h-3 w-3" /> 위치 보고
            </button>
            <button type="button" disabled={!unit} onClick={() => record({ unit, kind: 'exit' })} className={`${btn} border border-emerald-700 text-emerald-200 disabled:opacity-40`}>
              <LogOut className="h-3 w-3" /> 탈출
            </button>
            <label className={`${btn} cursor-pointer border border-amber-700 text-amber-200 ${radioBusy ? 'opacity-50' : ''}`}>
              <Mic className="h-3 w-3" /> {radioBusy ? '받아쓰는 중…' : '무전 녹음 올리기'}
              <input
                type="file"
                accept="audio/*"
                className="hidden"
                disabled={radioBusy}
                onChange={async (e) => {
                  const f = e.target.files?.[0];
                  e.target.value = '';
                  if (!f) return;
                  if (f.size > 14 * 1024 * 1024) return setErr('녹음 파일이 너무 큽니다 (14 MB 이하).');
                  setRadioBusy(true);
                  try {
                    const b64 = await new Promise<string>((ok, no) => {
                      const rd = new FileReader();
                      rd.onload = () => ok(String(rd.result).split(',')[1] ?? '');
                      rd.onerror = () => no(rd.error);
                      rd.readAsDataURL(f);
                    });
                    setRadio(await post('/api/entry-log/radio-audio', { audioBase64: b64, mimeType: f.type || 'audio/wav' }));
                    setErr('');
                  } catch (x) {
                    setErr((x as Error).message);
                  } finally {
                    setRadioBusy(false);
                  }
                }}
              />
            </label>
          </div>
          {err && <div className="text-[10.5px] text-red-300">{err}</div>}
          {copyText && (
            <div className="rounded-xs border border-zinc-700 bg-zinc-950 p-1 text-[10.5px] text-zinc-300">
              메시지방에 붙여넣기: <span className="select-all text-zinc-100">{copyText}</span>
            </div>
          )}
          {radio && (
            <div className="rounded-xs border border-amber-800 bg-amber-950/20 p-1.5 text-[10.5px]">
              <div className="mb-0.5 text-amber-200">무전 받아쓰기 — 기록할 줄을 고르세요</div>
              {radio.candidates.length === 0 && <div className="text-zinc-400">진입·위치·탈출로 알아볼 줄이 없습니다.</div>}
              {radio.candidates.map((c) => (
                <div key={c.line} className="flex items-center gap-1.5 py-0.5">
                  <span className="flex-1 text-zinc-200">"{c.line}"</span>
                  <ParsedChips p={c.parsed} />
                  <button type="button" onClick={() => post('/api/entry-log/from-radio', { line: c.line, by }).catch((x) => setErr(x.message))} className={`${btn} bg-amber-700 text-white`}>
                    기록
                  </button>
                </div>
              ))}
              <details className="mt-0.5 text-zinc-500">
                <summary className="cursor-pointer">받아쓴 전체 글</summary>
                <pre className="whitespace-pre-wrap">{radio.transcript}</pre>
              </details>
            </div>
          )}
        </div>
      </div>

      {/* 기록 목록 */}
      {log.length > 0 && (
        <div className="mt-1.5 max-h-48 space-y-0.5 overflow-y-auto" data-testid="entry-log-list">
          {[...log]
            .sort((a, b) => Date.parse(b.at) - Date.parse(a.at))
            .slice(0, 30)
            .map((it) => (
              <div key={it.id} className="flex items-center gap-1.5 rounded-xs px-1 py-0.5 text-[11px] hover:bg-zinc-900">
                <span className="w-10 shrink-0 text-zinc-500">{hhmm(it.at)}</span>
                <span className={`shrink-0 rounded-xs border px-1 text-[9.5px] ${SOURCE_STYLE[it.source]}`}>{ENTRY_SOURCE_LABEL[it.source]}</span>
                <b className="shrink-0 text-zinc-100">{it.unit}</b>
                <span className="shrink-0 text-zinc-300">
                  {ENTRY_KIND_LABEL[it.kind]}
                  {it.voice === 'order' ? '(지시)' : ''}
                </span>
                <span className="flex-1 truncate text-zinc-400" title={it.text}>
                  {[it.floor !== undefined ? floorLabel(it.floor) : '', it.roomLabel ?? it.entryLabel?.replace(/^지하\d층 |^\d층 /, '') ?? ''].filter(Boolean).join(' ')}
                  {it.text ? ` — "${it.text}"` : ''}
                </span>
                {it.auto && (
                  <button type="button" title="자동 인식 — 맞으면 확인" onClick={() => post(`/api/entry-log/${it.id}/confirm`).catch(() => undefined)} className="shrink-0 rounded-xs border border-sky-700 px-1 text-[9.5px] text-sky-300">
                    <Check className="inline h-2.5 w-2.5" /> 확인
                  </button>
                )}
                {it.postedToNaverWorks ? (
                  <span className="shrink-0 text-[9.5px] text-emerald-400">웍스 게시됨</span>
                ) : it.source !== 'naverworks' ? (
                  <button
                    type="button"
                    title="네이버웍스 지휘 메시지방에 올리기"
                    onClick={() =>
                      post(`/api/entry-log/${it.id}/naverworks`, { by })
                        .then(() => setCopyText(''))
                        .catch((x) => {
                          setErr(x.message);
                          if (x.text) setCopyText(x.text);
                        })
                    }
                    className="shrink-0 text-zinc-500 hover:text-emerald-300"
                  >
                    <Send className="h-3 w-3" />
                  </button>
                ) : null}
                <button type="button" title="잘못된 기록 지우기" onClick={() => post(`/api/entry-log/${it.id}/remove`).catch(() => undefined)} className="shrink-0 text-zinc-600 hover:text-red-300">
                  <Trash2 className="h-3 w-3" />
                </button>
              </div>
            ))}
        </div>
      )}
    </div>
  );
}
