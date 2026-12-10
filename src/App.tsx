import * as React from 'react';
import {
  Flame,
  Phone,
  PhoneOff,
  Mic,
  MicOff,
  Share2,
  SlidersHorizontal,
  Box,
  Map as MapIcon,
  Activity,
  Building2,
  MessageSquare,
  ShieldAlert,
  Siren,
  Swords,
  Video,
  Footprints,
  Truck,
  Moon,
  Sun,
} from 'lucide-react';
import { ConversationTimeline } from './components/ConversationTimeline';
import { ThreeSceneWorkspace, type Selected3DElement } from './components/ThreeSceneWorkspace';
import { MapWorkspace } from './components/MapWorkspace';
import { MdtWorkspace } from './components/MdtWorkspace';
import { PlacementGuideWorkspace } from './components/PlacementGuideWorkspace';
import { TacticsWorkspace } from './components/TacticsWorkspace';
import { VideoCommandWorkspace } from './components/VideoCommandWorkspace';
import { CrewTrackingWorkspace } from './components/CrewTrackingWorkspace';
import { VehicleArt } from './components/VehicleArt';
import { DayModeContext } from './lib/day-mode';
import { BuildingReferenceView } from './components/BuildingReferenceView';
import { CallerPerspectiveView } from './components/CallerPerspectiveView';
import { Kr119IntakeChecklist } from './components/Kr119IntakeChecklist';
import { LiveTrafficView } from './components/LiveTrafficView';
import { ResponderToolbar } from './components/ResponderFieldPanel';
import { ShareIncidentDialog, ReconcileFactsDialog } from './components/DispatcherModals';
import { SourcePreviewDialog } from './components/SourcePreviewDialog';
import {
  useLiveSession,
  releaseGlobalMicrophoneOwnership,
} from './lib/use-live-session';
import type {
  IncidentState,
  Perspective,
  SourceDocument,
} from './lib/incident-engine';

const PERSPECTIVE_LABELS: Record<Perspective, string> = {
  dispatcher: '상황실',
  caller: '신고자',
  responder: '현장대원',
};

export default function App() {
  // Determine initial perspective from URL query string (Responder phone link opens Responder directly)
  const [perspective, setPerspective] = React.useState<Perspective>(() => {
    const params = new URLSearchParams(window.location.search);
    const p = params.get('perspective');
    if (p === 'responder' || p === 'caller' || p === 'dispatcher') {
      return p;
    }
    if (params.get('token')) {
      return 'responder';
    }
    return 'dispatcher';
  });

  const [incident, setIncident] = React.useState<IncidentState | null>(null);
  const [shareUrl, setShareUrl] = React.useState<string>('');
  const [mapsApiKey, setMapsApiKey] = React.useState<string | null>(null);
  const [responderName, setResponderName] = React.useState<string>('펌프차 1 · 현장대원');

  // Workspace view mode (3D Scene, Building & Reference Photos, or Google Map)
  const [workspaceMode, setWorkspaceMode] = React.useState<'3d' | 'building' | 'map' | 'live' | 'mdt' | 'placement' | 'tactics' | 'video' | 'crew'>('3d');
  // Mobile tab when on narrow screens
  const [mobileTab, setMobileTab] = React.useState<'timeline' | '3d' | 'building' | 'map' | 'mdt' | 'placement' | 'tactics' | 'video' | 'crew'>('timeline');

  // Resizable left panel width percentage (scene gets most of the width by default: 36% chat / 64% scene)
  const [leftWidthPct, setLeftWidthPct] = React.useState<number>(36);
  const isResizingRef = React.useRef<boolean>(false);

  // 3D Scene Inspection State
  const [selectedFloor, setSelectedFloor] = React.useState<number | 'all'>('all');
  const [selected3DElement, setSelected3DElement] = React.useState<Selected3DElement | null>(null);

  // Source Document Preview Modal State
  const [previewSource, setPreviewSource] = React.useState<SourceDocument | null>(null);
  const [previewPage, setPreviewPage] = React.useState<number>(1);
  const [sourceDialogOpen, setSourceDialogOpen] = React.useState<boolean>(false);

  // Dispatcher Modals
  const [shareDialogOpen, setShareDialogOpen] = React.useState<boolean>(false);
  const [reconcileDialogOpen, setReconcileDialogOpen] = React.useState<boolean>(false);

  // Fetch initial state & connect to /ws/incident for real-time cross-device sync
  React.useEffect(() => {
    let mounted = true;
    fetch('/api/incident')
      .then((r) => r.json())
      .then((data) => {
        if (!mounted) return;
        if (data.state) setIncident(data.state);
        if (data.shareUrl) setShareUrl(data.shareUrl);
        if (data.mapsApiKey) setMapsApiKey(data.mapsApiKey);
      })
      .catch((err) => console.error('Initial incident load failed:', err));

    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const wsUrl = `${proto}//${window.location.host}/ws/incident`;
    let ws: WebSocket | null = null;
    let reconnectTimer: number | null = null;

    const connectWs = () => {
      ws = new WebSocket(wsUrl);
      ws.onmessage = (e) => {
        try {
          const msg = JSON.parse(e.data);
          if (msg.type === 'incident_state' && msg.state && mounted) {
            setIncident(msg.state);
          }
        } catch {}
      };
      ws.onclose = () => {
        if (mounted) {
          reconnectTimer = window.setTimeout(connectWs, 2000);
        }
      };
    };
    connectWs();

    return () => {
      mounted = false;
      if (reconnectTimer) window.clearTimeout(reconnectTimer);
      ws?.close();
    };
  }, []);

  // Desktop split pane drag resizer
  React.useEffect(() => {
    const handlePointerMove = (e: PointerEvent) => {
      if (!isResizingRef.current) return;
      const pct = (e.clientX / window.innerWidth) * 100;
      setLeftWidthPct(Math.max(26, Math.min(54, pct)));
    };
    const handlePointerUp = () => {
      isResizingRef.current = false;
    };
    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', handlePointerUp);
    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
    };
  }, []);

  // Server call-control helper
  const handleCallControl = React.useCallback(
    async (action: 'start' | 'mute' | 'unmute' | 'end') => {
      const resp = await fetch('/api/incident/call-control', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action }),
      });
      if (resp.ok) {
        const data = await resp.json();
        if (data.state) setIncident(data.state);
      }
    },
    []
  );

  // Independent Gemini Live Sessions for Caller vs Responder
  const callerLiveSession = useLiveSession({
    role: 'caller',
    participantName: 'Caller (Maya Lin)',
    onServerCallStateChange: handleCallControl,
  });

  const responderLiveSession = useLiveSession({
    role: 'responder',
    participantName: responderName,
  });

  // Switch Demo Perspective without transferring mic ownership silently or creating new incidents
  const handlePerspectiveChange = (nextPerspective: Perspective) => {
    if (nextPerspective === perspective) return;
    // Never transfer microphone ownership silently: suspend active voice capture before switching voice modes
    if (perspective === 'responder' && responderLiveSession.connected) {
      responderLiveSession.stopSession();
    }
    setPerspective(nextPerspective);
    const url = new URL(window.location.href);
    url.searchParams.set('perspective', nextPerspective);
    window.history.replaceState({}, '', url.toString());
  };

  // API Handlers
  const handleSendTeamMessage = async (text: string) => {
    const speaker = perspective === 'responder' ? responderName : '상황실';
    const resp = await fetch('/api/incident/team-message', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        text,
        speaker,
        role: perspective,
        idempotencyKey: `team-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      }),
    });
    if (resp.ok) {
      const data = await resp.json();
      if (data.state) setIncident(data.state);
    }
  };

  const handleAskAi = async (text: string) => {
    const speaker = perspective === 'responder' ? responderName : '상황실';
    const resp = await fetch('/api/incident/ask-ai', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        text,
        speaker,
        role: perspective,
        idempotencyKey: `ask-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      }),
    });
    if (resp.ok) {
      const data = await resp.json();
      if (data.state) setIncident(data.state);
    }
  };

  const handleSendCallerTypedStatement = async (text: string) => {
    const resp = await fetch('/api/incident/caller-turn', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        text,
        speaker: 'Caller (Jiwon Park)',
        idempotencyKey: `caller-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      }),
    });
    if (resp.ok) {
      const data = await resp.json();
      if (data.state) setIncident(data.state);
    }
  };

  const handlePublishFieldReport = async (payload: {
    reportId: string;
    reporterName: string;
    captureTime: string;
    floor?: number;
    roomId?: string;
    placeLabel?: string;
    humanDescription: string;
    photoDataUrl?: string;
  }) => {
    const resp = await fetch('/api/incident/field-report', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (resp.ok) {
      const data = await resp.json();
      if (data.state) setIncident(data.state);
    }
  };

  const handleShareLiveSummary = async (summaryText: string) => {
    const resp = await fetch('/api/incident/share-live-summary', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        text: summaryText,
        speaker: `${responderName} (실시간 지원)`,
        idempotencyKey: `liveshare-${Date.now()}`,
      }),
    });
    if (resp.ok) {
      const data = await resp.json();
      if (data.state) setIncident(data.state);
    }
  };

  const handleSubmitCorrection = async (payload: Record<string, any>) => {
    const resp = await fetch('/api/incident/correction', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ...payload,
        author: perspective === 'responder' ? responderName : '상황실',
      }),
    });
    if (resp.ok) {
      const data = await resp.json();
      if (data.state) setIncident(data.state);
    }
  };

  const handleTriggerResearch = async () => {
    if (!incident) return;
    await fetch('/api/incident/trigger-research', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        buildingName: incident.building?.name,
        address: incident.building?.address,
        clueTrigger: 'Dispatcher requested verification refresh',
      }),
    });
  };

  // 데스크톱 화면 전환 탭: 모바일 탭 상태(mobileTab)가 '3d' 등으로 남아 있으면 데스크톱에서도
  // 3D 화면이 고정되어 다른 탭이 안 열리는 문제가 있어, 데스크톱 전환 시 모바일 탭도 함께 맞춘다.
  const switchDesktopWorkspace = React.useCallback((mode: '3d' | 'building' | 'map' | 'live' | 'mdt' | 'placement' | 'tactics' | 'video' | 'crew') => {
    setWorkspaceMode(mode);
    setMobileTab(mode === 'live' ? 'timeline' : mode);
  }, []);

  const handleStartDemo = React.useCallback(
    async (scenario: 'bradbury_mockup' | 'ferry_live' | 'coex_mockup' | 'guryong_mockup') => {
      setSelectedFloor('all');
      setSelected3DElement(null);
      setWorkspaceMode('3d');
      setMobileTab('3d');
      if (scenario === 'ferry_live') {
        setResponderName('SFFD Truck 1 · Capt. Vance');
      } else if (scenario === 'coex_mockup') {
        setResponderName('삼성펌프 · 선착대');
      } else if (scenario === 'guryong_mockup') {
        setResponderName('개포펌프 · 선착대');
      } else {
        setResponderName('LAFD Engine 3 · Capt. Rivera');
      }
      const resp = await fetch('/api/incident/start-demo', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ scenario }),
      });
      if (resp.ok) {
        const data = await resp.json();
        if (data.state) setIncident(data.state);
      }
    },
    []
  );

  const handleResetStandby = React.useCallback(async () => {
    setSelectedFloor('all');
    setSelected3DElement(null);
    const resp = await fetch('/api/incident/reset-standby', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
    });
    if (resp.ok) {
      const data = await resp.json();
      if (data.state) setIncident(data.state);
    }
  }, []);

  // Poll incident state while automated 1-second demo sequencer is streaming
  React.useEffect(() => {
    if (!incident?.demoRunning) return;
    const timer = window.setInterval(() => {
      fetch('/api/incident')
        .then((r) => r.json())
        .then((data) => {
          if (data.state) setIncident(data.state);
        })
        .catch(() => {});
    }, 550);
    return () => window.clearInterval(timer);
  }, [incident?.demoRunning]);

  const handleOpenSource = React.useCallback((source: SourceDocument, page = 1) => {
    setPreviewSource(source);
    setPreviewPage(page);
    setSourceDialogOpen(true);
  }, []);

  const handleFocus3DElement = React.useCallback(
    (floor?: number, element?: Selected3DElement) => {
      setWorkspaceMode('3d');
      setMobileTab('3d');
      if (typeof floor === 'number') {
        setSelectedFloor(floor);
      } else {
        setSelectedFloor('all');
      }
      if (element) {
        setSelected3DElement(element);
      }
    },
    []
  );

  // A안 '119 레드' 주간 화면이 기본, 지휘차 안 야간에는 어두운 화면
  const [dayMode, setDayMode] = React.useState<boolean>(() => {
    try {
      return localStorage.getItem('firesight-theme') !== 'night';
    } catch {
      return true;
    }
  });
  React.useEffect(() => {
    try {
      localStorage.setItem('firesight-theme', dayMode ? 'day' : 'night');
    } catch {
      /* 저장 못 함 */
    }
  }, [dayMode]);

  if (!incident) {
    return (
      <div className="flex h-screen w-screen items-center justify-center bg-zinc-950 text-zinc-300">
        <div className="flex items-center gap-2 text-sm font-medium">
          <Flame className="h-5 w-5 text-amber-400 animate-pulse" />
          <span>FireSight 사건 화면을 불러오는 중…</span>
        </div>
      </div>
    );
  }

  const isCallActive = callerLiveSession.connected || incident.callState.active;
  const isCallMuted = callerLiveSession.connected
    ? callerLiveSession.muted
    : incident.callState.muted;

  return (
    <DayModeContext.Provider value={dayMode}>
    <div className={`flex h-screen w-screen flex-col overflow-hidden bg-zinc-950 text-zinc-100 ${dayMode ? 'theme-119' : ''}`}>
      {/* Compact Application Header */}
      <header
        data-testid="firesight-header"
        className={`hdr-119 flex flex-wrap items-center justify-between gap-2 px-3.5 py-2 ${
          dayMode ? 'border-b-4 border-[#f5c518] bg-[#d7261e]' : 'border-b border-zinc-800 bg-zinc-950'
        }`}
      >
        {/* Left: Brand & Incident Identity */}
        <div className="flex items-center gap-2.5 min-w-0 flex-1">
          <div className="flex items-center gap-1.5 shrink-0">
            <span
              aria-hidden="true"
              className={`flex h-7 items-center rounded-md px-1.5 text-[13px] font-black tracking-tight ${dayMode ? 'bg-white text-[#d7261e]' : 'bg-[#d7261e] text-white'}`}
            >
              119
            </span>
            <span className="leading-tight">
              <span className="block text-sm font-bold tracking-tight text-zinc-50">FireSight</span>
              <span className="block text-[10px] text-zinc-300">현장지휘 보조</span>
            </span>
          </div>

          <div className="h-4 w-px bg-zinc-800 hidden sm:block shrink-0" />

          <div className="min-w-0 flex-1 hidden sm:block">
            <div className="flex items-center gap-2 min-w-0">
              <h1
                data-testid="header-building-name"
                className="truncate text-xs font-semibold text-zinc-100"
              >
                {incident.building?.name || incident.title}
              </h1>
              <span
                data-testid="header-building-revision"
                className="shrink-0 rounded-xs border border-zinc-700 bg-zinc-900 px-1.5 py-0.5 font-mono text-[10px] font-medium text-amber-300"
              >
                정보 수정 #{incident.buildingRevision}
              </span>
              {incident.responseLevel && incident.responseLevel.level > 0 && (
                <span
                  data-testid="header-response-level"
                  title={incident.responseLevel.basis}
                  className="shrink-0 rounded-xs border border-red-500/60 bg-red-600/90 px-1.5 py-0.5 text-[10px] font-bold text-white"
                >
                  {incident.responseLevel.label} 발령
                  {incident.responseLevel.issuedAt
                    ? ` · ${new Date(incident.responseLevel.issuedAt).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit', hour12: false })}`
                    : ''}
                </span>
              )}
            </div>
            <p className="truncate text-[11px] text-zinc-400 hidden md:block">
              {incident.building?.address}
            </p>
          </div>
        </div>

        {/* Center: Demo Perspective Selector (Dispatcher | Caller | Responder) */}
        <div className="flex items-center gap-2">
          <div
            role="group"
            aria-label="화면 전환"
            className="inline-flex items-center rounded-md border border-zinc-800 bg-zinc-900 p-0.5"
          >
            <span className="px-2 font-mono text-[10px] uppercase text-zinc-400 hidden lg:inline">
              화면 전환:
            </span>
            {(['dispatcher', 'caller', 'responder'] as Perspective[]).map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => handlePerspectiveChange(p)}
                data-testid={`perspective-btn-${p}`}
                className={`rounded-sm px-2.5 py-1 text-xs font-medium capitalize transition ${
                  perspective === p
                    ? 'bg-zinc-100 text-zinc-950 font-semibold shadow-xs'
                    : 'text-zinc-300 hover:bg-zinc-800 hover:text-zinc-100'
                }`}
              >
                {PERSPECTIVE_LABELS[p]}
              </button>
            ))}
          </div>
        </div>

        {/* Right: Active Call Controls (always accessible in Dispatch during a call) & Dispatcher Actions */}
        <div className="flex items-center gap-2">
          {/* Active Call Controls in Header */}
          {perspective !== 'caller' && (
            <div
              data-testid="header-call-controls"
              className="flex items-center gap-1.5 rounded-md border border-zinc-800 bg-zinc-900/90 px-2 py-1"
            >
              <span
                className={`h-2 w-2 rounded-full ${
                  isCallActive ? 'bg-emerald-400 animate-pulse' : 'bg-zinc-600'
                }`}
              />
              <span className="font-mono text-[10px] text-zinc-300 hidden sm:inline">
                {isCallActive ? '통화 중' : '통화 종료'}
              </span>
              {isCallActive ? (
                <>
                  <button
                    type="button"
                    onClick={() =>
                      callerLiveSession.connected
                        ? callerLiveSession.toggleMute()
                        : handleCallControl(isCallMuted ? 'unmute' : 'mute')
                    }
                    data-testid="header-call-mute-btn"
                    title={isCallMuted ? '신고자 음소거 해제' : '신고자 음소거'}
                    className={`rounded-xs px-1.5 py-0.5 text-[11px] font-medium transition ${
                      isCallMuted
                        ? 'bg-amber-500/20 text-amber-300'
                        : 'bg-zinc-800 text-zinc-200 hover:bg-zinc-700'
                    }`}
                  >
                    {isCallMuted ? (
                      <span className="inline-flex items-center gap-1">
                        <MicOff className="h-3 w-3 text-amber-400" />
                        음소거 해제
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1">
                        <Mic className="h-3 w-3 text-emerald-400" />
                        음소거
                      </span>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      callerLiveSession.stopSession();
                      void handleCallControl('end');
                    }}
                    data-testid="header-call-end-btn"
                    title="신고 접수 통화 종료"
                    className="inline-flex items-center gap-1 rounded-xs bg-red-600/90 px-1.5 py-0.5 text-[11px] font-medium text-white hover:bg-red-500"
                  >
                    <PhoneOff className="h-3 w-3" />
                    종료
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  onClick={() => handleCallControl('start')}
                  data-testid="header-call-resume-btn"
                  className="inline-flex items-center gap-1 rounded-xs bg-emerald-600/90 px-1.5 py-0.5 text-[11px] font-medium text-white hover:bg-emerald-500"
                >
                  <Phone className="h-3 w-3" />
                  통화 재개
                </button>
              )}
            </div>
          )}

          {/* Dispatcher Actions: Reconcile Facts & Share Incident */}
          {perspective === 'dispatcher' && (
            <>
              <button
                type="button"
                onClick={() => setReconcileDialogOpen(true)}
                data-testid="open-reconcile-modal-btn"
                className="inline-flex items-center gap-1.5 rounded-md border border-zinc-700 bg-zinc-900 px-2.5 py-1.5 text-xs font-medium text-zinc-200 hover:bg-zinc-800"
              >
                <SlidersHorizontal className="h-3.5 w-3.5 text-amber-400" />
                <span className="hidden sm:inline">정보 정정</span>
              </button>

              <button
                type="button"
                onClick={() => setShareDialogOpen(true)}
                data-testid="share-incident-btn"
                className="inline-flex items-center gap-1.5 rounded-md border border-amber-500/50 bg-amber-500 px-3 py-1.5 text-xs font-semibold text-black shadow-xs hover:bg-amber-400"
              >
                <Share2 className="h-3.5 w-3.5" />
                사건 공유
              </button>
            </>
          )}
        </div>
        <button
          type="button"
          onClick={() => setDayMode((v) => !v)}
          data-testid="theme-toggle"
          title={dayMode ? '야간 화면 (지휘차 안 눈부심 줄이기)' : '주간 화면'}
          className="inline-flex items-center gap-1 rounded-md border border-zinc-700 bg-zinc-900 px-2 py-1 text-[11px] font-medium text-zinc-100 hover:bg-zinc-800"
        >
          {dayMode ? <Moon className="h-3.5 w-3.5" /> : <Sun className="h-3.5 w-3.5" />}
          {dayMode ? '야간' : '주간'}
        </button>
      </header>

      {/* Responder Sub-Toolbar when in Responder Perspective */}
      {perspective === 'responder' && (
        <ResponderToolbar
          incident={incident}
          responderName={responderName}
          onChangeResponderName={setResponderName}
          liveSession={responderLiveSession}
          onPublishFieldReport={handlePublishFieldReport}
          onShareLiveSummary={handleShareLiveSummary}
        />
      )}

      {/* Main Content Area by Perspective */}
      {perspective === 'caller' ? (
        <main className="flex-1 overflow-hidden bg-zinc-950">
          <CallerPerspectiveView
            incident={incident}
            liveSession={callerLiveSession}
            onSendCallerTypedStatement={handleSendCallerTypedStatement}
            onCallControl={handleCallControl}
          />
        </main>
      ) : (
        <main className="relative flex flex-1 min-h-0 flex-col md:flex-row overflow-hidden">
          {/* Mobile View Switcher Bar (< md) */}
          <div className="shrink-0 flex md:hidden items-center justify-around border-b border-zinc-800 bg-zinc-900/90 p-1">
            <button
              type="button"
              onClick={() => setMobileTab('timeline')}
              className={`flex-1 inline-flex items-center justify-center gap-1.5 rounded-sm py-1 text-xs font-medium ${
                mobileTab === 'timeline'
                  ? 'bg-zinc-100 text-zinc-950 font-semibold'
                  : 'text-zinc-400'
              }`}
            >
              <MessageSquare className="h-3.5 w-3.5" />
              기록 ({incident.timeline.length})
            </button>
            <button
              type="button"
              onClick={() => setMobileTab('3d')}
              className={`flex-1 inline-flex items-center justify-center gap-1 rounded-sm py-1 text-xs font-medium ${
                mobileTab === '3d'
                  ? 'bg-amber-500 text-black font-semibold'
                  : 'text-zinc-400'
              }`}
            >
              <Box className="h-3.5 w-3.5" />
              3D 화면
            </button>
            <button
              type="button"
              onClick={() => setMobileTab('building')}
              className={`flex-1 inline-flex items-center justify-center gap-1 rounded-sm py-1 text-xs font-medium ${
                mobileTab === 'building'
                  ? 'bg-emerald-500 text-black font-semibold'
                  : 'text-zinc-400'
              }`}
            >
              <Building2 className="h-3.5 w-3.5" />
              건물
            </button>
            <button
              type="button"
              onClick={() => setMobileTab('map')}
              className={`flex-1 inline-flex items-center justify-center gap-1 rounded-sm py-1 text-xs font-medium ${
                mobileTab === 'map'
                  ? 'bg-sky-500 text-black font-semibold'
                  : 'text-zinc-400'
              }`}
            >
              <MapIcon className="h-3.5 w-3.5" />
              지도
            </button>
            <button
              type="button"
              onClick={() => setMobileTab('mdt')}
              data-testid="mobile-tab-mdt"
              className={`flex-1 inline-flex items-center justify-center gap-1 rounded-sm py-1 text-xs font-medium ${
                mobileTab === 'mdt' ? 'bg-red-500 text-white font-semibold' : 'text-zinc-400'
              }`}
            >
              <Siren className="h-3.5 w-3.5" />
              MDT
            </button>
            <button
              type="button"
              onClick={() => setMobileTab('placement')}
              data-testid="mobile-tab-placement"
              className={`flex-1 inline-flex items-center justify-center gap-1 rounded-sm py-1 text-xs font-medium ${
                mobileTab === 'placement' ? 'bg-red-500 text-white font-semibold' : 'text-zinc-400'
              }`}
            >
              <Truck className="h-3.5 w-3.5" />
              배치
            </button>
            <button
              type="button"
              onClick={() => setMobileTab('tactics')}
              data-testid="mobile-tab-tactics"
              className={`flex-1 inline-flex items-center justify-center gap-1 rounded-sm py-1 text-xs font-medium ${
                mobileTab === 'tactics' ? 'bg-orange-500 text-black font-semibold' : 'text-zinc-400'
              }`}
            >
              <Swords className="h-3.5 w-3.5" />
              전술
            </button>
            <button
              type="button"
              onClick={() => setMobileTab('video')}
              data-testid="mobile-tab-video"
              className={`flex-1 inline-flex items-center justify-center gap-1 rounded-sm py-1 text-xs font-medium ${
                mobileTab === 'video' ? 'bg-sky-500 text-black font-semibold' : 'text-zinc-400'
              }`}
            >
              <Video className="h-3.5 w-3.5" />
              영상
            </button>
            <button
              type="button"
              onClick={() => setMobileTab('crew')}
              data-testid="mobile-tab-crew"
              className={`flex-1 inline-flex items-center justify-center gap-1 rounded-sm py-1 text-xs font-medium ${
                mobileTab === 'crew' ? 'bg-red-500 text-black font-semibold' : (incident.crewAssessment?.emergencies ? 'text-red-300 animate-pulse' : 'text-zinc-400')
              }`}
            >
              <Footprints className="h-3.5 w-3.5" />
              대원
            </button>
          </div>

          {/* Left Pane: Chronological Conversation & Research Trace Timeline */}
          <section
            aria-label="사건 기록"
            style={{ width: `${leftWidthPct}%` }}
            className={`flex-1 md:flex-none md:h-full min-h-0 shrink-0 border-r border-zinc-800 max-md:!w-full ${
              mobileTab === 'timeline' ? 'flex flex-col' : 'hidden md:flex md:flex-col'
            }`}
          >
            {perspective === 'dispatcher' && <Kr119IntakeChecklist incident={incident} />}
            <ConversationTimeline
              incident={incident}
              perspective={perspective}
              participantName={perspective === 'responder' ? responderName : '상황실'}
              onSendTeamMessage={handleSendTeamMessage}
              onAskAi={handleAskAi}
              onOpenSource={handleOpenSource}
              onFocus3DElement={handleFocus3DElement}
              onTriggerResearch={handleTriggerResearch}
              onOpenBuildingReference={() => {
                setWorkspaceMode('building');
                setMobileTab('building');
              }}
              onStartDemo={handleStartDemo}
              onResetStandby={handleResetStandby}
            />
          </section>

          {/* Desktop Resizable Splitter Handle */}
          <div
            role="separator"
            aria-orientation="vertical"
            onPointerDown={() => {
              isResizingRef.current = true;
            }}
            title="끌어서 기록창과 3D 화면 크기 조절"
            className="hidden md:flex w-1.5 cursor-col-resize items-center justify-center bg-zinc-900 hover:bg-amber-500/50 transition-colors"
          >
            <div className="h-8 w-0.5 rounded-full bg-zinc-700" />
          </div>

          {/* Right Pane: Large 3D Scene & Google Maps Platform Workspace */}
          <section
            aria-label="3D·지도 화면"
            className={`flex-1 h-full flex-col overflow-hidden bg-zinc-950 ${
              mobileTab === 'timeline' ? 'hidden md:flex' : 'flex'
            }`}
          >
            {/* Workspace Mode Switcher (3D Building Scene | Original Exterior & Photos | Google Map & Routes) */}
            <div className="hidden md:flex items-center justify-between border-b border-zinc-800 bg-zinc-950 px-3 py-1.5 text-xs">
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => switchDesktopWorkspace('3d')}
                  data-testid="workspace-mode-3d"
                  className={`inline-flex items-center gap-1.5 rounded-sm px-2.5 py-1 text-xs font-medium transition ${
                    workspaceMode === '3d'
                      ? 'bg-zinc-100 text-zinc-950 font-semibold'
                      : 'bg-zinc-900 text-zinc-300 hover:bg-zinc-800'
                  }`}
                >
                  <Box className="h-3.5 w-3.5 text-amber-500" />
                  3D 건물
                </button>
                <button
                  type="button"
                  onClick={() => switchDesktopWorkspace('building')}
                  data-testid="workspace-mode-building"
                  className={`inline-flex items-center gap-1.5 rounded-sm px-2.5 py-1 text-xs font-medium transition ${
                    workspaceMode === 'building'
                      ? 'bg-zinc-100 text-zinc-950 font-semibold'
                      : 'bg-zinc-900 text-zinc-300 hover:bg-zinc-800'
                  }`}
                >
                  <Building2 className="h-3.5 w-3.5 text-emerald-400" />
                  사진·평면도
                </button>
                <button
                  type="button"
                  onClick={() => switchDesktopWorkspace('map')}
                  data-testid="workspace-mode-map"
                  className={`inline-flex items-center gap-1.5 rounded-sm px-2.5 py-1 text-xs font-medium transition ${
                    workspaceMode === 'map'
                      ? 'bg-zinc-100 text-zinc-950 font-semibold'
                      : 'bg-zinc-900 text-zinc-300 hover:bg-zinc-800'
                  }`}
                >
                  <VehicleArt kind="command" width={30} className="shrink-0" />
                  지도·출동 경로
                </button>
                <button
                  type="button"
                  onClick={() => switchDesktopWorkspace('live')}
                  data-testid="workspace-mode-live"
                  className={`inline-flex items-center gap-1.5 rounded-sm px-2.5 py-1 text-xs font-medium transition ${
                    workspaceMode === 'live'
                      ? 'bg-zinc-100 text-zinc-950 font-semibold'
                      : 'bg-zinc-900 text-zinc-300 hover:bg-zinc-800'
                  }`}
                >
                  <Activity className="h-3.5 w-3.5 text-red-400" />
                  실시간 교통·CCTV
                </button>
                <button
                  type="button"
                  onClick={() => switchDesktopWorkspace('mdt')}
                  data-testid="workspace-mode-mdt"
                  className={`inline-flex items-center gap-1.5 rounded-sm px-2.5 py-1 text-xs font-medium transition ${
                    workspaceMode === 'mdt'
                      ? 'bg-red-600 text-white font-semibold'
                      : 'bg-zinc-900 text-zinc-300 hover:bg-zinc-800'
                  }`}
                >
                  <VehicleArt kind="pump" width={30} className="shrink-0" />
                  MDT 긴급 경로
                </button>
                <button
                  type="button"
                  onClick={() => switchDesktopWorkspace('placement')}
                  data-testid="workspace-mode-placement"
                  className={`inline-flex items-center gap-1.5 rounded-sm px-2.5 py-1 text-xs font-medium transition ${
                    workspaceMode === 'placement'
                      ? 'bg-red-600 text-white font-semibold'
                      : 'bg-zinc-900 text-zinc-300 hover:bg-zinc-800'
                  }`}
                >
                  <VehicleArt kind="tanker" width={30} className="shrink-0" />
                  차량 배치
                  {incident.arrivalGuide?.nextUp && (
                    <span className="ml-0.5 rounded-full bg-amber-500 px-1.5 text-[10px] font-bold text-black">
                      {incident.arrivalGuide.items.filter((i) => i.status === 'arrived').length || '안내'}
                    </span>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => switchDesktopWorkspace('tactics')}
                  data-testid="workspace-mode-tactics"
                  className={`inline-flex items-center gap-1.5 rounded-sm px-2.5 py-1 text-xs font-medium transition ${
                    workspaceMode === 'tactics'
                      ? 'bg-orange-500 text-black font-semibold'
                      : 'bg-zinc-900 text-zinc-300 hover:bg-zinc-800'
                  }`}
                >
                  <Swords className="h-3.5 w-3.5 text-orange-400" />
                  진압 전술
                  {(incident.tactics?.crewRisks ?? []).some((r) => r.level === 'high' && r.observed.length > 0) && (
                    <span className="ml-0.5 h-1.5 w-1.5 rounded-full bg-red-500" />
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => switchDesktopWorkspace('video')}
                  data-testid="workspace-mode-video"
                  className={`inline-flex items-center gap-1.5 rounded-sm px-2.5 py-1 text-xs font-medium transition ${
                    workspaceMode === 'video'
                      ? 'bg-sky-500 text-black font-semibold'
                      : 'bg-zinc-900 text-zinc-300 hover:bg-zinc-800'
                  }`}
                >
                  <Video className="h-3.5 w-3.5 text-sky-300" />
                  현장 영상
                  {(incident.commandAlerts ?? []).filter((a) => a.status === 'new').length > 0 && (
                    <span className="ml-0.5 rounded-full bg-red-600 px-1.5 text-[10px] font-bold text-white">
                      {(incident.commandAlerts ?? []).filter((a) => a.status === 'new').length}
                    </span>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => switchDesktopWorkspace('crew')}
                  data-testid="workspace-mode-crew"
                  className={`inline-flex items-center gap-1.5 rounded-sm px-2.5 py-1 text-xs font-medium transition ${
                    workspaceMode === 'crew'
                      ? 'bg-red-500 text-black font-semibold'
                      : 'bg-zinc-900 text-zinc-300 hover:bg-zinc-800'
                  }`}
                >
                  <VehicleArt kind="rescue" width={30} className="shrink-0" />
                  대원 위치·RIT
                  {(incident.crewAssessment?.emergencies ?? 0) + (incident.phoneLocate?.members.filter((m) => m.status === 'missing').length ?? 0) > 0 && (
                    <span className="ml-0.5 animate-pulse rounded-full bg-red-600 px-1.5 text-[10px] font-bold text-white">
                      {(incident.crewAssessment?.emergencies ?? 0) + (incident.phoneLocate?.members.filter((m) => m.status === 'missing').length ?? 0)}
                    </span>
                  )}
                </button>
              </div>
            </div>

            {/* Visual Content Container */}
            <div className="flex flex-1 overflow-hidden">
              {((workspaceMode === '3d' && mobileTab === 'timeline') || mobileTab === '3d') && (
                <div className="w-full h-full overflow-hidden">
                  <ThreeSceneWorkspace
                    incident={incident}
                    selectedFloor={selectedFloor}
                    onSelectFloor={setSelectedFloor}
                    selectedElement={selected3DElement}
                    onSelectElement={setSelected3DElement}
                    onOpenSource={handleOpenSource}
                    isDispatcher={perspective === 'dispatcher'}
                    onStartDemoScenario={handleStartDemo}
                    onSelectStagingCandidate={(stagingId, status) =>
                      void handleSubmitCorrection({
                        correctionType: 'staging_selection',
                        stagingId,
                        stagingStatus: status,
                      })
                    }
                    onPlaceCustomStaging={(type, localPosition) =>
                      void handleSubmitCorrection({
                        correctionType: 'staging_selection',
                        customStaging: {
                          type,
                          label:
                            type === 'truck_staging'
                              ? '상황실 지정 차량 배치 위치'
                              : '상황실 지정 임시응급의료소',
                          localPosition,
                          coordinates: {
                            lat:
                              (incident.building?.coordinates.lat || 37.7915) +
                              (Math.random() - 0.5) * 0.0008,
                            lng:
                              (incident.building?.coordinates.lng || -122.3985) +
                              (Math.random() - 0.5) * 0.0008,
                          },
                        },
                      })
                    }
                  />
                </div>
              )}

              {((workspaceMode === 'building' && mobileTab === 'timeline') ||
                mobileTab === 'building') && (
                <div className="w-full h-full overflow-hidden">
                  <BuildingReferenceView
                    incident={incident}
                    onOpenSource={handleOpenSource}
                    onJumpTo3DFloor={(floor) => {
                      setSelectedFloor(floor);
                      setWorkspaceMode('3d');
                      setMobileTab('3d');
                    }}
                  />
                </div>
              )}

              {((workspaceMode === 'mdt' && mobileTab === 'timeline') || mobileTab === 'mdt') && (
                <div className="w-full h-full overflow-hidden">
                  <MdtWorkspace incident={incident} />
                </div>
              )}

              {((workspaceMode === 'placement' && mobileTab === 'timeline') || mobileTab === 'placement') && (
                <div className="w-full h-full overflow-hidden">
                  <PlacementGuideWorkspace incident={incident} />
                </div>
              )}

              {((workspaceMode === 'video' && mobileTab === 'timeline') || mobileTab === 'video') && (
                <div className="w-full h-full overflow-hidden">
                  <VideoCommandWorkspace incident={incident} by={perspective === 'responder' ? responderName : '현장지휘대'} />
                </div>
              )}

              {((workspaceMode === 'crew' && mobileTab === 'timeline') || mobileTab === 'crew') && (
                <div className="w-full h-full overflow-hidden">
                  <CrewTrackingWorkspace incident={incident} by={perspective === 'responder' ? responderName : '현장지휘대'} />
                </div>
              )}

              {((workspaceMode === 'tactics' && mobileTab === 'timeline') || mobileTab === 'tactics') && (
                <div className="w-full h-full overflow-hidden">
                  <TacticsWorkspace incident={incident} reporter={perspective === 'responder' ? responderName : '상황실'} />
                </div>
              )}

              {workspaceMode === 'live' && mobileTab === 'timeline' && (
                <div className="w-full h-full overflow-hidden">
                  <LiveTrafficView incident={incident} />
                </div>
              )}

              {((workspaceMode === 'map' && mobileTab === 'timeline') || mobileTab === 'map') && (
                <div className="w-full h-full overflow-hidden">
                  <MapWorkspace
                    incident={incident}
                    mapsApiKey={mapsApiKey}
                    isDispatcher={perspective === 'dispatcher'}
                    onUpdateStagingSite={(stagingId, patch) =>
                      void fetch('/api/incident/staging-site', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ stagingId, ...patch }),
                      })
                    }
                    onOpenPlacementGuide={() => {
                      setWorkspaceMode('placement');
                      setMobileTab((t) => (t === 'timeline' ? t : 'placement'));
                    }}
                    onSwitchTo3D={() => {
                      setWorkspaceMode('3d');
                      setMobileTab('3d');
                    }}
                    onSelectStagingCandidate={(stagingId, status) =>
                      void handleSubmitCorrection({
                        correctionType: 'staging_selection',
                        stagingId,
                        stagingStatus: status,
                      })
                    }
                    onPlaceCustomStaging={(type, localPosition) =>
                      void handleSubmitCorrection({
                        correctionType: 'staging_selection',
                        customStaging: {
                          type,
                          label:
                            type === 'truck_staging'
                              ? '상황실 지정 차량 배치 위치 (지도)'
                              : '상황실 지정 임시응급의료소 (지도)',
                          localPosition,
                          coordinates: {
                            lat: (incident.building?.coordinates.lat || 37.7915) - 0.0004,
                            lng: (incident.building?.coordinates.lng || -122.3985) + 0.0005,
                          },
                        },
                      })
                    }
                  />
                </div>
              )}
            </div>
          </section>
        </main>
      )}

      {/* Source Document / Permit Sheet Preview Dialog */}
      <SourcePreviewDialog
        source={previewSource}
        initialPage={previewPage}
        open={sourceDialogOpen}
        onOpenChange={setSourceDialogOpen}
        onFocusFloorIn3D={(floor) => handleFocus3DElement(floor)}
      />

      {/* Dispatcher Share Incident Link Modal */}
      <ShareIncidentDialog
        open={shareDialogOpen}
        onOpenChange={setShareDialogOpen}
        shareUrl={shareUrl}
        incident={incident}
        onSwitchToResponder={() => handlePerspectiveChange('responder')}
      />

      {/* Dispatcher Reconcile / Correct Facts Modal */}
      <ReconcileFactsDialog
        open={reconcileDialogOpen}
        onOpenChange={setReconcileDialogOpen}
        incident={incident}
        onSubmitCorrection={handleSubmitCorrection}
      />
    </div>
    </DayModeContext.Provider>
  );
}
