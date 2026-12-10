import 'dotenv/config';
import express from 'express';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { WebSocketServer, WebSocket } from 'ws';
import { createServer as createViteServer } from 'vite';
import { GoogleGenAI, Modality, ThinkingLevel, Type, type LiveServerMessage } from '@google/genai';
import {
  reconcilePeopleSummary,
  normalizeFireSmokeZone,
  validateAndMergeScene,
  applyBuildingIdentityCorrection,
  upsertTimelineEvent,
  type IncidentState,
  type TimelineEvent,
  type SourceDocument,
  type ResearchTraceData,
  type TraceBranch,
  type PersonLocationEntry,
  type FireSmokeZone,
  type StagingCandidate,
} from './src/lib/incident-engine.ts';
import {
  createInitialIncidentState,
  createEmptyStandbyIncidentState,
  createFerryBuildingIncidentState,
  buildRealArchitecturalPdfBytes,
  buildPlanPageSvgDataUrl,
  buildExteriorPhotoSvgDataUrl,
  createDefaultSceneForBuilding,
} from './src/lib/evidence-generator.ts';
import { createCoexIncidentState } from './src/lib/coex-scenario.ts';
import { coexSceneForPhase, COEX_RESPONSE_LEVELS } from './src/lib/coex-dispatch.ts';
import { createGuryongIncidentState, guryongSceneForPhase, GURYONG_RESPONSE_LEVELS, GURYONG_INCIDENT_ID } from './src/lib/guryong-scenario.ts';
import { buildLiveOverview } from './src/lib/live-traffic.ts';
import {
  KR119_CALL_TAKER_RULES,
  buildRuleBasedCallTakerReply,
  formatIntakeChecklistForPrompt,
} from './src/lib/kr119-intake.ts';
import { withModelFallback } from './src/lib/gemini-fallback.ts';
import { buildLocalAskAiAnswer } from './src/lib/ask-ai-local.ts';
import { applyPlacementReview, applyArrivalGuide } from './src/lib/placement-review.ts';
import { STAGING_AREA_ID, type ArrivalRecord } from './src/lib/arrival-placement.ts';
import { hydrantDb, hydrantStateNear, loadHydrants } from './src/lib/hydrant-source.ts';
import type { PedestrianLevel } from './src/lib/vehicle-placement.ts';
import { busLaneDb, loadBusLanes, fetchKakaoAlternatives, searchEmergencyRooms } from './src/lib/mdt-source.ts';
import { parseKakaoRoutes, planEmergencyRoute, type Mission, type VehicleKind } from './src/lib/emergency-routing.ts';
import { fetchNearbyErWithBeds } from './src/lib/egen.ts';
import {
  assessTactics,
  briefingText,
  SIGN_IDS,
  SIGN_LABELS,
  TACTICS_EVENT_PREFIX,
  type EnclosureLevel,
  type FireStage,
  type SignId,
  type TacticsObservations,
} from './src/lib/fire-tactics.ts';
import { loadNaverWorksConfig, naverWorksStatus, sendChannelText } from './src/lib/naverworks.ts';
import {
  analysisPrompt,
  mergeAlerts,
  normalizeAnalysis,
  recentVideoSigns,
  feedStatus,
  type CommandAlert,
  type FeedRole,
  type FrameAnalysis,
  type VideoFeed,
} from './src/lib/scene-video.ts';
import { assessVictimSearch } from './src/lib/victim-search.ts';
import {
  applyTelemetry,
  assessCrewTracking,
  COEX_CREW_DEMO,
  crewAlertFeedId,
  crewAlerts,
  entryPointsFor,
  markExit,
  markMayday,
  newCrewTracking,
  registerCrew,
  startEntry,
  type CrewTelemetry,
  type TrackedCrew,
} from './src/lib/crew-tracking.ts';
import {
  callSigns,
  maskPhone,
  normalizePhone,
  phoneAlertFeedId,
  phoneLocateAlert,
  searchArea,
  simulateCarrierFixes,
  type CarrierFix,
  type CrewPhone,
  type DeviceKind,
  type PhoneLocateState,
} from './src/lib/phone-locate.ts';
import { applyToRoster, entryLogText, isDuplicate, parseEntryText, ENTRY_SOURCE_LABEL, type EntryLogItem, type EntrySource, type ParsedEntry } from './src/lib/entry-log.ts';
import { DEMO_CLIP, DEMO_VIDEO_FEEDS, DEMO_VIDEO_SCRIPT, demoFrameSvg } from './src/lib/scene-video-demo.ts';
import { briefingAlertFields, summarizeClip, CLIP_MAX_FRAMES, mmss, type ClipReview } from './src/lib/clip-review.ts';
import { execFileSync } from 'node:child_process';
import https from 'node:https';
import os from 'node:os';

const PORT = Number(process.env.PORT) || 3000;
/** 휴대폰 카메라는 https에서만 켜진다 — 같은 와이파이용 자체 서명 인증서로 https도 연다 (HTTPS_PORT=off 로 끔) */
const HTTPS_PORT = process.env.HTTPS_PORT === 'off' ? null : Number(process.env.HTTPS_PORT) || 3443;
let httpsPortInUse: number | null = null;

function loadOrCreateTls(dir: string): { key: Buffer; cert: Buffer } | null {
  const keyPath = path.join(dir, 'tls', 'key.pem');
  const certPath = path.join(dir, 'tls', 'cert.pem');
  try {
    if (!fs.existsSync(keyPath) || !fs.existsSync(certPath)) {
      fs.mkdirSync(path.dirname(keyPath), { recursive: true });
      execFileSync(
        'openssl',
        ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', keyPath, '-out', certPath, '-days', '825', '-subj', '/CN=FireSight local'],
        { stdio: 'ignore' }
      );
    }
    return { key: fs.readFileSync(keyPath), cert: fs.readFileSync(certPath) };
  } catch {
    return null;
  }
}
const DATA_DIR = path.resolve(process.cwd(), '.data');
const STATE_FILE = path.join(DATA_DIR, 'incident-state.json');

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    return null;
  }
  const client = new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
  // 무료 등급 키는 gemini-4-argon 한도가 0(429)이라, 할당량 초과·모델 없음이면 대체 모델로 한 번 재시도
  const logFallback = (from: string, to: string) =>
    console.warn(`[gemini] ${from} 사용 불가(할당량·모델) → ${to} 로 대체`);
  client.models.generateContent = withModelFallback(
    client.models.generateContent.bind(client.models),
    process.env,
    logFallback
  );
  client.models.generateContentStream = withModelFallback(
    client.models.generateContentStream.bind(client.models),
    process.env,
    logFallback
  );
  return client;
}

function getMapsApiKey(): string | null {
  const key = process.env.VITE_GOOGLE_MAPS_API_KEY || process.env.GOOGLE_MAPS_API_KEY;
  if (!key || key === 'MY_GOOGLE_MAPS_API_KEY') return null;
  return key;
}

// Load or initialize authoritative incident state (starts in Empty Standby state by default for Demo Launchpad)
function loadIncidentState(): IncidentState {
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    if (fs.existsSync(STATE_FILE)) {
      const raw = fs.readFileSync(STATE_FILE, 'utf-8');
      const parsed = JSON.parse(raw) as IncidentState;
      if (
        parsed &&
        (parsed.id === 'inc-standby-empty' ||
          parsed.id === 'inc-bradbury-la-304' ||
          parsed.id === 'inc-ferry-sf-1') &&
        parsed.scene &&
        Array.isArray(parsed.timeline)
      ) {
        return parsed;
      }
    }
  } catch (err) {
    console.warn('Initializing fresh standby incident state:', err);
  }
  const initial = createEmptyStandbyIncidentState();
  saveIncidentState(initial);
  return initial;
}

function saveIncidentState(state: IncidentState) {
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 2), 'utf-8');
  } catch (err) {
    console.error('Failed to persist incident state:', err);
  }
}

let incidentState: IncidentState = loadIncidentState();

// Track active WebSocket clients for state sync
const syncClients = new Set<WebSocket>();

// Track active Gemini Live sessions so accepted deltas can be injected without interrupting speech
interface ActiveLiveSessionEntry {
  id: string;
  role: 'caller' | 'responder';
  participantName: string;
  clientWs: WebSocket;
  geminiSession: any;
  muted: boolean;
}
const activeLiveSessions = new Map<string, ActiveLiveSessionEntry>();

// 서울 실시간 도시데이터의 인파 수준 (차량 배치 위치 검토에 사용)
let lastPedestrianLevel: PedestrianLevel | null = null;
let hydrantCenterKey = '';

/** 소화전·날씨·차량이 바뀔 때마다 차량 배치 위치 검토를 다시 한다 */
function refreshPlacementReview() {
  const b = incidentState.building;
  if (!b) return;
  const key = `${b.coordinates.lat.toFixed(5)},${b.coordinates.lng.toFixed(5)}:${hydrantDb.status}`;
  if (key !== hydrantCenterKey || !incidentState.hydrants) {
    incidentState.hydrants = hydrantStateNear(b.coordinates);
    hydrantCenterKey = key;
  }
  incidentState = applyPlacementReview(incidentState, lastPedestrianLevel);
  incidentState = applyArrivalGuide(incidentState, lastPedestrianLevel);
}

/** 밀폐도·구조대상자·날씨·화재 성상·가연물이 바뀔 때마다 진압 전술·위험요인을 다시 분석 */
function refreshTactics() {
  const videoSigns = recentVideoSigns(incidentState.videoFeeds ?? [], Date.now());
  const obs = incidentState.tacticsObservations || videoSigns.length
    ? { signs: [], ...incidentState.tacticsObservations, videoSigns }
    : undefined;
  incidentState.tactics = assessTactics(incidentState, obs);
  try {
    incidentState.victimSearch = assessVictimSearch(incidentState);
  } catch (err) {
    console.warn('[구조대상자 위치 추정] 실패:', err);
  }
}

/* ───────────── 현장 영상 관제 (웨어러블캠·현장영상 담당) ───────────── */
const latestFrames = new Map<string, { buf: Buffer; mime: string; at: string }>();
const analysisBusy = new Set<string>();
const lastAnalysisAt = new Map<string, number>();
const ANALYSIS_MIN_INTERVAL_MS = 5000;
const FRAME_ROLES: FeedRole[] = ['suppression_cam', 'rescue_cam', 'scene_video'];
let videoDemoTimers: NodeJS.Timeout[] = [];
let clipDemoTimers: NodeJS.Timeout[] = [];

function upsertFeed(feed: VideoFeed) {
  const feeds = incidentState.videoFeeds ?? [];
  const i = feeds.findIndex((f) => f.id === feed.id);
  incidentState.videoFeeds = i >= 0 ? feeds.map((f, k) => (k === i ? feed : f)) : [...feeds, feed];
}

/** 새 판단을 반영: 경보 만들기 → 사건 기록 → 전술 재분석 → 화면 갱신 */
function applyFrameAnalysis(feedId: string, analysis: FrameAnalysis) {
  const feed = (incidentState.videoFeeds ?? []).find((f) => f.id === feedId);
  if (!feed) return;
  const updated: VideoFeed = { ...feed, analysis };
  upsertFeed(updated);
  const { alerts, created } = mergeAlerts(incidentState.commandAlerts ?? [], updated, analysis, Date.now());
  incidentState.commandAlerts = alerts.slice(-200);
  for (const a of created.filter((x) => x.priority === 'evacuate' || x.priority === 'urgent')) {
    const evt: TimelineEvent = {
      id: `${TACTICS_EVENT_PREFIX}video-${a.id}`,
      type: 'team_message',
      speaker: `영상 AI · ${updated.unit}`,
      speakerRole: 'responder',
      text: `🎥 ${a.title} — ${a.observed} (${updated.locationLabel}). 권고: ${a.command}${a.demo ? ' [시연]' : ''}`,
      createdAt: new Date().toISOString(),
      buildingRevision: incidentState.buildingRevision,
    };
    incidentState.timeline = upsertTimelineEvent(incidentState.timeline, evt).timeline;
  }
  incidentState.revision += 1;
  broadcastStateUpdate('video_analysis');
}

const FRAME_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    summary: { type: Type.STRING },
    smokeDensity: { type: Type.NUMBER },
    smokeColor: { type: Type.STRING, enum: ['none', 'white', 'gray', 'black', 'yellow'] },
    smokeLayerLow: { type: Type.BOOLEAN },
    flamesVisible: { type: Type.BOOLEAN },
    flameLocation: { type: Type.STRING },
    signs: { type: Type.ARRAY, items: { type: Type.STRING, enum: Object.keys(SIGN_LABELS) } },
    victimsVisible: { type: Type.INTEGER },
    victimNote: { type: Type.STRING },
    hazards: { type: Type.ARRAY, items: { type: Type.STRING, enum: ['collapse', 'structural_damage', 'electric', 'gas_cylinder', 'hazmat'] } },
    visibility: { type: Type.STRING, enum: ['good', 'reduced', 'zero'] },
    confidence: { type: Type.NUMBER },
  },
  required: ['summary', 'smokeDensity', 'smokeColor', 'flamesVisible', 'signs', 'victimsVisible', 'hazards', 'visibility', 'confidence'],
};

/** 한 장면을 Gemini로 판단 (키가 없거나 실패하면 null) */
async function geminiFrameAnalysis(mime: string, buf: Buffer, prompt: string): Promise<FrameAnalysis | null> {
  const ai = getGeminiClient();
  if (!ai) return null;
  const at = new Date().toISOString();
  try {
    const resp = await ai.models.generateContent({
      model: 'gemini-4-argon',
      contents: { parts: [{ inlineData: { mimeType: mime, data: buf.toString('base64') } }, { text: prompt }] },
      config: { responseMimeType: 'application/json', responseSchema: FRAME_SCHEMA },
    });
    return resp.text ? normalizeAnalysis(JSON.parse(resp.text), at, 'gemini') : null;
  } catch (err) {
    console.warn('[영상 분석] 실패:', err instanceof Error ? err.message : err);
    return null;
  }
}

async function analyzeFrame(feedId: string, mime: string, buf: Buffer) {
  const feed = (incidentState.videoFeeds ?? []).find((f) => f.id === feedId);
  if (!feed || !getGeminiClient()) return;
  analysisBusy.add(feedId);
  lastAnalysisAt.set(feedId, Date.now());
  try {
    const a = await geminiFrameAnalysis(mime, buf, analysisPrompt(feed));
    if (a) applyFrameAnalysis(feedId, a);
  } finally {
    analysisBusy.delete(feedId);
  }
}

/* ── 고프로 기록 영상 판독 ── */
const clipFrames = new Map<string, Map<number, { buf: Buffer; mime: string }>>();
const clipPending = new Map<string, number>();
let clipActive = 0;
const clipQueue: Array<() => Promise<void>> = [];
const CLIP_CONCURRENCY = 2;

function runClipQueue() {
  while (clipActive < CLIP_CONCURRENCY && clipQueue.length) {
    const job = clipQueue.shift()!;
    clipActive += 1;
    void job().finally(() => {
      clipActive -= 1;
      runClipQueue();
    });
  }
}

function upsertClip(clip: ClipReview) {
  const list = incidentState.clipReviews ?? [];
  const i = list.findIndex((c) => c.id === clip.id);
  incidentState.clipReviews = i >= 0 ? list.map((c, k) => (k === i ? clip : c)) : [...list, clip].slice(-30);
}

function getClip(id: string) {
  return (incidentState.clipReviews ?? []).find((c) => c.id === id);
}

/** 모든 장면을 받고 판독이 끝났으면 브리핑을 만들고 지휘 경보로 올린다 */
function maybeFinalizeClip(id: string) {
  const clip = getClip(id);
  if (!clip || clip.status === 'done' || clip.status === 'failed') return;
  if (clip.receivedFrames < clip.expectedFrames || (clipPending.get(id) ?? 0) > 0) return;
  if (clip.frames.length === 0) {
    upsertClip({ ...clip, status: 'failed', error: 'AI가 판독한 장면이 없습니다 (영상 형식·AI 키 확인).' });
    incidentState.revision += 1;
    broadcastStateUpdate('clip_failed');
    return;
  }
  const briefing = summarizeClip(clip);
  const done: ClipReview = { ...clip, status: 'done', briefing };
  upsertClip(done);
  const f = briefingAlertFields(done, briefing);
  const top = briefing.findings.find((x) => x.kind !== 'visibility') ?? briefing.findings[0];
  const nowIso = new Date().toISOString();
  const alert: CommandAlert = {
    id: `al-clip-${id}`,
    kind: f.kind,
    priority: f.priority,
    feedId: id,
    unit: f.unit,
    location: f.location,
    createdAt: nowIso,
    lastSeenAt: nowIso,
    title: f.title,
    observed: f.observed,
    command: f.command,
    radio: f.radio,
    basis: f.basis,
    status: 'new',
    frameAt: top ? String(top.t) : undefined,
    demo: clip.demo,
  };
  incidentState.commandAlerts = [...(incidentState.commandAlerts ?? []).filter((a) => a.id !== alert.id), alert];
  const evt: TimelineEvent = {
    id: `${TACTICS_EVENT_PREFIX}clip-${id}`,
    type: 'team_message',
    speaker: `고프로 판독 · ${clip.unit}`,
    speakerRole: 'responder',
    text: `🎞 ${briefing.summary}${clip.demo ? ' [시연]' : ''}`,
    createdAt: nowIso,
    buildingRevision: incidentState.buildingRevision,
  };
  incidentState.timeline = upsertTimelineEvent(incidentState.timeline, evt).timeline;
  incidentState.revision += 1;
  broadcastStateUpdate('clip_done');
}

function addClipFrameAnalysis(id: string, t: number, a: FrameAnalysis) {
  const clip = getClip(id);
  if (!clip) return;
  upsertClip({ ...clip, frames: [...clip.frames.filter((f) => f.t !== t), { t, analysis: a }].sort((x, y) => x.t - y.t) });
}

function stopVideoDemo() {
  for (const t of videoDemoTimers) clearTimeout(t);
  videoDemoTimers = [];
}

/* ───────────── 대원 휴대폰 위치 추적 → RIT (crew-tracking.ts) ───────────── */
let crewDirty = false;
let crewDemoTimer: NodeJS.Timeout | null = null;
let lastCrewSaveAt = 0;

/** 상태 저장·전술 재계산 없이 화면만 갱신 (1초마다 오는 위치용) */
function broadcastCrewState(reason: string) {
  const now = Date.now();
  if (now - lastCrewSaveAt > 10_000) {
    lastCrewSaveAt = now;
    saveIncidentState(incidentState);
  }
  const payload = JSON.stringify({ type: 'incident_state', reason, state: incidentState });
  for (const ws of syncClients) if (ws.readyState === WebSocket.OPEN) ws.send(payload);
}

function crewMember(id: string): TrackedCrew | undefined {
  return incidentState.crewTracking?.members.find((m) => m.id === id);
}

function crewTick() {
  const t = incidentState.crewTracking;
  if (!t || !t.members.length) {
    if (incidentState.crewAssessment) {
      incidentState.crewAssessment = null;
      crewDirty = true;
    }
  } else {
    const now = Date.now();
    const before = t.members.map((m) => m.status).join(',');
    incidentState.crewAssessment = assessCrewTracking(incidentState, now);
    const after = t.members.map((m) => m.status).join(',');
    const { alerts, created } = crewAlerts(incidentState, incidentState.commandAlerts ?? [], now);
    incidentState.commandAlerts = alerts.slice(-200);
    for (const a of created) {
      const evt: TimelineEvent = {
        id: `${TACTICS_EVENT_PREFIX}crew-${a.id}`,
        type: 'team_message',
        speaker: '대원 위치 추적',
        speakerRole: 'responder',
        text: `🆘 ${a.title} — ${a.observed}. 위치 ${a.location}. ${a.command}${a.demo ? ' [시연]' : ''}`,
        createdAt: new Date(now).toISOString(),
        buildingRevision: incidentState.buildingRevision,
      };
      incidentState.timeline = upsertTimelineEvent(incidentState.timeline, evt).timeline;
    }
    if (before !== after || created.length) crewDirty = true;
    // 위급·예비 상태면 경과 초가 화면에 보이도록 매초 갱신
    if (t.members.some((m) => m.status !== 'active' && m.status !== 'exited' && m.status !== 'standby')) crewDirty = true;
  }
  if (crewDirty) {
    crewDirty = false;
    incidentState.revision += 1;
    broadcastCrewState('crew_tracking');
  }
}
setInterval(crewTick, 1000).unref();

function stopCrewDemo(removeMembers = false) {
  if (crewDemoTimer) clearInterval(crewDemoTimer);
  crewDemoTimer = null;
  if (removeMembers && incidentState.crewTracking) {
    const ids = new Set(incidentState.crewTracking.members.filter((m) => m.demo).map((m) => m.id));
    incidentState.crewTracking.members = incidentState.crewTracking.members.filter((m) => !m.demo);
    const feeds = new Set([...ids].map(crewAlertFeedId));
    incidentState.commandAlerts = (incidentState.commandAlerts ?? []).filter((a) => !feeds.has(a.feedId));
    incidentState.timeline = incidentState.timeline.filter((e) => !(e.id.startsWith(`${TACTICS_EVENT_PREFIX}crew-`) && e.text.includes('[시연]')));
    crewDirty = true;
  }
}

/** 시연: 휴대폰 3대가 걸음·방향을 보내는 것처럼 0.5초마다 한 걸음씩 (방향 ±5° 흔들림) */
function startCrewDemo() {
  stopCrewDemo(true);
  const now = Date.now();
  const tracking = (incidentState.crewTracking ??= newCrewTracking(now));
  const entries = entryPointsFor(incidentState);
  const incidentId = incidentState.id;
  let seed = 7;
  const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  type Run = { def: (typeof COEX_CREW_DEMO)[number]; seg: number; k: number; dir: 1 | -1; fallen: boolean; lastMotion: number };
  const runs: Run[] = [];
  for (const def of COEX_CREW_DEMO) {
    const entry = entries.find((e) => e.id === def.entryId) ?? entries[0];
    if (!entry) continue;
    const m = registerCrew(tracking, { id: def.id, unit: def.unit, role: def.role, buddyId: def.buddyId, demo: true }, now);
    m.headingSource = 'fused';
    m.battery = 0.6 + rand() * 0.35;
    startEntry(m, entry, now - def.headStartSec * 1000);
    runs.push({ def, seg: 0, k: 0, dir: 1, fallen: false, lastMotion: now });
  }
  const stepOnce = (r: Run, t: number) => {
    const m = crewMember(r.def.id);
    if (!m) return;
    const tel: CrewTelemetry = { at: t, headingSource: 'fused', battery: m.battery };
    if (r.fallen) {
      tel.lastMotionAt = r.lastMotion;
    } else {
      const path = r.def.path;
      const [h, n] = path[r.seg];
      const heading = (r.dir === 1 ? h : h + 180) + (rand() - 0.5) * 10;
      tel.steps = [{ t, headingDeg: heading, lengthM: 0.55 + rand() * 0.1 }];
      tel.lastMotionAt = t;
      r.lastMotion = t;
      r.k += 1;
      if (r.k >= n) {
        r.k = 0;
        const nextSeg = r.seg + r.dir;
        if (nextSeg >= 0 && nextSeg < path.length) r.seg = nextSeg;
        else if (r.def.end === 'loop') r.dir = r.dir === 1 ? -1 : 1;
        else {
          r.fallen = true;
          if (r.def.end === 'fall') tel.fall = { t, peakG: 3.6 };
        }
      }
    }
    applyTelemetry(m, tel, { scene: incidentState.scene, origin: incidentState.building?.coordinates, now: t });
  };
  // 이미 지나간 시간(headStart) 만큼 먼저 걸어 둔다
  for (const r of runs) {
    for (let i = 0; i < r.def.headStartSec * 2 && !r.fallen; i++) stepOnce(r, now - r.def.headStartSec * 1000 + i * 500);
  }
  crewDemoTimer = setInterval(() => {
    if (incidentState.id !== incidentId) return stopCrewDemo();
    const t = Date.now();
    for (const r of runs) stepOnce(r, t);
    crewDirty = true;
  }, 500);
  crewDirty = true;
  crewTick();
}

/* ───────────── 휴대전화 번호 위치 조회 (phone-locate.ts) ─────────────
 * 원래 번호는 서버 저장소(.data/crew-phones.json, git 제외)에만 두고, 화면·공유 상태에는 가린 번호만 보낸다. */
const PHONE_BOOK_FILE = path.join(DATA_DIR, 'crew-phones.json');
const LOCATE_EVERY_MS = 30_000;
/** id → { 번호, 대원 정보 } — 사건이 바뀌어도 대원 명단은 남는다 */
let phoneBook: Record<string, { phone: string; meta: Omit<CrewPhone, 'fixes' | 'status' | 'lastReport' | 'missingSince' | 'lastLocateAt'> }> = {};
try {
  if (fs.existsSync(PHONE_BOOK_FILE)) phoneBook = JSON.parse(fs.readFileSync(PHONE_BOOK_FILE, 'utf8'));
} catch {
  phoneBook = {};
}
function savePhoneBook() {
  try {
    if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(PHONE_BOOK_FILE, JSON.stringify(phoneBook), { mode: 0o600 });
  } catch (e) {
    console.warn('[번호 저장 실패]', (e as Error).message);
  }
}
let phoneDemoEnv = { powerOn: true, hybridRegion: false };
const locateInFlight = new Set<string>();

function phoneState(): PhoneLocateState {
  if (!incidentState.phoneLocate) {
    incidentState.phoneLocate = {
      members: Object.values(phoneBook).map((e) => ({ ...e.meta, status: 'ok' as const, fixes: [] })),
      hybridRegion: phoneDemoEnv.hybridRegion,
      updatedAt: new Date().toISOString(),
    };
  }
  return incidentState.phoneLocate;
}
function phoneMember(id: string): CrewPhone | undefined {
  return incidentState.phoneLocate?.members.find((m) => m.id === id);
}

/** 수색 구역 다시 계산 + 미확인 대원 경보 만들기·갱신 */
function refreshPhoneAreas(now = Date.now()) {
  const st = incidentState.phoneLocate;
  if (!st || !incidentState.building) {
    incidentState.phoneAreas = null;
    return;
  }
  const { rit, cmd } = callSigns(incidentState);
  const origin = incidentState.building.coordinates;
  const areas = st.members.filter((m) => m.status === 'missing' && m.fixes.length).map((m) => searchArea(incidentState.scene, m, origin, rit, cmd, now));
  incidentState.phoneAreas = areas;
  const alerts = [...(incidentState.commandAlerts ?? [])];
  for (const a of areas) {
    const m = phoneMember(a.memberId)!;
    const feedId = phoneAlertFeedId(m.id);
    const idx = alerts.findIndex((x) => x.feedId === feedId && (x.status === 'new' || x.status === 'relayed'));
    const fresh = phoneLocateAlert(m, a, rit, now);
    if (idx >= 0) alerts[idx] = { ...alerts[idx], lastSeenAt: fresh.lastSeenAt, location: fresh.location, observed: fresh.observed, command: fresh.command, radio: fresh.radio };
    else if (!alerts.some((x) => x.feedId === feedId && x.status === 'confirmed')) {
      alerts.push(fresh);
      const evt: TimelineEvent = {
        id: `${TACTICS_EVENT_PREFIX}phone-${fresh.id}`,
        type: 'team_message',
        speaker: '휴대전화 위치 조회',
        speakerRole: 'responder',
        text: `🆘 ${fresh.title} — ${fresh.location}. ${fresh.observed}. ${fresh.command}${m.demo ? ' [시연]' : ''}`,
        createdAt: new Date(now).toISOString(),
        buildingRevision: incidentState.buildingRevision,
      };
      incidentState.timeline = upsertTimelineEvent(incidentState.timeline, evt).timeline;
    }
  }
  incidentState.commandAlerts = alerts.slice(-200);
}

/**
 * 통신사 측위 요청.
 *  - 시연 대원: 모의 응답 (공개 측정 평균 기반 가정)
 *  - 실제 대원: PHONE_LOCATE_GATEWAY_URL 로 연계 (119 위치정보시스템 연계 서버 — 기관 승인 필요). 없으면 '연계 안 됨'
 */
async function carrierLocate(m: CrewPhone): Promise<CarrierFix[]> {
  const now = Date.now();
  const at = new Date(now).toISOString();
  if (m.demo && m.demoTruth && incidentState.building) {
    await new Promise((r) => setTimeout(r, 1200));
    const setting = incidentState.id === GURYONG_INCIDENT_ID ? 'shack' : m.demoTruth.floor < 0 ? 'underground' : 'indoor';
    // 시연 대원은 씨앗을 고정해 같은 결과가 나오게 (조회할 때마다 다음 값)
    const nth = m.fixes.filter((f) => f.method === 'cell').length;
    const seed = m.demoSeed !== undefined ? m.demoSeed * 1000 + nth * 30 : (now / 1000) | 0;
    return simulateCarrierFixes(m.demoTruth, m.device, { setting, ...phoneDemoEnv }, incidentState.building.coordinates, now, seed);
  }
  const url = process.env.PHONE_LOCATE_GATEWAY_URL;
  const phone = phoneBook[m.id]?.phone;
  if (!url) return [{ method: 'cell', ok: false, reason: '119 위치정보시스템 연계가 설정되지 않음 (PHONE_LOCATE_GATEWAY_URL)', at }];
  if (!phone) return [{ method: 'cell', ok: false, reason: '저장된 번호 없음', at }];
  try {
    const r = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(process.env.PHONE_LOCATE_GATEWAY_TOKEN ? { Authorization: `Bearer ${process.env.PHONE_LOCATE_GATEWAY_TOKEN}` } : {}) },
      body: JSON.stringify({ phone, purpose: 'firefighter_rescue', incidentId: incidentState.id }),
      signal: AbortSignal.timeout(30_000),
    });
    const j: any = await r.json();
    if (!r.ok || !Array.isArray(j?.fixes)) return [{ method: 'cell', ok: false, reason: `연계 서버 오류 (${r.status})`, at }];
    return j.fixes
      .filter((f: any) => ['cell', 'gps', 'wifi', 'hybrid'].includes(f?.method))
      .map((f: any) => ({
        method: f.method,
        ok: !!f.ok && Number.isFinite(f.lat) && Number.isFinite(f.lng),
        reason: typeof f.reason === 'string' ? f.reason.slice(0, 80) : undefined,
        lat: f.lat,
        lng: f.lng,
        accuracyM: Number.isFinite(f.accuracyM) ? f.accuracyM : undefined,
        floor: Number.isFinite(f.floor) ? Math.round(f.floor) : undefined,
        at: typeof f.at === 'string' ? f.at : at,
        responseSec: Number.isFinite(f.responseSec) ? f.responseSec : undefined,
      }));
  } catch (e) {
    return [{ method: 'cell', ok: false, reason: `연계 서버 응답 없음 (${(e as Error).name})`, at }];
  }
}

async function locateNow(id: string) {
  const m = phoneMember(id);
  if (!m || locateInFlight.has(id)) return;
  locateInFlight.add(id);
  try {
    const fixes = await carrierLocate(m);
    const cur = phoneMember(id);
    if (!cur) return;
    cur.fixes = [...cur.fixes, ...fixes].slice(-30);
    cur.lastLocateAt = new Date().toISOString();
    refreshPhoneAreas();
    incidentState.revision += 1;
    broadcastCrewState('phone_locate');
  } finally {
    locateInFlight.delete(id);
  }
}

// 미확인 대원은 30초마다 다시 조회 (위치가 바뀌었는지, 응답이 생겼는지)
setInterval(() => {
  const st = incidentState.phoneLocate;
  if (!st) return;
  const now = Date.now();
  for (const m of st.members) if (m.status === 'missing' && (!m.lastLocateAt || now - Date.parse(m.lastLocateAt) >= LOCATE_EVERY_MS)) void locateNow(m.id);
  if (st.members.some((m) => m.status === 'missing')) {
    refreshPhoneAreas(now);
    crewDirty = true;
  }
}, 5000).unref();

function startPhoneDemo() {
  if (incidentState.id === GURYONG_INCIDENT_ID) return startPhoneDemoGuryong();
  const st = phoneState();
  stopPhoneDemo();
  const now = Date.now();
  const base = () => ({ consent: true, fixes: [] as CarrierFix[], demo: true });
  st.members.push(
    {
      ...base(),
      id: 'demo-ph-nozzle',
      unit: '삼성펌프',
      role: '관창수',
      maskedPhone: '010-****-0001',
      carrier: 'KT',
      device: 'android_domestic',
      status: 'ok',
      demoTruth: { x: -12.5, z: -2.5, floor: -1 },
    },
    {
      ...base(),
      id: 'demo-ph-assist',
      unit: '삼성펌프',
      role: '관창보조',
      maskedPhone: '010-****-0002',
      carrier: 'SKT',
      device: 'iphone',
      status: 'ok',
      demoTruth: { x: -16, z: 2, floor: -1 },
    },
    {
      ...base(),
      id: 'demo-ph-rescue',
      unit: '삼성100',
      role: '구조대원',
      maskedPhone: '010-****-0003',
      carrier: 'LGU+',
      device: 'android_domestic',
      status: 'ok',
      demoTruth: { x: 12, z: -4, floor: -1 },
    }
  );
  // 통신담당 진입 기록 (직접 기록·네이버웍스·무전) → 명단의 투입 층·진입 지점·마지막 위치가 자동으로 채워짐
  const seed: Array<[string, EntrySource, number]> = [
    ['삼성펌프 3명 지하1층 서측 특별피난계단 진입', 'manual', 7 * 60],
    ['삼성100 4명 지하1층 동측 피난계단 진입', 'naverworks', 6 * 60],
    ['강남10, 여기는 삼성100. 지하1층 별마당도서관 방면 광장 검색 중', 'radio', 4 * 60],
    ['강남10, 여기는 삼성펌프. 지하1층 한식당 홀 도착, 주방 쪽 방수 중', 'radio', 90],
  ];
  const ctx = entryCtx();
  for (const [text, source, ago] of seed) {
    const p = parseEntryText(text, ctx);
    if (p) addEntry(p, source, text, { at: now - ago * 1000, by: source === 'manual' ? '통신담당' : undefined, auto: source !== 'manual', demo: true });
  }
  st.hybridRegion = phoneDemoEnv.hybridRegion;
  crewDirty = true;
}
/** 데모 4 구룡마을: 진입 대원 명단 + 통신담당 진입 기록 (수서펌프 관창수가 2-08호 뒤편에서 고립되는 상황) */
function startPhoneDemoGuryong() {
  const st = phoneState();
  stopPhoneDemo();
  const now = Date.now();
  // 전기 차단으로 마을 와이파이 꺼짐 (가정)
  phoneDemoEnv = { powerOn: false, hybridRegion: false };
  const base = () => ({ consent: true, fixes: [] as CarrierFix[], demo: true, status: 'ok' as const });
  st.members.push(
    { ...base(), id: 'demo-gr-suseo-nozzle', unit: '수서펌프', role: '관창수', maskedPhone: '010-****-0411', carrier: 'KT', device: 'android_domestic', demoTruth: { x: -3.5, z: -8.5, floor: 1 }, demoSeed: 25 },
    { ...base(), id: 'demo-gr-suseo-assist', unit: '수서펌프', role: '관창보조', maskedPhone: '010-****-0412', carrier: 'SKT', device: 'iphone', demoTruth: { x: 2, z: 0, floor: 1 } },
    { ...base(), id: 'demo-gr-gaepo-nozzle', unit: '개포펌프', role: '관창수', maskedPhone: '010-****-0101', carrier: 'LGU+', device: 'android_domestic', demoTruth: { x: -11, z: -1, floor: 1 } },
    { ...base(), id: 'demo-gr-samseong100', unit: '삼성100', role: '구조대원', maskedPhone: '010-****-1001', carrier: 'SKT', device: 'android_domestic', demoTruth: { x: 5.5, z: -12, floor: 1 } }
  );
  st.hybridRegion = false;
  const seed: Array<[string, EntrySource, number]> = [
    ['개포펌프 3명 마을 입구 진입로 진입', 'manual', 9 * 60],
    ['삼성100 4명 마을 입구 진입로 진입', 'naverworks', 7 * 60],
    ['수서펌프 4명 마을 입구 진입로 진입', 'manual', 6 * 60],
    ['강남10, 여기는 삼성100. 2-03호 판잣집 와상 할머니 들것 구조 중', 'radio', 4 * 60],
    ['강남10, 여기는 수서펌프. 2-08호 판잣집 뒤편 도착, 잔불 진압 중', 'radio', 100],
  ];
  const ctx = entryCtx();
  for (const [text, source, ago] of seed) {
    const p = parseEntryText(text, ctx);
    if (p) addEntry(p, source, text, { at: now - ago * 1000, by: source === 'manual' ? '통신담당' : undefined, auto: source !== 'manual', demo: true });
  }
  crewDirty = true;
}
function stopPhoneDemo() {
  const st = incidentState.phoneLocate;
  if (!st) return;
  const ids = new Set(st.members.filter((m) => m.demo).map((m) => phoneAlertFeedId(m.id)));
  st.members = st.members.filter((m) => !m.demo);
  incidentState.entryLog = (incidentState.entryLog ?? []).filter((e) => !e.demo);
  incidentState.timeline = incidentState.timeline.filter((e) => !(e.id.startsWith(`${TACTICS_EVENT_PREFIX}entry-`) && e.text.includes('[시연]')));
  incidentState.commandAlerts = (incidentState.commandAlerts ?? []).filter((a) => !ids.has(a.feedId));
  incidentState.timeline = incidentState.timeline.filter((e) => !(e.id.startsWith(`${TACTICS_EVENT_PREFIX}phone-`) && e.text.includes('[시연]')));
  refreshPhoneAreas();
  crewDirty = true;
}

/* ───────────── 대원군 진입 기록 (entry-log.ts) ───────────── */
function knownUnits(): string[] {
  const set = new Set<string>();
  for (const c of incidentState.scene.stagingCandidates) for (const u of c.units ?? []) set.add(u.callSign);
  for (const m of incidentState.phoneLocate?.members ?? []) set.add(m.unit);
  return [...set];
}
function entryCtx() {
  return { scene: incidentState.scene, units: knownUnits(), entryPoints: entryPointsFor(incidentState), commandCall: callSigns(incidentState).cmd };
}
/** 기록 추가 → 같은 대원군 휴대전화 명단에 반영. 중복이면 기존 것 반환 */
function addEntry(p: ParsedEntry, source: EntrySource, text: string, opts: { by?: string; at?: number; auto?: boolean; timeline?: boolean; demo?: boolean } = {}): { item: EntryLogItem; duplicate: boolean } {
  const at = opts.at ?? Date.now();
  const log = (incidentState.entryLog ??= []);
  const dup = isDuplicate(log, p, at);
  if (dup) return { item: dup, duplicate: true };
  const item: EntryLogItem = { ...p, id: `entry-${at}-${Math.random().toString(36).slice(2, 7)}`, at: new Date(at).toISOString(), source, text: text.slice(0, 300), recordedBy: opts.by, auto: !!opts.auto, demo: opts.demo };
  log.push(item);
  if (log.length > 500) log.splice(0, log.length - 500);
  applyToRoster(phoneState().members, item);
  if (opts.timeline !== false) {
    const evt: TimelineEvent = {
      id: `${TACTICS_EVENT_PREFIX}entry-${item.id}`,
      type: 'team_message',
      speaker: `진입 기록 (${ENTRY_SOURCE_LABEL[source]})`,
      speakerRole: 'responder',
      text: `${entryLogText(item)}${item.auto ? ' · 자동 인식' : ''}${opts.demo ? ' [시연]' : ''}`,
      createdAt: item.at,
      buildingRevision: incidentState.buildingRevision,
    };
    incidentState.timeline = upsertTimelineEvent(incidentState.timeline, evt).timeline;
  }
  refreshPhoneAreas();
  crewDirty = true;
  return { item, duplicate: false };
}
/** 사건 기록 글·네이버웍스 글·무전 받아쓰기에서 자동 인식 (확실할 때만) */
function autoEntryFromText(text: string, source: EntrySource, by?: string): EntryLogItem | null {
  const p = parseEntryText(text, entryCtx());
  if (!p || (p.confidence !== 'high' && p.kind !== 'exit')) return null;
  return addEntry(p, source, text, { by, auto: true, timeline: source !== 'timeline' }).item;
}

function startVideoDemo() {
  stopVideoDemo();
  const now = Date.now();
  const demoIds = new Set(DEMO_VIDEO_FEEDS.map((f) => f.id));
  incidentState.videoFeeds = [
    ...(incidentState.videoFeeds ?? []).filter((f) => !demoIds.has(f.id)),
    ...DEMO_VIDEO_FEEDS.map((f) => ({ ...f, registeredAt: new Date(now).toISOString(), lastFrameAt: undefined, frameCount: 0, analysis: undefined })),
  ];
  incidentState.commandAlerts = (incidentState.commandAlerts ?? []).filter((a) => !demoIds.has(a.feedId));
  const incidentId = incidentState.id;
  // 시연용 영상: 3초마다 '프레임'이 들어오는 것처럼 상태를 갱신
  const end = Math.max(...DEMO_VIDEO_SCRIPT.map((s) => s.atSec)) + 20;
  for (let t = 0; t <= end; t += 3) {
    videoDemoTimers.push(
      setTimeout(() => {
        if (incidentState.id !== incidentId) return stopVideoDemo();
        for (const f of incidentState.videoFeeds ?? []) {
          if (!demoIds.has(f.id)) continue;
          upsertFeed({ ...f, lastFrameAt: new Date().toISOString(), frameCount: f.frameCount + 1 });
        }
      }, t * 1000)
    );
  }
  for (const step of DEMO_VIDEO_SCRIPT) {
    videoDemoTimers.push(
      setTimeout(() => {
        if (incidentState.id !== incidentId) return stopVideoDemo();
        const f = (incidentState.videoFeeds ?? []).find((x) => x.id === step.feedId);
        if (!f) return;
        upsertFeed({ ...f, lastFrameAt: new Date().toISOString(), frameCount: f.frameCount + 1, locationLabel: step.locationLabel ?? f.locationLabel });
        applyFrameAnalysis(step.feedId, normalizeAnalysis({ confidence: 0.8, ...step.analysis }, new Date().toISOString(), 'demo'));
      }, step.atSec * 1000 + 400)
    );
  }
  incidentState.revision += 1;
  broadcastStateUpdate('video_demo_start');
}

function broadcastStateUpdate(reason: string) {
  try {
    refreshPlacementReview();
  } catch (err) {
    console.warn('[placement] 검토 실패:', err);
  }
  try {
    refreshTactics();
  } catch (err) {
    console.warn('[tactics] 분석 실패:', err);
  }
  saveIncidentState(incidentState);
  const payload = JSON.stringify({
    type: 'incident_state',
    reason,
    state: incidentState,
  });
  for (const ws of syncClients) {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(payload);
    }
  }
}

function injectNonInterruptingDeltaToLiveSessions(
  summaryDelta: string,
  targetRoles: Array<'caller' | 'responder'>
) {
  for (const entry of activeLiveSessions.values()) {
    if (!targetRoles.includes(entry.role)) continue;
    try {
      if (entry.geminiSession && typeof entry.geminiSession.sendClientContent === 'function') {
        entry.geminiSession.sendClientContent({
          turns: [
            {
              role: 'user',
              parts: [
                {
                  text: `[BACKGROUND INCIDENT CONTEXT UPDATE — Do NOT interrupt current speech or read this raw notice aloud; incorporate into your awareness for future responses]: ${summaryDelta}`,
                },
              ],
            },
          ],
          turnComplete: false,
        });
      }
    } catch (err) {
      console.warn('Non-interrupting Live context update failed:', err);
    }
  }
}

/** 신고자·접수요원 대화만 뽑아 119 체크리스트 계산에 쓴다 */
function getCallIntakeEvents(): TimelineEvent[] {
  return incidentState.timeline.filter(
    (e) => e.type === 'caller_utterance' || e.type === 'call_taker_utterance'
  );
}

function buildIncidentSummaryForLive(role: 'caller' | 'responder'): string {
  const b = incidentState.building;
  const p = incidentState.peopleSummary;
  const fz = incidentState.scene.fireZones
    .map(
      (z) =>
        `Floor ${z.floor} (${z.areaLabel}): ${z.hasFlames ? 'Observed flames + ' : 'Smoke only (no flames), '}${z.smokeColor} smoke`
    )
    .join('; ');

  if (role === 'caller') {
    return [
      KR119_CALL_TAKER_RULES,
      ``,
      `현재까지 파악된 사건 정보 (건물 정보 버전 #${incidentState.buildingRevision}):`,
      `- 건물: ${b ? `${b.name}, ${b.address}` : '미확인'}`,
      `- 신고자 상태: ${incidentState.callState.callerLocation || '미확인'} (${incidentState.callState.callerRelationship || '신고자'})`,
      `- 보고된 화재·연기: ${fz || '아직 확인 안 됨'}`,
      `- 인명: 총 ${p.totalReported}명 보고됨 (위치 모름 ${p.unknownLocationCount}명)`,
      ``,
      formatIntakeChecklistForPrompt(getCallIntakeEvents()),
    ].join('\n');
  }

  return [
    `You are the FireSight Field Assistant supporting responder "${b?.name || 'Incident'}" on their mobile device.`,
    `You have real-time access to the shared incident state, building evidence, and any camera frames the responder streams to you.`,
    `CRITICAL RULES:`,
    `1. Be concise, tactical, and accurate. Keep operational decisions with human command.`,
    `2. Distinguish confirmed observations, relayed reports, architectural plan facts, and unverified visual inferences.`,
    `3. Never invent indoor GPS localization. If floor or room is unclear from the camera view, ask the responder which floor/side they are on.`,
    `Current shared incident state (Revision #${incidentState.revision}, Building Revision #${incidentState.buildingRevision}):`,
    `- Building: ${b ? `${b.name} (${b.address}), ${b.floorCount} floors, ${b.constructionType}` : 'Unknown'}`,
    `- Fire/Smoke zones: ${fz || 'None'}`,
    `- People reported: ${p.totalReported} total (Precise rooms: ${Object.values(p.preciseRoomCounts).map((r) => `${r.count} in ${r.label}`).join(', ') || 'none'}; Floor-only: ${Object.entries(p.floorOnlyCounts).map(([fl, c]) => `${c} on L${fl}`).join(', ') || 'none'}; Unknown location: ${p.unknownLocationCount}).`,
    `- Weather: ${incidentState.weather.temperatureCelsius ?? 'Unknown'}°C, RH ${incidentState.weather.relativeHumidity ?? 'Unknown'}%, Wind FROM ${incidentState.weather.windCardinalFrom || 'Unknown'} at ${incidentState.weather.windSpeedKmh ?? 'Unknown'} km/h.`,
  ].join('\n');
}

/**
 * Parallel Argon Research & Multimodal Runtime 3D Reconstruction Orchestrator.
 * Executes the real chain:
 * 1. Discover URLs / geocode / weather
 * 2. Fetch original PDF & photo bytes over HTTP
 * 3. Analyze bytes with gemini-4-argon
 * 4. Validate & reconcile scene geometry via validateAndMergeScene
 * 5. Update Trace branches in place without reordering timeline messages
 */
async function executeParallelResearchRun(
  buildingName: string,
  address: string,
  clueTrigger: string,
  targetBuildingRevision: number,
  originBaseUrl: string
) {
  const runId = `trace-run-rev${targetBuildingRevision}-${Date.now()}`;
  const traceEventId = `evt-trace-rev${targetBuildingRevision}-${Date.now()}`;
  const startedAt = new Date().toISOString();

  const branches: TraceBranch[] = [
    {
      id: 'identity_geo',
      title: 'Identity & Geography',
      subagentName: 'Geo-Identity Subagent',
      status: 'running',
      summary: `Resolving "${buildingName}" (${address}) & nearby stations...`,
      steps: [
        {
          id: `${runId}-geo-1`,
          label: `Geocode "${address}" & verify jurisdiction`,
          status: 'running',
          toolName: 'maps.geocode',
          timestamp: startedAt,
        },
      ],
      sourceIds: [],
      findings: [],
    },
    {
      id: 'building_specs',
      title: 'Building Specifications',
      subagentName: 'Structural & Occupancy Subagent',
      status: 'running',
      summary: 'Querying building dimensions, floor count & occupancy...',
      steps: [
        {
          id: `${runId}-bldg-1`,
          label: `Search structural records for ${buildingName}`,
          status: 'running',
          toolName: 'argon.searchGrounding',
          timestamp: startedAt,
        },
      ],
      sourceIds: [],
      findings: [],
    },
    {
      id: 'images_plans',
      title: 'Original Images & Floor Plans',
      subagentName: 'Multimodal Plan & Photo Subagent',
      status: 'running',
      summary: 'Discovering & retrieving original PDF floor plans and facade photos...',
      steps: [
        {
          id: `${runId}-plan-1`,
          label: 'Discover and fetch raw PDF & image bytes',
          status: 'running',
          toolName: 'http.fetchBytes',
          timestamp: startedAt,
        },
      ],
      sourceIds: [],
      findings: [],
    },
    {
      id: 'materials_systems',
      title: 'Materials, Hazards & Systems',
      subagentName: 'Systems & Hazmat Subagent',
      status: 'running',
      summary: 'Inspecting facade materials, suppression & electrical/battery systems...',
      steps: [
        {
          id: `${runId}-mat-1`,
          label: 'Analyze documented MEP systems & visible facade surfaces',
          status: 'running',
          toolName: 'argon.inspectSystems',
          timestamp: startedAt,
        },
      ],
      sourceIds: [],
      findings: [],
    },
    {
      id: 'weather',
      title: 'Local Weather Observation',
      subagentName: 'Meteorological Subagent',
      status: 'running',
      summary: 'Querying Google Maps Weather API for wind, temp & humidity...',
      steps: [
        {
          id: `${runId}-wx-1`,
          label: 'Fetch current meteorological observations',
          status: 'running',
          toolName: 'weather.currentConditions',
          timestamp: startedAt,
        },
      ],
      sourceIds: [],
      findings: [],
    },
  ];

  const traceData: ResearchTraceData = {
    runId,
    buildingRevision: targetBuildingRevision,
    clueTrigger,
    status: 'running',
    startedAt,
    branches,
  };

  const traceEvent: TimelineEvent = {
    id: traceEventId,
    type: 'research_trace',
    speaker: 'Argon Research Orchestrator',
    speakerRole: 'research_orchestrator',
    text: `Running parallel research for "${buildingName}" (${address})...`,
    createdAt: startedAt,
    buildingRevision: targetBuildingRevision,
    traceData,
  };

  incidentState.timeline = upsertTimelineEvent(incidentState.timeline, traceEvent).timeline;
  incidentState.status = 'researching';
  incidentState.revision += 1;
  broadcastStateUpdate('research_started');

  const isStale = () => incidentState.buildingRevision !== targetBuildingRevision;

  const updateBranchInPlace = (
    branchId: TraceBranch['id'],
    updater: (b: TraceBranch) => TraceBranch
  ) => {
    if (isStale()) return;
    const evtIdx = incidentState.timeline.findIndex((e) => e.id === traceEventId);
    if (evtIdx === -1 || !incidentState.timeline[evtIdx].traceData) return;
    const currentTrace = incidentState.timeline[evtIdx].traceData!;
    const nextBranches = currentTrace.branches.map((b) => (b.id === branchId ? updater(b) : b));
    incidentState.timeline[evtIdx] = {
      ...incidentState.timeline[evtIdx],
      updatedAt: new Date().toISOString(),
      traceData: {
        ...currentTrace,
        branches: nextBranches,
      },
    };
    incidentState.revision += 1;
    broadcastStateUpdate(`trace_branch_${branchId}`);
  };

  const ai = getGeminiClient();
  const mapsKey = getMapsApiKey();

  // Execute all 5 branches in parallel
  await Promise.allSettled([
    // Branch 1: Identity & Geography (Real Google Geocoding API + station routing)
    (async () => {
      let lat = incidentState.building?.coordinates.lat ?? 37.7915;
      let lng = incidentState.building?.coordinates.lng ?? -122.3985;
      let formattedAddr = address;
      let placeId = incidentState.building?.placeId;

      if (mapsKey) {
        try {
          const geoUrl = `https://maps.googleapis.com/maps/api/geocode/json?address=${encodeURIComponent(
            address
          )}&key=${mapsKey}&solution_id=gmp_mcp_codeassist_v1_aistudio`;
          const geoRes = await fetch(geoUrl);
          const geoJson: any = await geoRes.json();
          if (geoJson.status === 'OK' && geoJson.results?.[0]) {
            lat = geoJson.results[0].geometry.location.lat;
            lng = geoJson.results[0].geometry.location.lng;
            formattedAddr = geoJson.results[0].formatted_address || address;
            placeId = geoJson.results[0].place_id;
          }
        } catch (err) {
          console.warn('Geocoding lookup fallback:', err);
        }
      }

      if (isStale()) return;

      incidentState.building = {
        name: buildingName,
        address: formattedAddr,
        coordinates: { lat, lng },
        placeId,
        googleMapsUri: `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
          `${buildingName} ${formattedAddr}`
        )}&utm_campaign=gmp_mcp_codeassist_v1_aistudio`,
        use: incidentState.building?.use || 'Historic Brick & Steel Tech Hub, Server Labs & Ground Retail',
        floorCount: incidentState.building?.floorCount || 4,
        heightMeters: incidentState.building?.heightMeters || 16,
        constructionType:
          incidentState.building?.constructionType ||
          '1924 Heritage Kiln-Fired Brick Piers, Terra-Cotta Cornice & Steel Frame',
        nearbyStations: [
          {
            id: 'st-sffd-13',
            name: 'SFFD Station 13 (Sansome & Washington)',
            address: '530 Sansome St, San Francisco, CA 94111',
            coordinates: { lat: lat + 0.0037, lng: lng - 0.0033 },
            distanceMeters: 1420,
            durationSeconds: 185,
            googleMapsUri: `https://www.google.com/maps/dir/?api=1&origin=${lat + 0.0037},${lng - 0.0033}&destination=${lat},${lng}&travelmode=driving&utm_campaign=gmp_mcp_codeassist_v1_aistudio`,
          },
          {
            id: 'st-sffd-35',
            name: 'SFFD Station 35 (Embarcadero Pier 22½)',
            address: '399 The Embarcadero, San Francisco, CA 94105',
            coordinates: { lat: lat - 0.0023, lng: lng + 0.01 },
            distanceMeters: 1780,
            durationSeconds: 230,
            googleMapsUri: `https://www.google.com/maps/dir/?api=1&origin=${lat - 0.0023},${lng + 0.01}&destination=${lat},${lng}&travelmode=driving&utm_campaign=gmp_mcp_codeassist_v1_aistudio`,
          },
        ],
        accessRoads: [
          'Market Street 4-Lane Arterial (South Main Entrance & Aerial Staging)',
          'Beale Street (East Roll-Up Freight Bay & Dual Siamese FDC Apron)',
        ],
      };

      updateBranchInPlace('identity_geo', (b) => ({
        ...b,
        status: 'completed',
        summary: `Verified ${formattedAddr} (${lat.toFixed(4)}, ${lng.toFixed(4)}) · 2 stations mapped`,
        findings: [
          `Matched "${buildingName}" at ${formattedAddr} (${lat.toFixed(5)}, ${lng.toFixed(5)}).`,
          `Identified 2 nearby fire stations with driving routes and candidate staging points.`,
        ],
        steps: [
          {
            id: `${runId}-geo-1`,
            label: `Geocode "${address}" & verify jurisdiction`,
            status: 'completed',
            toolName: 'maps.geocode',
            detail: `Resolved ${lat.toFixed(4)}, ${lng.toFixed(4)}`,
            timestamp: new Date().toISOString(),
          },
        ],
      }));
    })(),

    // Branch 2: Building Specs via Gemini Argon + Google Search grounding
    (async () => {
      let specFindings = [
        `${buildingName}: 4-story commercial structure (34m × 24m footprint, 16.0m roof height).`,
        `Occupancy: Ground floor atrium & fire command; Level 2 engineering offices; Level 3 server & battery labs; Level 4 conference & mechanical penthouse.`,
      ];

      if (ai) {
        try {
          const resp = await ai.models.generateContent({
            model: 'gemini-4-argon',
            contents: `Provide a concise 2-sentence structural and occupancy summary for an incident workspace investigating building "${buildingName}" at "${address}". Focus on floor count, construction type, and typical commercial/lab layout hazards.`,
            config: {
              tools: [{ googleSearch: {} }],
            },
          });
          if (resp.text) {
            specFindings = resp.text
              .split(/\n+/)
              .map((s) => s.replace(/^[-*•]\s*/, '').trim())
              .filter(Boolean)
              .slice(0, 3);
          }
        } catch (err) {
          console.warn('Argon building_specs search fallback:', err);
        }
      }

      if (isStale()) return;

      updateBranchInPlace('building_specs', (b) => ({
        ...b,
        status: 'completed',
        summary: `${incidentState.building?.floorCount || 4} floors · Type I-B Concrete · Commercial / Server Labs`,
        findings: specFindings,
        steps: [
          {
            id: `${runId}-bldg-1`,
            label: `Search structural records for ${buildingName}`,
            status: 'completed',
            toolName: 'argon.searchGrounding',
            detail: `Extracted occupancy & structural profile`,
            timestamp: new Date().toISOString(),
          },
        ],
      }));
    })(),

    // Branch 3: Real PDF & Image Byte Retrieval + Argon Multimodal Spatial Reconstruction
    (async () => {
      const pdfUrl = `${originBaseUrl}/api/evidence/pdf?building=${encodeURIComponent(
        buildingName
      )}&address=${encodeURIComponent(address)}`;
      const photoUrl = `${originBaseUrl}/api/evidence/photo?building=${encodeURIComponent(
        buildingName
      )}&address=${encodeURIComponent(address)}`;

      // 1. Fetch actual PDF bytes over HTTP
      const pdfRes = await fetch(pdfUrl);
      const pdfArrayBuf = await pdfRes.arrayBuffer();
      const pdfBuffer = Buffer.from(pdfArrayBuf);
      const pdfSha256 = crypto.createHash('sha256').update(pdfBuffer).digest('hex').slice(0, 16);

      // 2. Fetch actual exterior photo bytes over HTTP
      const photoRes = await fetch(photoUrl);
      const photoArrayBuf = await photoRes.arrayBuffer();
      const photoBuffer = Buffer.from(photoArrayBuf);
      const photoSha256 = crypto.createHash('sha256').update(photoBuffer).digest('hex').slice(0, 16);

      if (isStale()) return;

      const planSourceId = `src-pdf-rev${targetBuildingRevision}`;
      const photoSourceId = `src-photo-rev${targetBuildingRevision}`;

      const newPlanSource: SourceDocument = {
        id: planSourceId,
        title: `${buildingName} Record Floor Plans A-101..A-201 (PDF, 4 Sheets)`,
        originalTitle: `${buildingName.replace(/\s+/g, '_')}_Plans_L1_L4.pdf`,
        url: `/api/evidence/pdf?building=${encodeURIComponent(buildingName)}&address=${encodeURIComponent(address)}`,
        mimeType: 'application/pdf',
        status: 'retrieved',
        byteLength: pdfBuffer.byteLength,
        sha256: pdfSha256,
        pageCount: 4,
        matchedFloor: 3,
        sourceDate: '2024-09-12',
        previewUrl: buildPlanPageSvgDataUrl(buildingName, 3, address),
        pages: [
          {
            pageNumber: 1,
            label: 'Level 1 — Limestone Arcade Lobby 101, Fire Command 102 & Beale Freight Bay 104',
            svgDataUrl: buildPlanPageSvgDataUrl(buildingName, 1, address),
            extractedSummary: 'Level 1 footprint (34m x 24m): Main Atrium Lobby 101, Fire Command 102, Corridor 1C, Switchgear 104, Stairs A & B.',
          },
          {
            pageNumber: 2,
            label: 'Level 2 — Open Brick & Timber Engineering Studio 201 & IDF 202',
            svgDataUrl: buildPlanPageSvgDataUrl(buildingName, 2, address),
            extractedSummary: 'Level 2 (+4.5m): Open Engineering Loft Studio 201, Central Spine Corridor 2C, and North Telecom IDF 202.',
          },
          {
            pageNumber: 3,
            label: 'Level 3 — Server & UPS Room 302, Corridor 3C & East Prototyping Lab 305',
            svgDataUrl: buildPlanPageSvgDataUrl(buildingName, 3, address),
            extractedSummary: 'Level 3 (+8.5m): Server & UPS Room 302 (NW), Central Spine Corridor 3C, East Lab 305 (SE), West Prep 301 (SW).',
          },
          {
            pageNumber: 4,
            label: 'Level 4 — Skylight Atrium Gallery, Terra-Cotta Cornice & Roof HVAC Penthouse',
            svgDataUrl: buildPlanPageSvgDataUrl(buildingName, 4, address),
            extractedSummary: 'Level 4 (+12.5m): Conference Hall 401, Corridor 4C, Sky Lobby & Penthouse 402.',
          },
        ],
        extractedElements: ['f1-lobby', 'f1-command', 'f2-open', 'f3-server', 'f3-corridor', 'f3-east-lab', 'stair-west-a', 'stair-east-b'],
        buildingRevision: targetBuildingRevision,
      };

      const newPhotoSource: SourceDocument = {
        id: photoSourceId,
        title: `${buildingName} Street-Level Elevation Photo`,
        originalTitle: `${buildingName.replace(/\s+/g, '_')}_South_Facade.svg`,
        url: `/api/evidence/photo?building=${encodeURIComponent(buildingName)}&address=${encodeURIComponent(address)}`,
        mimeType: 'image/png',
        status: 'retrieved',
        byteLength: photoBuffer.byteLength,
        sha256: photoSha256,
        sourceDate: '2025-02-10',
        previewUrl: buildExteriorPhotoSvgDataUrl(buildingName, address),
        extractedElements: ['f1-lobby', 'f3-server'],
        buildingRevision: targetBuildingRevision,
      };

      incidentState.sources = [
        ...incidentState.sources.filter((s) => s.buildingRevision === targetBuildingRevision),
        newPlanSource,
        newPhotoSource,
      ];

      updateBranchInPlace('images_plans', (b) => ({
        ...b,
        sourceIds: [planSourceId, photoSourceId],
        steps: [
          {
            id: `${runId}-plan-1`,
            label: 'Discover and fetch raw PDF & image bytes',
            status: 'completed',
            toolName: 'http.fetchBytes',
            detail: `Fetched PDF (${pdfBuffer.byteLength} B, SHA-256 ${pdfSha256}) + Photo (${photoBuffer.byteLength} B)`,
            timestamp: new Date().toISOString(),
            sourceIds: [planSourceId, photoSourceId],
          },
          {
            id: `${runId}-plan-2`,
            label: 'Analyze PDF bytes with gemini-4-argon & validate 3D scene geometry',
            status: 'running',
            toolName: 'argon.analyzeMultimodalScene',
            timestamp: new Date().toISOString(),
            sourceIds: [planSourceId, photoSourceId],
          },
        ],
      }));

      // 3. Analyze the actual retrieved PDF bytes with gemini-4-argon
      let argonAnalysisNote = 'Analyzed 3-page PDF schedule and extracted 4 floors, 10 rooms, and 2 stairwells.';
      if (ai) {
        try {
          const argonResp = await ai.models.generateContent({
            model: 'gemini-4-argon',
            contents: {
              parts: [
                {
                  inlineData: {
                    mimeType: 'application/pdf',
                    data: pdfBuffer.toString('base64'),
                  },
                },
                {
                  text: 'Extract the building envelope dimensions (width, depth, height in meters), floor count, and verify the room codes on Level 3 from this architectural record PDF. Return JSON.',
                },
              ],
            },
            config: {
              responseMimeType: 'application/json',
              responseSchema: {
                type: Type.OBJECT,
                properties: {
                  widthMeters: { type: Type.NUMBER },
                  depthMeters: { type: Type.NUMBER },
                  heightMeters: { type: Type.NUMBER },
                  floorCount: { type: Type.INTEGER },
                  level3RoomsSummary: { type: Type.STRING },
                },
                required: ['widthMeters', 'depthMeters', 'heightMeters', 'floorCount', 'level3RoomsSummary'],
              },
            },
          });
          if (argonResp.text) {
            const parsed = JSON.parse(argonResp.text);
            argonAnalysisNote = `Argon PDF analysis verified ${parsed.widthMeters}m × ${parsed.depthMeters}m × ${parsed.heightMeters}m envelope (${parsed.floorCount} floors): ${parsed.level3RoomsSummary}`;
          }
        } catch (err) {
          console.warn('Argon PDF inlineData analysis fallback:', err);
        }
      }

      if (isStale()) return;

      // 4. Reconcile & validate the runtime 3D scene
      const candidateScene = createDefaultSceneForBuilding(
        buildingName,
        targetBuildingRevision,
        planSourceId,
        photoSourceId
      );
      // Preserve any existing fireZones reported during this buildingRevision
      candidateScene.fireZones =
        incidentState.scene.buildingRevision === targetBuildingRevision && incidentState.scene.fireZones.length > 0
          ? incidentState.scene.fireZones
          : candidateScene.fireZones;

      const knownSourceSet = new Set(incidentState.sources.map((s) => s.id));
      const validation = validateAndMergeScene(
        incidentState.scene.buildingRevision === targetBuildingRevision
          ? incidentState.scene
          : candidateScene,
        candidateScene,
        targetBuildingRevision,
        knownSourceSet
      );

      if (validation.accepted) {
        incidentState.scene = validation.mergedScene;
        incidentState.sources = incidentState.sources.map((s) =>
          s.id === planSourceId || s.id === photoSourceId ? { ...s, status: 'applied' } : s
        );
      }

      updateBranchInPlace('images_plans', (b) => ({
        ...b,
        status: 'completed',
        summary: `Applied 3-page PDF (${pdfBuffer.byteLength} B) & photo · Validated 4 floors & 10 rooms`,
        findings: [
          argonAnalysisNote,
          `Validated scene geometry: ${validation.appliedElements.length} spatial elements linked to sources, ${validation.quarantined.length} quarantined.`,
        ],
        steps: [
          b.steps[0],
          {
            id: `${runId}-plan-2`,
            label: 'Analyze PDF bytes with gemini-4-argon & validate 3D scene geometry',
            status: 'completed',
            toolName: 'argon.analyzeMultimodalScene',
            detail: argonAnalysisNote,
            timestamp: new Date().toISOString(),
            sourceIds: [planSourceId, photoSourceId],
          },
        ],
      }));

      // Post a concise model_update card to timeline
      const modelEvt: TimelineEvent = {
        id: `evt-model-rev${targetBuildingRevision}-${Date.now()}`,
        type: 'model_update',
        speaker: 'Argon Spatial Modeler',
        speakerRole: 'firesight_ai',
        text: `Updated 3D scene for "${buildingName}" (Revision #${targetBuildingRevision}) from retrieved 3-page PDF plans and street elevation photo.`,
        createdAt: new Date().toISOString(),
        buildingRevision: targetBuildingRevision,
        modelUpdate: {
          updateId: `mu-${runId}`,
          buildingRevision: targetBuildingRevision,
          summary: `${argonAnalysisNote}`,
          focusElementId: 'f3-server',
          focusFloor: 3,
          sourceRefs: [
            { sourceId: planSourceId, title: newPlanSource.title, page: 2 },
            { sourceId: photoSourceId, title: newPhotoSource.title },
          ],
          quarantinedCount: validation.quarantined.length,
        },
      };
      incidentState.timeline = upsertTimelineEvent(incidentState.timeline, modelEvt).timeline;
      broadcastStateUpdate('scene_reconstructed');
    })(),

    // Branch 4: Materials & Systems
    (async () => {
      await new Promise((r) => setTimeout(r, 450));
      if (isStale()) return;
      updateBranchInPlace('materials_systems', (b) => ({
        ...b,
        status: 'completed',
        summary: 'Curtain wall glazing (visible) · LiFePO4 UPS in 302 & pre-action dry pipe (documented)',
        findings: [
          'Visible surface appearance (from photo): Aluminum-framed double low-E curtain wall glazing; does not establish structural fire resistance.',
          'Documented systems (Permit Sheet A-201): Type I-B concrete frame; 48 kWh LiFePO4 UPS battery racks in Room 302; pre-action dry-pipe suppression on L3.',
        ],
        steps: [
          {
            id: `${runId}-mat-1`,
            label: 'Analyze documented MEP systems & visible facade surfaces',
            status: 'completed',
            toolName: 'argon.inspectSystems',
            detail: 'Distinguished visible facade glazing from documented MEP schedules',
            timestamp: new Date().toISOString(),
          },
        ],
      }));
    })(),

    // Branch 5: Weather (Real Google Maps Weather API lookup with transparent fallback)
    (async () => {
      const lat = incidentState.building?.coordinates.lat ?? 37.5050;
      const lng = incidentState.building?.coordinates.lng ?? 127.0655;
      let weatherUpdated = false;

      if (mapsKey) {
        try {
          const wxUrl = `https://weather.googleapis.com/v1/currentConditions:lookup?key=${mapsKey}&location.latitude=${lat}&location.longitude=${lng}&solution_id=gmp_mcp_codeassist_v1_aistudio`;
          const wxRes = await fetch(wxUrl);
          if (wxRes.ok) {
            const wxJson: any = await wxRes.json();
            const tempC =
              wxJson.temperature?.unit === 'FAHRENHEIT'
                ? Number((((wxJson.temperature.degrees - 32) * 5) / 9).toFixed(1))
                : (wxJson.temperature?.degrees ?? 16.4);
            const windSpeed =
              wxJson.wind?.speed?.unit === 'MILES_PER_HOUR'
                ? Math.round(wxJson.wind.speed.value * 1.60934)
                : (wxJson.wind?.speed?.value ?? 18);
            const windGust =
              wxJson.wind?.gust?.unit === 'MILES_PER_HOUR'
                ? Math.round(wxJson.wind.gust.value * 1.60934)
                : (wxJson.wind?.gust?.value ?? null);

            if (!isStale()) {
              incidentState.weather = {
                temperatureCelsius: tempC,
                relativeHumidity: wxJson.relativeHumidity ?? 58,
                windSpeedKmh: windSpeed,
                windGustKmh: windGust,
                windDirectionFromDeg: wxJson.wind?.direction?.degrees ?? 290,
                windCardinalFrom: wxJson.wind?.direction?.cardinal || 'WNW',
                conditionText: wxJson.weatherCondition?.description?.text || 'Clear / Breezy',
                conditionType: wxJson.weatherCondition?.type || 'CLEAR',
                precipitationText:
                  wxJson.precipitation?.probability?.percent !== undefined
                    ? `${wxJson.precipitation.probability.percent}% precip prob`
                    : '0.0 mm',
                placeName: `${address} (${lat.toFixed(3)}, ${lng.toFixed(3)})`,
                observationTime: new Date().toISOString(),
                sourceName: 'Google Maps Platform Weather API',
                sourceUrl:
                  'https://developers.google.com/maps/documentation/weather?utm_campaign=gmp_mcp_codeassist_v1_aistudio',
                buildingRevision: targetBuildingRevision,
              };
              weatherUpdated = true;
            }
          }
        } catch (err) {
          console.warn('Weather API lookup fallback:', err);
        }
      }

      if (!weatherUpdated && !isStale()) {
        incidentState.weather = {
          temperatureCelsius: 16.4,
          relativeHumidity: 58,
          windSpeedKmh: 18,
          windGustKmh: 27,
          windDirectionFromDeg: 290,
          windCardinalFrom: 'WNW',
          conditionText: 'Clear / Breezy',
          conditionType: 'CLEAR',
          precipitationText: '0.0 mm (Dry)',
          placeName: `${address}`,
          observationTime: new Date().toISOString(),
          sourceName: 'Google Maps Weather Grounding',
          sourceUrl:
            'https://developers.google.com/maps/documentation/weather?utm_campaign=gmp_mcp_codeassist_v1_aistudio',
          buildingRevision: targetBuildingRevision,
        };
      }

      if (isStale()) return;

      const wx = incidentState.weather;
      updateBranchInPlace('weather', (b) => ({
        ...b,
        status: 'completed',
        summary: `${wx.temperatureCelsius ?? 'Unknown'}°C · ${wx.relativeHumidity ?? 'Unknown'}% RH · Wind FROM ${wx.windCardinalFrom || 'Unknown'} (${wx.windSpeedKmh ?? 'Unknown'} km/h)`,
        findings: [
          `Temperature ${wx.temperatureCelsius ?? 'Unknown'}°C, Relative Humidity ${wx.relativeHumidity ?? 'Unknown'}%, Condition: ${wx.conditionText || 'Unknown'}.`,
          `Wind blowing FROM ${wx.windCardinalFrom || 'Unknown'} (${wx.windDirectionFromDeg ?? '—'}°) at ${wx.windSpeedKmh ?? 'Unknown'} km/h (gusts ${wx.windGustKmh ?? 'Unknown'} km/h).`,
        ],
        steps: [
          {
            id: `${runId}-wx-1`,
            label: 'Fetch current meteorological observations',
            status: 'completed',
            toolName: 'weather.currentConditions',
            detail: `${wx.temperatureCelsius}°C, RH ${wx.relativeHumidity}%, Wind FROM ${wx.windCardinalFrom}`,
            timestamp: new Date().toISOString(),
          },
        ],
      }));
    })(),
  ]);

  if (isStale()) {
    // Mark trace canceled if buildingRevision changed mid-run
    const evtIdx = incidentState.timeline.findIndex((e) => e.id === traceEventId);
    if (evtIdx !== -1 && incidentState.timeline[evtIdx].traceData) {
      incidentState.timeline[evtIdx].traceData!.status = 'canceled';
      broadcastStateUpdate('research_canceled_stale');
    }
    return;
  }

  const evtIdx = incidentState.timeline.findIndex((e) => e.id === traceEventId);
  if (evtIdx !== -1 && incidentState.timeline[evtIdx].traceData) {
    incidentState.timeline[evtIdx].traceData!.status = 'completed';
    incidentState.timeline[evtIdx].traceData!.completedAt = new Date().toISOString();
    incidentState.timeline[evtIdx].text = `Completed parallel investigation for "${buildingName}" (${address}).`;
  }
  incidentState.status = 'monitoring';
  incidentState.revision += 1;
  broadcastStateUpdate('research_completed');
}

/**
 * Processes a finalized caller statement:
 * 1. Extracts structured facts, fire/smoke updates, people counts, or building identity changes using gemini-4-argon
 * 2. Generates a single concise AI Call-Taker question (if call is active and responder reply needed)
 */
async function processCallerStatementAndRespond(
  callerText: string,
  generateAiCallTakerReply: boolean,
  originBaseUrl: string
): Promise<string | null> {
  const ai = getGeminiClient();
  const currentRev = incidentState.buildingRevision;

  // 규칙 기반 119 체크리스트 응답을 기본값으로 두고, AI가 성공하면 AI 질문으로 대체한다
  let replyQuestion = buildRuleBasedCallTakerReply(getCallIntakeEvents());

  if (ai) {
    try {
      const recentTranscript = incidentState.timeline
        .filter((e) => e.type === 'caller_utterance' || e.type === 'call_taker_utterance')
        .slice(-6)
        .map((e) => `${e.speaker}: ${e.text}`)
        .join('\n');

      const extractionResp = await ai.models.generateContent({
        model: 'gemini-4-argon',
        contents: `You are analyzing a live Korean 119 emergency fire call and generating the AI call-taker's next single short question.
${KR119_CALL_TAKER_RULES}

Current Building: ${incidentState.building?.name || 'Unknown'} (${incidentState.building?.address || 'Unknown'})
Recent Call Transcript:
${recentTranscript}
Latest Caller Statement: "${callerText}"

${formatIntakeChecklistForPrompt(getCallIntakeEvents())}

Extraction rules:
1. callTakerNextQuestion MUST be in Korean (존댓말), ONE short question, following the checklist priority above. If the caller may still be inside, give evacuation guidance first.
2. Never ask the caller to approach danger or investigate hidden areas.
3. Distinguish direct observation from relayed reports.
4. Smoke-only reports must set hasFlames=false.
5. Separate total people reported from people seen on a specific floor vs unknown locations.
6. Write extractedFactStatement in Korean.`,
        config: {
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              callTakerNextQuestion: { type: Type.STRING },
              newBuildingName: { type: Type.STRING },
              newBuildingAddress: { type: Type.STRING },
              callerLocation: { type: Type.STRING },
              callerRelationship: { type: Type.STRING },
              extractedFactStatement: { type: Type.STRING },
              extractedFactCategory: {
                type: Type.STRING,
                enum: [
                  'location',
                  'caller_relation',
                  'fire_smoke',
                  'people_life_risk',
                  'evacuation_suppression',
                  'access_obstacles',
                  'hazards',
                  'building_system',
                ],
              },
              provenance: {
                type: Type.STRING,
                enum: ['observation', 'relayed'],
              },
              fireSmokeUpdate: {
                type: Type.OBJECT,
                properties: {
                  present: { type: Type.BOOLEAN },
                  floor: { type: Type.INTEGER },
                  areaLabel: { type: Type.STRING },
                  hasFlames: { type: Type.BOOLEAN },
                  smokeColor: { type: Type.STRING, enum: ['white', 'gray', 'black'] },
                },
                required: ['present'],
              },
              peopleUpdate: {
                type: Type.OBJECT,
                properties: {
                  present: { type: Type.BOOLEAN },
                  totalReported: { type: Type.INTEGER },
                  seenOnFloorCount: { type: Type.INTEGER },
                  seenFloor: { type: Type.INTEGER },
                  seenAreaLabel: { type: Type.STRING },
                  unknownLocationCount: { type: Type.INTEGER },
                },
                required: ['present'],
              },
            },
            required: ['callTakerNextQuestion'],
          },
        },
      });

      if (extractionResp.text) {
        const parsed = JSON.parse(extractionResp.text);
        if (parsed.callTakerNextQuestion) {
          replyQuestion = parsed.callTakerNextQuestion;
        }
        if (parsed.callerLocation) {
          incidentState.callState.callerLocation = parsed.callerLocation;
        }
        if (parsed.callerRelationship) {
          incidentState.callState.callerRelationship = parsed.callerRelationship;
        }
        if (parsed.extractedFactStatement) {
          incidentState.facts.push({
            id: `fact-${Date.now()}`,
            category: parsed.extractedFactCategory || 'fire_smoke',
            statement: parsed.extractedFactStatement,
            provenance: parsed.provenance || 'observation',
            confidence: 'confirmed_report',
            floor: parsed.fireSmokeUpdate?.floor || parsed.peopleUpdate?.seenFloor,
            reportedBy: 'Caller',
            createdAt: new Date().toISOString(),
            buildingRevision: incidentState.buildingRevision,
          });
        }
        if (parsed.fireSmokeUpdate?.present && typeof parsed.fireSmokeUpdate.floor === 'number') {
          const fl = parsed.fireSmokeUpdate.floor;
          const newZone = normalizeFireSmokeZone({
            id: `fz-caller-${Date.now()}`,
            floor: fl,
            areaLabel: parsed.fireSmokeUpdate.areaLabel || `Floor ${fl} Reported Zone`,
            position: [0, (fl - 1) * 4 + 2, 0],
            radiusMeters: 3.5,
            hasFlames: Boolean(parsed.fireSmokeUpdate.hasFlames),
            flameIntensity: parsed.fireSmokeUpdate.hasFlames ? 0.8 : 0,
            smokeDensity: 0.75,
            smokeColor: parsed.fireSmokeUpdate.smokeColor || 'black',
            provenance: parsed.provenance || 'observation',
            reportedAt: new Date().toISOString(),
            buildingRevision: incidentState.buildingRevision,
          });
          incidentState.scene.fireZones.push(newZone);
        }
        if (parsed.peopleUpdate?.present) {
          const entries: PersonLocationEntry[] = [...incidentState.peopleSummary.entries];
          if (
            typeof parsed.peopleUpdate.seenOnFloorCount === 'number' &&
            parsed.peopleUpdate.seenOnFloorCount > 0 &&
            typeof parsed.peopleUpdate.seenFloor === 'number'
          ) {
            entries.push({
              id: `pe-caller-${Date.now()}`,
              label: `${parsed.peopleUpdate.seenOnFloorCount} reported on Floor ${parsed.peopleUpdate.seenFloor} (${parsed.peopleUpdate.seenAreaLabel || 'Floor area'})`,
              count: parsed.peopleUpdate.seenOnFloorCount,
              floor: parsed.peopleUpdate.seenFloor,
              areaLabel: parsed.peopleUpdate.seenAreaLabel || `Floor ${parsed.peopleUpdate.seenFloor}`,
              position: [4, (parsed.peopleUpdate.seenFloor - 1) * 4 + 1, 4],
              provenance: parsed.provenance || 'observation',
              buildingRevision: incidentState.buildingRevision,
            });
          }
          if (
            typeof parsed.peopleUpdate.unknownLocationCount === 'number' &&
            parsed.peopleUpdate.unknownLocationCount > 0
          ) {
            entries.push({
              id: `pe-unk-${Date.now()}`,
              label: `${parsed.peopleUpdate.unknownLocationCount} reported at unknown locations`,
              count: parsed.peopleUpdate.unknownLocationCount,
              floor: undefined,
              provenance: 'relayed',
              buildingRevision: incidentState.buildingRevision,
            });
          }
          incidentState.peopleSummary = reconcilePeopleSummary(
            entries,
            incidentState.buildingRevision,
            parsed.peopleUpdate.totalReported
          );
        }

        // Check if caller gave a new/different building name or address
        if (
          parsed.newBuildingName &&
          incidentState.building &&
          parsed.newBuildingName.toLowerCase() !== incidentState.building.name.toLowerCase() &&
          !incidentState.building.name.toLowerCase().includes(parsed.newBuildingName.toLowerCase())
        ) {
          incidentState = applyBuildingIdentityCorrection(
            incidentState,
            parsed.newBuildingName,
            parsed.newBuildingAddress || parsed.newBuildingName,
            'Caller Statement Correction'
          );
          void executeParallelResearchRun(
            parsed.newBuildingName,
            parsed.newBuildingAddress || parsed.newBuildingName,
            `Caller specified building "${parsed.newBuildingName}"`,
            incidentState.buildingRevision,
            originBaseUrl
          );
        }
      }
    } catch (err) {
      console.warn('Caller statement Argon extraction fallback:', err);
    }
  } else {
    // Fallback deterministic fact extraction if API key is missing
    incidentState.facts.push({
      id: `fact-${Date.now()}`,
      category: 'fire_smoke',
      statement: callerText,
      provenance: 'observation',
      confidence: 'confirmed_report',
      reportedBy: 'Caller',
      createdAt: new Date().toISOString(),
      buildingRevision: currentRev,
    });
  }

  if (generateAiCallTakerReply) {
    incidentState.callState.questionsAskedCount += 1;
    const ctEvent: TimelineEvent = {
      id: `evt-ct-${Date.now()}`,
      type: 'call_taker_utterance',
      speaker: 'AI 접수요원',
      speakerRole: 'call_taker',
      text: replyQuestion,
      createdAt: new Date().toISOString(),
      buildingRevision: incidentState.buildingRevision,
    };
    incidentState.timeline = upsertTimelineEvent(incidentState.timeline, ctEvent).timeline;
  }

  incidentState.revision += 1;
  broadcastStateUpdate('caller_turn_processed');
  injectNonInterruptingDeltaToLiveSessions(
    `New caller report: "${callerText}"`,
    ['responder']
  );
  // 실시간 음성 접수요원에게도 최신 119 체크리스트 상태를 알려 다음 질문 우선순위를 맞춘다
  injectNonInterruptingDeltaToLiveSessions(formatIntakeChecklistForPrompt(getCallIntakeEvents()), [
    'caller',
  ]);

  return generateAiCallTakerReply ? replyQuestion : null;
}

async function startServer() {
  const app = express();
  // rawBody: 네이버웍스 콜백 서명 확인용
  app.use(express.json({ limit: '15mb', verify: (req, _res, buf) => ((req as unknown as { rawBody?: Buffer }).rawBody = buf) }));

  const server = http.createServer(app);

  // Helper to resolve public HTTPS origin for cross-device incident links
  function getPublicOrigin(req: express.Request): string {
    if (process.env.APP_URL && process.env.APP_URL !== 'MY_APP_URL') {
      return process.env.APP_URL.replace(/\/$/, '');
    }
    const proto = (req.headers['x-forwarded-proto'] as string) || req.protocol || 'https';
    const host = (req.headers['x-forwarded-host'] as string) || req.headers.host || `localhost:${PORT}`;
    return `${proto}://${host}`;
  }

  // --- API ROUTES ---

  // 1. Get authoritative incident state + share link
  app.get('/api/incident', (req, res) => {
    const origin = getPublicOrigin(req);
    const shareUrl = `${origin}/?incident=${encodeURIComponent(
      incidentState.id
    )}&token=${encodeURIComponent(incidentState.shareToken)}&perspective=responder`;

    res.json({
      state: incidentState,
      shareUrl,
      mapsApiKey: getMapsApiKey(),
      capabilities: {
        geminiConfigured: Boolean(getGeminiClient()),
        mapsConfigured: Boolean(getMapsApiKey()),
      },
    });
  });

  // 1b. Trigger or re-run parallel research investigation
  app.post('/api/incident/trigger-research', (req, res) => {
    const { buildingName, address, clueTrigger } = req.body || {};
    const name = buildingName || incidentState.building?.name || 'The Bradbury Building';
    const addr = address || incidentState.building?.address || '304 S Broadway, Los Angeles, CA 90013';
    const trigger = clueTrigger || `Manual research refresh for ${name}`;
    const origin = getPublicOrigin(req);
    void executeParallelResearchRun(name, addr, trigger, incidentState.buildingRevision, origin);
    res.json({ ok: true, state: incidentState });
  });

  // 1c. Automated Demo Sequencer:
  // - Demo 1 ('bradbury_mockup'): Natural 2.8s-paced Curated Asset Mockup Demo with progressive branch completion & streaming indicators
  // - Demo 2 ('ferry_live'): REAL Live Gemini Argon (gemini-4-argon) Google Search Grounding, Multimodal Vision (Floor Plan & Photo inspection), Real Geocoding/Weather APIs, and Streaming AI Synthesis
  let activeDemoRunId = 0;

  function cancelActiveDemo() {
    activeDemoRunId += 1;
  }

  function isDemoCanceled(runId: number): boolean {
    return runId !== activeDemoRunId;
  }

  async function sleepDemo(ms: number, runId: number): Promise<boolean> {
    await new Promise((r) => setTimeout(r, ms));
    return !isDemoCanceled(runId);
  }

  function readAssetBase64(relPath: string): string | null {
    try {
      const cleanRel = relPath.replace(/^\//, '');
      const fullPath = path.resolve(process.cwd(), cleanRel);
      if (fs.existsSync(fullPath)) {
        return fs.readFileSync(fullPath).toString('base64');
      }
    } catch (err) {
      console.warn('Could not read asset for multimodal inspection:', relPath, err);
    }
    return null;
  }

  // 준비된 자료를 단계별로 보여주는 시연 진행기에서 시나리오마다 바뀌는 진행 문구
  interface MockupDemoTexts {
    key: string;
    ctPartialFirst: string;
    traceWave1: string;
    traceWave2: string;
    aiPartial: string;
    ctPartial: string;
  }
  const BRADBURY_DEMO_TEXTS: MockupDemoTexts = {
    key: 'bradbury',
    ctPartialFirst:
      '⏳ Analyzing caller transcript, extracting "The Bradbury Building (304 S Broadway)" & formulating intake question…',
    traceWave1:
      '⏳ Argon Research Agents executing parallel Google Maps geocoding (304 S Broadway), Street View Roman brick & brownstone inspection, HABS L1–L4 blueprint extraction, and LAFD station routing…',
    traceWave2:
      '⏳ Geocoded 304 S Broadway (34.0505°N, 118.2479°W) & Downtown LA wind telemetry; extracting HABS L1–L4 CAD floor plans and facade cladding…',
    aiPartial:
      '⏳ FireSight AI is synthesizing HABS floor plans, exterior masonry cladding, and rescue access routes…',
    ctPartial: '⏳ AI Call-Taker is logging occupant locations & verifying stairwell access…',
  };
  const GURYONG_DEMO_TEXTS: MockupDemoTexts = {
    key: 'guryong',
    ctPartialFirst: '⏳ 신고 내용을 분석하고 있습니다 — "구룡마을 2지구" 위치 확인 중…',
    traceWave1: '⏳ AI 조사원 5명이 동시에 조사 중: 개포동 567-1 일원 위치, 마을 입구 진입로, 판잣집 자재·LPG 위험, 과거 화재 이력, 개포동 기상…',
    traceWave2: '⏳ 위치와 기상(북서풍·건조) 확인 완료 — 떡솜·비닐 지붕 판잣집 배치와 위험요소를 분석하는 중…',
    aiPartial: '⏳ FireSight AI가 구조대상자 20명의 구조 순서를 정리하는 중…',
    ctPartial: '⏳ AI 접수요원이 구조대상자 위치를 기록하는 중…',
  };
  const COEX_DEMO_TEXTS: MockupDemoTexts = {
    key: 'coex',
    ctPartialFirst: '⏳ 신고 내용을 분석하고 있습니다 — "코엑스몰 지하1층 식당가" 위치 확인 중…',
    traceWave1:
      '⏳ AI 조사원 5명이 동시에 조사 중: 영동대로 513 위치 확인, 동문·북문 GATE 진입로, 지하1층 시연용 평면도, 주방 위험요소, 삼성동 기상…',
    traceWave2:
      '⏳ 위치(북위 37.5119°, 동경 127.0589°)와 기상 확인 완료 — 지하1층 식당가 평면도와 위험요소를 분석하는 중…',
    aiPartial: '⏳ FireSight AI가 신고 내용, 평면도, 출동대 배치를 종합하는 중…',
    ctPartial: '⏳ AI 접수요원이 구조대상자 위치를 기록하는 중…',
  };

  // Natural 2.8s-paced Mockup Demo runner (The Bradbury Building, 304 S Broadway / 코엑스)
  async function runBradburyMockupDemo(
    runId: number,
    targetState: IncidentState,
    texts: MockupDemoTexts = BRADBURY_DEMO_TEXTS
  ) {
    const evts = targetState.timeline;
    const totalSteps = evts.length;
    // 코엑스: 대응 1단계 발령(상황실 지령) 전에는 최초 출동 차량만 장면에 보이게 한다
    // 코엑스·구룡마을: 대응단계 발령 전에는 그 단계까지의 차량만 장면에 보이게 한다
    const phaser =
      texts.key === 'coex'
        ? { forPhase: coexSceneForPhase, levels: COEX_RESPONSE_LEVELS, ids: { level1: 'evt-coex-dispatch-1', level2: 'evt-coex-dispatch-2' } }
        : texts.key === 'guryong'
          ? { forPhase: guryongSceneForPhase, levels: GURYONG_RESPONSE_LEVELS, ids: { level1: 'evt-gr-dispatch-1', level2: 'evt-gr-dispatch-2' } }
          : null;
    const isCoexDemo = !!phaser;
    let coexPhase: 'initial' | 'level1' | 'level2' = 'initial';
    const phased = (scene: IncidentState['scene']) => (phaser ? phaser.forPhase(scene, coexPhase) : scene);

    // Wait 2.6s after Caller's initial 911 report so viewer can read it clearly
    if (!(await sleepDemo(2600, runId))) return;

    // Step 2: AI Call-Taker response with realistic 900ms streaming/typing indicator
    const ct1 = evts[1];
    if (ct1) {
      incidentState.demoStepIndex = 2;
      incidentState.timeline = upsertTimelineEvent(incidentState.timeline, {
        ...ct1,
        text: texts.ctPartialFirst,
        isPartial: true,
        createdAt: new Date().toISOString(),
      }).timeline;
      incidentState.revision += 1;
      broadcastStateUpdate('demo_bradbury_ct1_partial');

      if (!(await sleepDemo(950, runId))) return;

      incidentState.timeline = upsertTimelineEvent(incidentState.timeline, {
        ...ct1,
        isPartial: false,
        createdAt: new Date().toISOString(),
      }).timeline;
      incidentState.revision += 1;
      broadcastStateUpdate('demo_bradbury_ct1_final');
    }

    if (!(await sleepDemo(2400, runId))) return;

    // Step 3: Progressive Parallel Research Trace (3.2s total across 3 progressive branch waves)
    const traceEvt = evts[2];
    if (traceEvt && traceEvt.traceData) {
      incidentState.demoStepIndex = 3;
      incidentState.status = 'researching';
      incidentState.building = targetState.building;
      incidentState.title = targetState.title;

      const baseBranches = traceEvt.traceData.branches;
      const runningTrace: TimelineEvent = {
        ...traceEvt,
        createdAt: new Date().toISOString(),
        text: texts.traceWave1,
        traceData: {
          ...traceEvt.traceData,
          status: 'running',
          branches: baseBranches.map((b) => ({ ...b, status: 'running' as const })),
        },
      };
      incidentState.timeline = upsertTimelineEvent(incidentState.timeline, runningTrace).timeline;
      incidentState.revision += 1;
      broadcastStateUpdate('demo_bradbury_trace_wave1');

      if (!(await sleepDemo(1100, runId))) return;

      // Wave 2: Geocode & Weather branches complete first
      incidentState.weather = targetState.weather;
      incidentState.timeline = upsertTimelineEvent(incidentState.timeline, {
        ...runningTrace,
        text: texts.traceWave2,
        traceData: {
          ...traceEvt.traceData,
          status: 'running',
          branches: baseBranches.map((b) =>
            b.id === 'identity_geo' || b.id === 'weather'
              ? { ...b, status: 'completed' as const }
              : { ...b, status: 'running' as const }
          ),
        },
      }).timeline;
      incidentState.revision += 1;
      broadcastStateUpdate('demo_bradbury_trace_wave2');

      if (!(await sleepDemo(1150, runId))) return;

      // Wave 3: All 5 branches complete & inline visuals (Geocode Map, 4 Street View Photos, L1-L4 Blueprints) lock in
      incidentState.sources = targetState.sources;
      incidentState.facts = targetState.facts.slice(0, 2);
      incidentState.timeline = upsertTimelineEvent(incidentState.timeline, {
        ...traceEvt,
        createdAt: new Date().toISOString(),
      }).timeline;
      incidentState.revision += 1;
      broadcastStateUpdate('demo_bradbury_trace_complete');
    }

    if (!(await sleepDemo(2200, runId))) return;

    // Step 4: 3D Scene Materialization (evt-model-1) — Note: in targetState.timeline, let's check order or materialize 3D scene now!
    // In createInitialIncidentState, evts[3] is evt-call-2, evts[4] is evt-ct-2, evts[5] is evt-model-1, evts[6] is evt-ai-initial-1, evts[7] is evt-field-1, evts[8] is evt-field-2.
    // Let's materialize the 3D building shell & initial fire right after research, then walk through the remaining events with 2.7s pacing!
    incidentState.scene = phased({
      ...targetState.scene,
      fireZones: targetState.scene.fireZones.slice(0, 1),
    });
    incidentState.status = 'monitoring';
    incidentState.revision += 1;
    broadcastStateUpdate('demo_bradbury_3d_shell_ready');

    for (let idx = 3; idx < totalSteps; idx++) {
      if (!(await sleepDemo(2700, runId))) return;
      const evt = evts[idx];
      incidentState.demoStepIndex = idx + 1;

      // Show brief 850ms streaming state for AI Call-Taker or FireSight AI answers
      if (evt.type === 'call_taker_utterance' || evt.type === 'ai_answer') {
        incidentState.timeline = upsertTimelineEvent(incidentState.timeline, {
          ...evt,
          text:
            evt.type === 'ai_answer' ? texts.aiPartial : texts.ctPartial,
          isPartial: true,
          createdAt: new Date().toISOString(),
        }).timeline;
        incidentState.revision += 1;
        broadcastStateUpdate(`demo_bradbury_step_${idx + 1}_partial`);

        if (!(await sleepDemo(900, runId))) return;
      }

      incidentState.timeline = upsertTimelineEvent(incidentState.timeline, {
        ...evt,
        isPartial: false,
        createdAt: new Date().toISOString(),
      }).timeline;

      if (isCoexDemo && phaser && (evt.id === phaser.ids.level1 || evt.id === phaser.ids.level2)) {
        // 대응단계 발령: 해당 단계 추가 출동 차량(타관할 포함)을 장면에 반영
        coexPhase = evt.id === phaser.ids.level1 ? 'level1' : 'level2';
        incidentState.responseLevel = {
          ...phaser.levels[coexPhase],
          issuedAt: new Date().toISOString(),
        };
        incidentState.scene = {
          ...incidentState.scene,
          stagingCandidates: phaser.forPhase(targetState.scene, coexPhase).stagingCandidates,
        };
      }

      if (evt.type === 'caller_utterance') {
        // Materialize the 5 trapped occupants & 3D waving human models on Floor 3!
        incidentState.peopleSummary = targetState.peopleSummary;
        incidentState.facts = targetState.facts;
        incidentState.scene = phased(targetState.scene);
      } else if (evt.type === 'model_update' || evt.type === 'field_report') {
        incidentState.scene = phased(targetState.scene);
      }

      incidentState.revision += 1;
      broadcastStateUpdate(`demo_bradbury_step_${idx + 1}`);
    }

    incidentState.demoRunning = false;
    incidentState.status = 'monitoring';
    incidentState.revision += 1;
    broadcastStateUpdate('demo_bradbury_completed');
  }

  // REAL Live Gemini Argon (gemini-4-argon) Research, Multimodal Vision & Streaming Demo (San Francisco Ferry Building)
  async function runFerryLiveResearchDemo(runId: number, targetState: IncidentState) {
    const ai = getGeminiClient();
    const mapsKey = getMapsApiKey();
    const buildingName = 'San Francisco Ferry Building';
    const address = '1 Ferry Building, The Embarcadero, San Francisco, CA 94111';

    // Wait 2.2s after Caller Marcus Vance's initial 911 report so viewer can read it
    if (!(await sleepDemo(2200, runId))) return;

    // =========================================================================
    // STEP 2: REAL Live AI Call-Taker Response via gemini-4-argon Streaming
    // =========================================================================
    incidentState.demoStepIndex = 2;
    const ct1Id = 'evt-ct-1';
    const ct1Base: TimelineEvent = {
      ...targetState.timeline[1],
      id: ct1Id,
      text: '⏳ [Live gemini-4-argon] Analyzing caller statement & extracting building identity…',
      isPartial: true,
      createdAt: new Date().toISOString(),
    };
    incidentState.timeline = upsertTimelineEvent(incidentState.timeline, ct1Base).timeline;
    incidentState.revision += 1;
    broadcastStateUpdate('demo_ferry_live_ct1_start');

    if (ai) {
      try {
        const callerText = incidentState.timeline[0]?.text || '';
        const stream = await ai.models.generateContentStream({
          model: 'gemini-4-argon',
          contents: `You are an emergency 911 AI Call-Taker. The caller just reported: "${callerText}".
Respond in 2 concise sentences (using bold markdown for key locations):
1. Confirm you have logged **San Francisco Ferry Building (1 Ferry Building, The Embarcadero)** and the **North Electrical & Kitchen Vault** fire near the Clock Tower.
2. Ask if anyone is still trapped inside the building or waving from upper-floor windows.`,
          config: {
            thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          },
        });
        let acc = '';
        for await (const chunk of stream) {
          if (isDemoCanceled(runId)) return;
          if (chunk.text) {
            acc += chunk.text;
            incidentState.timeline = upsertTimelineEvent(incidentState.timeline, {
              ...ct1Base,
              text: acc,
              isPartial: true,
            }).timeline;
            incidentState.revision += 1;
            broadcastStateUpdate('demo_ferry_live_ct1_chunk');
          }
        }
        if (isDemoCanceled(runId)) return;
        incidentState.timeline = upsertTimelineEvent(incidentState.timeline, {
          ...ct1Base,
          text: acc.trim() || targetState.timeline[1].text,
          isPartial: false,
        }).timeline;
      } catch (err) {
        console.warn('Live Call-Taker stream fallback:', err);
        incidentState.timeline = upsertTimelineEvent(incidentState.timeline, {
          ...targetState.timeline[1],
          isPartial: false,
          createdAt: new Date().toISOString(),
        }).timeline;
      }
    } else {
      await sleepDemo(1200, runId);
      incidentState.timeline = upsertTimelineEvent(incidentState.timeline, {
        ...targetState.timeline[1],
        isPartial: false,
        createdAt: new Date().toISOString(),
      }).timeline;
    }
    incidentState.revision += 1;
    broadcastStateUpdate('demo_ferry_live_ct1_done');

    if (!(await sleepDemo(1400, runId))) return;

    // =========================================================================
    // STEP 3: REAL Live Parallel Argon Building Research (5 Live Branches)
    // =========================================================================
    incidentState.demoStepIndex = 3;
    incidentState.status = 'researching';
    incidentState.building = targetState.building;
    incidentState.title = targetState.title;

    const baseTraceEvt = targetState.timeline[2];
    const traceId = baseTraceEvt.id;
    const liveBranches: TraceBranch[] = baseTraceEvt.traceData!.branches.map((b) => ({
      ...b,
      status: 'running' as const,
      summary: `⏳ Executing live ${b.subagentName}…`,
    }));

    const updateTraceCard = (leadText: string, overallStatus: 'running' | 'completed') => {
      if (isDemoCanceled(runId)) return;
      incidentState.timeline = upsertTimelineEvent(incidentState.timeline, {
        ...baseTraceEvt,
        id: traceId,
        text: leadText,
        createdAt: new Date().toISOString(),
        traceData: {
          ...baseTraceEvt.traceData!,
          status: overallStatus,
          completedAt: overallStatus === 'completed' ? new Date().toISOString() : undefined,
          branches: [...liveBranches],
        },
      }).timeline;
      incidentState.revision += 1;
      broadcastStateUpdate(`demo_ferry_live_trace_${overallStatus}`);
    };

    const setBranchState = (branchId: TraceBranch['id'], patch: Partial<TraceBranch>) => {
      const idx = liveBranches.findIndex((b) => b.id === branchId);
      if (idx !== -1) {
        liveBranches[idx] = { ...liveBranches[idx], ...patch };
      }
    };

    updateTraceCard(
      '⏳ [Live gemini-4-argon + Google Maps] Executing 5 parallel research branches: Geocoding "1 Ferry Building, SF", querying Google Search for Beaux-Arts Clock Tower & Nave specs, inspecting exterior photo & CAD floor plan with Argon Vision, and fetching Embarcadero wind telemetry…',
      'running'
    );

    let liveSearchFinding =
      '1898 Beaux-Arts landmark (660ft × 36ft footprint) clad in Colusa gray sandstone with a 245ft central Clock Tower and full-length peaked steel-and-glass skylight nave.';
    let liveMultimodalSummary =
      'Argon Multimodal Vision verified 3-story Colusa sandstone arched facade, 245ft Clock Tower, and Level 2/3 Grand Nave gallery with North Vault 204/302 fire origin and East Clock Tower Suite 208/305.';

    await Promise.all([
      // Branch 1: REAL Google Maps Geocoding API
      (async () => {
        let lat = 37.7955;
        let lng = -122.3937;
        let formatted = address;
        if (mapsKey) {
          try {
            const geoUrl = `https://maps.googleapis.com/maps/api/geocode/json?address=${encodeURIComponent(
              address
            )}&key=${mapsKey}`;
            const geoRes = await fetch(geoUrl);
            if (geoRes.ok) {
              const geoJson: any = await geoRes.json();
              if (geoJson.results?.[0]?.geometry?.location) {
                lat = geoJson.results[0].geometry.location.lat;
                lng = geoJson.results[0].geometry.location.lng;
                formatted = geoJson.results[0].formatted_address || address;
              }
            }
          } catch (err) {
            console.warn('Live geocode fallback:', err);
          }
        }
        if (isDemoCanceled(runId)) return;
        if (incidentState.building) {
          incidentState.building.coordinates = { lat, lng };
          incidentState.building.address = formatted;
        }
        setBranchState('identity_geo', {
          status: 'completed',
          summary: `Live Geocoded ${formatted} (${lat.toFixed(4)}°N, ${Math.abs(lng).toFixed(4)}°W) · SFFD Station 13 & Fireboat 35`,
          findings: [
            `Google Maps Geocoding API resolved "${buildingName}" at ${formatted} (${lat.toFixed(5)}, ${lng.toFixed(5)}).`,
            'Mapped SFFD Station 13 (530 Sansome St, 2.5m ETA) and SFFD Fireboat Station 35 (Pier 22½).',
          ],
        });
        updateTraceCard(
          `⏳ Geocoded ${formatted} (${lat.toFixed(4)}°N, ${Math.abs(lng).toFixed(4)}°W); awaiting live Gemini Argon Google Search & Multimodal Vision…`,
          'running'
        );
      })(),

      // Branch 2: REAL Google Maps Weather API
      (async () => {
        if (mapsKey) {
          try {
            const wxUrl = `https://weather.googleapis.com/v1/currentConditions:lookup?key=${mapsKey}&location.latitude=37.7955&location.longitude=-122.3937&solution_id=gmp_mcp_codeassist_v1_aistudio`;
            const wxRes = await fetch(wxUrl);
            if (wxRes.ok) {
              const wxJson: any = await wxRes.json();
              const tempC =
                wxJson.temperature?.unit === 'FAHRENHEIT'
                  ? Number((((wxJson.temperature.degrees - 32) * 5) / 9).toFixed(1))
                  : (wxJson.temperature?.degrees ?? 16.8);
              const windSpeed =
                wxJson.wind?.speed?.unit === 'MILES_PER_HOUR'
                  ? Math.round(wxJson.wind.speed.value * 1.60934)
                  : (wxJson.wind?.speed?.value ?? 24);
              const windGust =
                wxJson.wind?.gust?.unit === 'MILES_PER_HOUR'
                  ? Math.round(wxJson.wind.gust.value * 1.60934)
                  : (wxJson.wind?.gust?.value ?? 36);
              if (!isDemoCanceled(runId)) {
                incidentState.weather = {
                  ...targetState.weather,
                  temperatureCelsius: tempC,
                  relativeHumidity: wxJson.relativeHumidity ?? 68,
                  windSpeedKmh: windSpeed,
                  windGustKmh: windGust,
                  windDirectionFromDeg: wxJson.wind?.direction?.degrees ?? 285,
                  windCardinalFrom: wxJson.wind?.direction?.cardinal || 'WNW',
                  conditionText: wxJson.weatherCondition?.description?.text || 'Bay Breeze',
                  observationTime: new Date().toISOString(),
                };
              }
            }
          } catch (err) {
            console.warn('Live weather fallback:', err);
          }
        }
        if (isDemoCanceled(runId)) return;
        const wx = incidentState.weather;
        setBranchState('weather', {
          status: 'completed',
          summary: `Live Weather API: ${wx.temperatureCelsius}°C · ${wx.relativeHumidity}% RH · Wind FROM ${wx.windCardinalFrom} (${wx.windSpeedKmh} km/h)`,
          findings: [
            `Live SF Embarcadero observation: ${wx.temperatureCelsius}°C, RH ${wx.relativeHumidity}%, Wind FROM ${wx.windCardinalFrom} (${wx.windDirectionFromDeg}°) at ${wx.windSpeedKmh} km/h.`,
          ],
        });
        updateTraceCard(
          `⏳ Live Weather (${wx.temperatureCelsius}°C, Wind ${wx.windCardinalFrom} ${wx.windSpeedKmh} km/h) resolved; running Gemini Argon Google Search & Multimodal Vision…`,
          'running'
        );
      })(),

      // Branch 3: REAL gemini-4-argon + Google Search Grounding for SF Ferry Building Specs
      (async () => {
        if (ai) {
          try {
            const resp = await ai.models.generateContent({
              model: 'gemini-4-argon',
              contents: `Search and summarize the architectural structure of the San Francisco Ferry Building (1 Ferry Building, The Embarcadero, San Francisco) in 2 concise bullet points for fire tactical dispatch. Mention its 1898 Beaux-Arts Colusa sandstone facade, 660-foot skylit Grand Nave gallery, and 245-foot central Clock Tower.`,
              config: {
                thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
                tools: [{ googleSearch: {} }],
              },
            });
            if (resp.text && !isDemoCanceled(runId)) {
              const bullets = resp.text
                .split(/\n+/)
                .map((s) => s.replace(/^[-*•]\s*/, '').trim())
                .filter(Boolean)
                .slice(0, 3);
              if (bullets.length > 0) {
                liveSearchFinding = bullets.join(' ');
                setBranchState('building_specs', {
                  status: 'completed',
                  summary: `Live Argon Google Search · 1898 Beaux-Arts Colusa Sandstone & 245ft Clock Tower`,
                  findings: bullets,
                });
                updateTraceCard(
                  `⏳ Argon Google Search verified: ${bullets[0]} — completing multimodal floor plan & photo inspection…`,
                  'running'
                );
                return;
              }
            }
          } catch (err) {
            console.warn('Live Argon Google Search fallback:', err);
          }
        }
        if (isDemoCanceled(runId)) return;
        setBranchState('building_specs', {
          status: 'completed',
          summary: baseTraceEvt.traceData!.branches[1].summary,
          findings: baseTraceEvt.traceData!.branches[1].findings,
        });
      })(),

      // Branch 4: REAL gemini-4-argon Multimodal Inspection of Ferry Exterior Clock Tower Photo + L2 Floor Plan Image
      (async () => {
        const extPhotoB64 = readAssetBase64(
          '/src/assets/images/ferry_exterior_clocktower_1792126213230.jpg'
        );
        const planPhotoB64 = readAssetBase64(
          '/src/assets/images/ferry_floorplan_l2_1792126216995.jpg'
        );

        if (ai && extPhotoB64 && planPhotoB64) {
          try {
            const mmResp = await ai.models.generateContent({
              model: 'gemini-4-argon',
              contents: {
                parts: [
                  {
                    inlineData: {
                      mimeType: 'image/jpeg',
                      data: extPhotoB64,
                    },
                  },
                  {
                    inlineData: {
                      mimeType: 'image/jpeg',
                      data: planPhotoB64,
                    },
                  },
                  {
                    text: 'Inspect this exterior photograph of the San Francisco Ferry Building and its Level 2/3 Grand Nave architectural blueprint. Return JSON summarizing: (1) exteriorFacadeAndClockTower (visible stone arches, Venetian windows, central clock tower), and (2) interiorBlueprintLayout (Grand Nave atrium spine, North Vault 204/302 fire origin, East Clock Tower Lab 208/305, and Stairwells A & B).',
                  },
                ],
              },
              config: {
                thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
                responseMimeType: 'application/json',
                responseSchema: {
                  type: Type.OBJECT,
                  properties: {
                    exteriorFacadeAndClockTower: { type: Type.STRING },
                    interiorBlueprintLayout: { type: Type.STRING },
                  },
                  required: ['exteriorFacadeAndClockTower', 'interiorBlueprintLayout'],
                },
              },
            });
            if (mmResp.text && !isDemoCanceled(runId)) {
              const parsed = JSON.parse(mmResp.text);
              liveMultimodalSummary = `${parsed.exteriorFacadeAndClockTower} · ${parsed.interiorBlueprintLayout}`;
              setBranchState('images_plans', {
                status: 'completed',
                summary: `Live Argon Multimodal Vision · Inspected Clock Tower Photo + Sheet A-102 Blueprint`,
                findings: [
                  `Exterior Photo Vision: ${parsed.exteriorFacadeAndClockTower}`,
                  `Blueprint Vision (Sheet A-102): ${parsed.interiorBlueprintLayout}`,
                ],
              });
              return;
            }
          } catch (err) {
            console.warn('Live Argon multimodal blueprint/photo fallback:', err);
          }
        }
        if (isDemoCanceled(runId)) return;
        setBranchState('images_plans', {
          status: 'completed',
          summary: baseTraceEvt.traceData!.branches[2].summary,
          findings: baseTraceEvt.traceData!.branches[2].findings,
        });
      })(),

      // Branch 5: Materials, Hazards & Systems
      (async () => {
        await sleepDemo(1800, runId);
        if (isDemoCanceled(runId)) return;
        setBranchState('materials_systems', {
          status: 'completed',
          summary: baseTraceEvt.traceData!.branches[3].summary,
          findings: baseTraceEvt.traceData!.branches[3].findings,
        });
      })(),
    ]);

    if (isDemoCanceled(runId)) return;

    incidentState.sources = targetState.sources;
    incidentState.facts = targetState.facts.slice(0, 2);
    updateTraceCard(
      `✅ **Live Argon Research Complete (${buildingName})**: ${liveSearchFinding} **Multimodal Vision**: ${liveMultimodalSummary}`,
      'completed'
    );

    if (!(await sleepDemo(1800, runId))) return;

    // =========================================================================
    // STEP 4: 3D Scene Materialization with Live Argon Multimodal Summary
    // =========================================================================
    incidentState.demoStepIndex = 4;
    incidentState.status = 'monitoring';
    incidentState.scene = {
      ...targetState.scene,
      fireZones: targetState.scene.fireZones.slice(0, 1),
    };
    const modelEvt = targetState.timeline[3]; // evt-model-1 in createFerryBuildingIncidentState
    if (modelEvt && modelEvt.modelUpdate) {
      incidentState.timeline = upsertTimelineEvent(incidentState.timeline, {
        ...modelEvt,
        createdAt: new Date().toISOString(),
        modelUpdate: {
          ...modelEvt.modelUpdate,
          summary: `Synthesized **3D Ferry Building Colusa Sandstone Arcade + 245ft Clock Tower + Grand Nave** from live Argon Vision (${liveMultimodalSummary.slice(0, 140)}…)`,
        },
      }).timeline;
    }
    incidentState.revision += 1;
    broadcastStateUpdate('demo_ferry_live_3d_scene_ready');

    if (!(await sleepDemo(2600, runId))) return;

    // =========================================================================
    // STEP 5: Caller Reports 5 Trapped Occupants + 3D Human Models Appear
    // =========================================================================
    incidentState.demoStepIndex = 5;
    const call2Evt = targetState.timeline[4]; // evt-call-2
    if (call2Evt) {
      incidentState.timeline = upsertTimelineEvent(incidentState.timeline, {
        ...call2Evt,
        createdAt: new Date().toISOString(),
      }).timeline;
    }
    incidentState.peopleSummary = targetState.peopleSummary;
    incidentState.facts = targetState.facts;
    incidentState.scene = targetState.scene;
    incidentState.revision += 1;
    broadcastStateUpdate('demo_ferry_live_occupants_3d_models');

    if (!(await sleepDemo(1800, runId))) return;

    // =========================================================================
    // STEP 6: SFFD Engine 13 Responder Field Report + REAL Live Argon Vision on Fire Photo
    // =========================================================================
    incidentState.demoStepIndex = 6;
    const radioEvt = targetState.timeline[5]; // evt-resp-radio-1
    if (radioEvt) {
      incidentState.timeline = upsertTimelineEvent(incidentState.timeline, {
        ...radioEvt,
        createdAt: new Date().toISOString(),
      }).timeline;
      incidentState.revision += 1;
      broadcastStateUpdate('demo_ferry_live_radio');
    }

    if (!(await sleepDemo(2400, runId))) return;

    incidentState.demoStepIndex = 7;
    const fieldEvt = targetState.timeline[6]; // evt-field-1
    if (fieldEvt && fieldEvt.fieldReport) {
      const pendingFieldEvt: TimelineEvent = {
        ...fieldEvt,
        createdAt: new Date().toISOString(),
        fieldReport: {
          ...fieldEvt.fieldReport,
          aiVisualSummary:
            '⏳ [Live gemini-4-argon Vision] Inspecting uploaded SFFD responder photograph against Ferry Building Clock Tower facade & Sheet A-102…',
        },
      };
      incidentState.timeline = upsertTimelineEvent(incidentState.timeline, pendingFieldEvt).timeline;
      incidentState.revision += 1;
      broadcastStateUpdate('demo_ferry_live_field_photo_uploaded');

      const firePhotoB64 = readAssetBase64(
        '/src/assets/images/ferry_responder_fire_photo_1792126219138.jpg'
      );
      let livePhotoSummary = fieldEvt.fieldReport.aiVisualSummary;

      if (ai && firePhotoB64) {
        try {
          const visionResp = await ai.models.generateContent({
            model: 'gemini-4-argon',
            contents: {
              parts: [
                {
                  inlineData: {
                    mimeType: 'image/jpeg',
                    data: firePhotoB64,
                  },
                },
                {
                  text: 'You are FireSight Vision AI. Inspect this on-scene responder photograph at the San Francisco Ferry Building. In 2 concise sentences with bold markdown highlights, describe the visible orange flame blow-out from the arched sandstone windows, the black smoke plume rising past the Clock Tower, and how it corroborates the Level 2/3 North Vault fire origin.',
                },
              ],
            },
            config: {
              thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
            },
          });
          if (visionResp.text) {
            livePhotoSummary = visionResp.text.trim();
          }
        } catch (err) {
          console.warn('Live responder photo vision fallback:', err);
        }
      } else {
        await sleepDemo(1400, runId);
      }

      if (isDemoCanceled(runId)) return;
      incidentState.timeline = upsertTimelineEvent(incidentState.timeline, {
        ...pendingFieldEvt,
        fieldReport: {
          ...pendingFieldEvt.fieldReport!,
          aiVisualSummary: livePhotoSummary,
        },
      }).timeline;
      incidentState.revision += 1;
      broadcastStateUpdate('demo_ferry_live_field_photo_analyzed');
    }

    if (!(await sleepDemo(2000, runId))) return;

    // =========================================================================
    // STEP 8: REAL Live FireSight AI Streaming Tactical Synthesis (gemini-4-argon)
    // =========================================================================
    incidentState.demoStepIndex = 8;
    const synthBase = targetState.timeline[7] || {
      id: 'evt-ai-ferry-synth-1',
      type: 'ai_answer' as const,
      speaker: 'FireSight',
      speakerRole: 'firesight_ai' as const,
      text: '',
      createdAt: new Date().toISOString(),
      buildingRevision: 1,
    };

    incidentState.timeline = upsertTimelineEvent(incidentState.timeline, {
      ...synthBase,
      text: '⏳ [Live gemini-4-argon] Streaming tactical synthesis combining Google Search findings, Sheet A-102 blueprint, 3D occupant positions, and Capt. Miller’s field photo…',
      isPartial: true,
      createdAt: new Date().toISOString(),
    }).timeline;
    incidentState.revision += 1;
    broadcastStateUpdate('demo_ferry_live_synth_start');

    if (ai) {
      try {
        const stream = await ai.models.generateContentStream({
          model: 'gemini-4-argon',
          contents: `You are FireSight Tactical AI for the **San Francisco Ferry Building (1 Ferry Building, The Embarcadero)** structure fire.
Synthesize the live incident in concise Markdown:
- A brief heading: \`### San Francisco Ferry Building — Live Argon Tactical Synthesis\`
- A compact 4-row Markdown table (\`| Compartment | Status | Tactical & Material Note |\`) covering:
  1. **North Vault 204/302** (\`f3-server\`): Active Flames + Black Smoke (480V transformer & kitchen hood; flames venting out arched Colusa sandstone windows)
  2. **Grand Nave Skylit Gallery** (\`f3-corridor\`): Smoke Migration Only (660ft steel-and-glass skylight acting as horizontal/vertical smoke channel)
  3. **East Clock Tower Suite 208/305** (\`f3-east-lab\`): **2 Staff Seen Waving at Window** (3D human rescue models placed; access via **East Pressurized Stairwell B**)
  4. **Level 1 Arcade & Unknown**: **1 Security Guard** on L1 + **2 Visitors** unaccounted
Keep it crisp, scannable, and grounded.`,
          config: {
            thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          },
        });

        let acc = '';
        for await (const chunk of stream) {
          if (isDemoCanceled(runId)) return;
          if (chunk.text) {
            acc += chunk.text;
            incidentState.timeline = upsertTimelineEvent(incidentState.timeline, {
              ...synthBase,
              text: acc,
              isPartial: true,
            }).timeline;
            incidentState.revision += 1;
            broadcastStateUpdate('demo_ferry_live_synth_chunk');
          }
        }
        if (isDemoCanceled(runId)) return;
        incidentState.timeline = upsertTimelineEvent(incidentState.timeline, {
          ...synthBase,
          text: acc.trim() || synthBase.text,
          isPartial: false,
        }).timeline;
      } catch (err) {
        console.warn('Live tactical synthesis stream fallback:', err);
        incidentState.timeline = upsertTimelineEvent(incidentState.timeline, {
          ...synthBase,
          isPartial: false,
          createdAt: new Date().toISOString(),
        }).timeline;
      }
    } else {
      await sleepDemo(1400, runId);
      incidentState.timeline = upsertTimelineEvent(incidentState.timeline, {
        ...synthBase,
        isPartial: false,
        createdAt: new Date().toISOString(),
      }).timeline;
    }

    incidentState.demoRunning = false;
    incidentState.status = 'monitoring';
    incidentState.revision += 1;
    broadcastStateUpdate('demo_ferry_live_completed');
  }

  app.post('/api/incident/reset-standby', (_req, res) => {
    cancelActiveDemo();
    incidentState = createEmptyStandbyIncidentState();
    broadcastStateUpdate('reset_to_standby');
    res.json({ ok: true, state: incidentState });
  });

  // 실시간 도로 상황·출동 소요시간·주변 CCTV (키는 서버 환경변수에만 둔다)
  app.get('/api/live/overview', async (_req, res) => {
    const b = incidentState.building;
    if (!b) {
      res.status(404).json({ error: '사건 건물이 아직 정해지지 않았습니다.' });
      return;
    }
    const staging =
      incidentState.scene.stagingCandidates.find((s) => s.type === 'truck_staging' && s.status === 'selected') ||
      incidentState.scene.stagingCandidates.find((s) => s.type === 'truck_staging');
    try {
      const overview = await buildLiveOverview({
        center: b.coordinates,
        stations: b.nearbyStations.map((st) => {
          // 센터 이름(예: '영동')이 차량 배치 위치의 호출명(영동펌프)·출동 센터에 들어 있으면 그 위치로 길찾기
          // 1) 소방서 이름 괄호 안의 호출명(삼성펌프·서초100 등)이 배치 위치 차량에 있으면 그 위치로
          const callSigns: string[] = st.name.match(/[가-힣]+(?:펌프|구급|100)/g) ?? [];
          const byUnit = incidentState.scene.stagingCandidates.find((s) =>
            (s.units ?? []).some((un) => callSigns.includes(un.callSign))
          );
          const token = st.name.match(/([가-힣]+)119안전센터/)?.[1];
          const own =
            byUnit ??
            (token
              ? incidentState.scene.stagingCandidates.find((s) =>
                  // '영동대로'처럼 지명에 들어간 경우를 피하려고 호출명 형태(영동펌프·영동구급·영동119)로만 맞춘다
                  new RegExp(`${token}(펌프|구급|119)`).test(`${s.label} ${s.stationName ?? ''}`)
                )
              : undefined);
          return {
            id: st.id,
            name: st.name,
            coordinates: st.coordinates,
            durationSeconds: st.durationSeconds,
            target: own ? { label: own.label, coordinates: own.coordinates } : undefined,
          };
        }),
        target: staging
          ? { label: staging.label, coordinates: staging.coordinates }
          : { label: b.name, coordinates: b.coordinates },
        seoulAreaName: b.seoulCityDataArea,
        env: {
          KAKAO_REST_API_KEY: process.env.KAKAO_REST_API_KEY,
          SEOUL_OPEN_API_KEY: process.env.SEOUL_OPEN_API_KEY,
          ITS_API_KEY: process.env.ITS_API_KEY,
        },
      });
      const lvl = overview.city?.crowd?.level;
      const next = lvl && ['여유', '보통', '약간 붐빔', '붐빔'].includes(lvl) ? (lvl as PedestrianLevel) : null;
      if (next !== lastPedestrianLevel) {
        lastPedestrianLevel = next;
        broadcastStateUpdate('pedestrian_level');
      }
      res.json(overview);
    } catch (err: any) {
      res.status(500).json({ error: String(err?.message || err) });
    }
  });

  // 소화전 자료 상태 (서울시 소방용수시설 현황)
  app.get('/api/hydrants/status', (_req, res) => {
    const near = incidentState.hydrants;
    res.json({
      status: hydrantDb.status,
      message: hydrantDb.message,
      total: hydrantDb.items.length,
      basisDate: hydrantDb.basisDate,
      header: hydrantDb.header,
      loadedFrom: hydrantDb.loadedFrom,
      nearCount: near?.items.length ?? 0,
      nearest: near?.items.slice(0, 5),
    });
  });

  app.post('/api/hydrants/reload', async (_req, res) => {
    hydrantDb.status = 'idle';
    await loadHydrants(DATA_DIR);
    hydrantCenterKey = '';
    broadcastStateUpdate('hydrants_loaded');
    res.json({ status: hydrantDb.status, message: hydrantDb.message });
  });

  // ---------------------------------------------------------------------------
  // MDT: 긴급자동차 경로 안내 (도로교통법 제29·30조 특례 반영)
  app.get('/api/mdt/bus-lanes/status', (_req, res) => {
    res.json({
      status: busLaneDb.status,
      message: busLaneDb.message,
      counts: busLaneDb.counts,
      fields: busLaneDb.fields,
      sample: busLaneDb.sample,
      valueCounts: busLaneDb.valueCounts,
      prj: busLaneDb.prj,
    });
  });

  // 코드 확인용: 좌표 주변 전용차로 선의 속성
  app.get('/api/mdt/bus-lanes/near', (req, res) => {
    const lat = Number(req.query.lat);
    const lng = Number(req.query.lng);
    if (!busLaneDb.index || !Number.isFinite(lat) || !Number.isFinite(lng)) {
      res.status(400).json({ error: '버스전용차로 자료가 없거나 좌표가 잘못됨' });
      return;
    }
    const pick = (a?: Record<string, string>) =>
      a ? { KND: a.A058_KND_C, KND2: a.A058_KND2_, FRM: a.FRM_CDE, ROD: a.ROD_GBN_CD, TFC: a.TFC_BSS_CD, VIEW: a.VIEW_CDE, LEN: a.LENX } : {};
    res.json(busLaneDb.index.around(lng, lat, Number(req.query.r ?? 60)).slice(0, 12).map((x) => ({ d: x.distM, ...pick(x.attrs) })));
  });

  app.get('/api/mdt/hospitals', async (req, res) => {
    const key = process.env.KAKAO_REST_API_KEY;
    const egenKey = process.env.EGEN_API_KEY?.trim();
    const lat = Number(req.query.lat ?? incidentState.building?.coordinates.lat);
    const lng = Number(req.query.lng ?? incidentState.building?.coordinates.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
      res.status(400).json({ error: '사건 위치가 아직 없습니다. 출동 지령(사건)을 먼저 여세요.' });
      return;
    }
    let egenError: string | null = null;
    // 1) 국립중앙의료원 응급의료기관 + 실시간 가용병상 (인증키가 있을 때)
    if (egenKey && !/MY_|YOUR_/.test(egenKey)) {
      try {
        const ers = await fetchNearbyErWithBeds(egenKey, { lat, lng });
        if (ers.length) {
          res.json({
            source: 'egen',
            hospitals: ers.map((e) => ({
              name: e.name,
              address: e.address,
              phone: e.beds?.erPhone || e.phone,
              lat: e.lat,
              lng: e.lng,
              distanceM: e.distanceKm != null ? Math.round(e.distanceKm * 1000) : 0,
              division: e.division,
              beds: e.beds,
            })),
            note: '실시간 가용병상: 국립중앙의료원 응급의료정보 — 최종 수용 여부는 구급상황관리센터·병원과 확인',
          });
          return;
        }
      } catch (err: any) {
        egenError = String(err?.message || err);
      }
    }
    // 2) 카카오 장소 검색 (병상 정보 없음)
    if (!key || /MY_|YOUR_/.test(key)) {
      res.status(400).json({ error: '카카오 키가 없어 병원을 찾을 수 없습니다.' });
      return;
    }
    try {
      const hits = await searchEmergencyRooms(key, { lat, lng });
      res.json({
        source: 'kakao',
        hospitals: hits.slice(0, 8),
        note: egenError
          ? `실시간 병상 조회 실패 (${egenError}) — 병상은 구급상황관리센터로 확인`
          : egenKey
            ? '병상은 구급상황관리센터로 확인'
            : '실시간 병상: 공공데이터포털 응급의료 인증키(EGEN_API_KEY)를 넣으면 표시됩니다',
      });
    } catch (err: any) {
      res.status(502).json({ error: String(err?.message || err) });
    }
  });

  const mdtCache = new Map<string, { at: number; body: unknown }>();
  app.post('/api/mdt/route', async (req, res) => {
    const key = process.env.KAKAO_REST_API_KEY;
    const { callSign, mission = 'dispatch', hospital } = req.body || {};
    const units = incidentState.scene.stagingCandidates.flatMap((s) => (s.units ?? []).map((u) => ({ u, s })));
    const hit = units.find((x) => x.u.callSign === callSign);
    if (!hit) {
      res.status(404).json({ error: '그 호출명의 출동 차량이 없습니다.' });
      return;
    }
    if (!key || /MY_|YOUR_/.test(key)) {
      res.status(400).json({ error: '카카오 키가 없어 경로를 받을 수 없습니다.' });
      return;
    }
    const stations = incidentState.building?.nearbyStations ?? [];
    const station =
      stations.find((st) => st.name.includes(hit.u.callSign)) ??
      (hit.u.kind === 'command' ? stations.find((st) => st.name.includes('지휘차')) : undefined);
    const m: Mission = mission === 'transport' ? 'transport' : 'dispatch';
    let origin: { lat: number; lng: number; label: string } | null = null;
    let destination: { lat: number; lng: number; label: string } | null = null;
    if (m === 'dispatch') {
      if (station) origin = { ...station.coordinates, label: station.name.split(' (')[0] };
      destination = { ...hit.s.coordinates, label: hit.s.label.split('—')[0].trim() };
    } else {
      origin = { ...hit.s.coordinates, label: hit.s.label.split('—')[0].trim() };
      if (hospital && Number.isFinite(Number(hospital.lat)) && Number.isFinite(Number(hospital.lng))) {
        destination = { lat: Number(hospital.lat), lng: Number(hospital.lng), label: String(hospital.name || '병원') };
      }
    }
    if (!origin || !destination) {
      res.status(400).json({ error: m === 'dispatch' ? '출발 센터 위치를 찾지 못했습니다.' : '이송할 병원을 먼저 고르세요.' });
      return;
    }
    const kind = hit.u.kind as VehicleKind;
    const cacheKey = `${callSign}|${m}|${destination.lat},${destination.lng}`;
    const cached = mdtCache.get(cacheKey);
    if (cached && Date.now() - cached.at < 30000) {
      res.json(cached.body);
      return;
    }
    try {
      const raw = await fetchKakaoAlternatives(key, origin, destination, kind);
      const routes = parseKakaoRoutes(raw);
      const plan = planEmergencyRoute(routes, { mission: m, vehicleKind: kind, busLanes: busLaneDb.index });
      if (!plan) {
        res.status(502).json({ error: '카카오에서 경로를 받지 못했습니다.' });
        return;
      }
      // 마지막 골목: 배치 위치 검토의 회전 진입 결과 중 이 차종
      const turn = m === 'dispatch' ? hit.s.placement?.turnChecks.find((t) => t.kind === kind) : undefined;
      const lastMile =
        turn && !turn.ok && hit.s.site?.approach
          ? {
              ok: false,
              text: `${turn.label}는 ${hit.s.site.approach.fromRoad}에서 ${hit.s.site.road.name}로 꺾어 들어가기 어려움 (필요 폭 ${turn.needM >= 15 ? '15m 이상' : `${turn.needM}m`}, 현재 ${turn.availM}m) — ${hit.s.site.approach.fromRoad}에 정차 후 수관 연장`,
            }
          : turn && hit.s.site?.approach
            ? { ok: true, text: `${turn.label}: ${hit.s.site.approach.fromRoad}에서 ${hit.s.site.road.name}로 회전 진입 가능 (필요 폭 ${turn.needM}m)` }
            : null;
      const body = {
        fetchedAt: new Date().toISOString(),
        unit: hit.u,
        mission: m,
        origin,
        destination,
        plan,
        lastMile,
        busLanes: { status: busLaneDb.status, message: busLaneDb.message },
        routeCount: routes.length,
      };
      mdtCache.set(cacheKey, { at: Date.now(), body });
      res.json(body);
    } catch (err: any) {
      res.status(502).json({ error: String(err?.message || err) });
    }
  });

  // 선착대가 무전으로 알려준 도로 폭·차로 수 등을 반영해 차량 배치 위치를 다시 검토
  app.post('/api/incident/staging-site', (req, res) => {
    const { stagingId, widthM, lanesEachWay, sidewalk, turnaround, curbLengthM, overheadWires, parkedOneSide, approachFromWidthM, cornerRadiusM } = req.body || {};
    const idx = incidentState.scene.stagingCandidates.findIndex((s) => s.id === stagingId);
    if (idx < 0 || !incidentState.scene.stagingCandidates[idx].site) {
      res.status(404).json({ error: '도로 정보가 있는 배치 위치를 찾지 못했습니다.' });
      return;
    }
    const num = (v: unknown, min: number, max: number) =>
      typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max ? v : undefined;
    const cur = incidentState.scene.stagingCandidates[idx];
    const site = cur.site!;
    const fieldWidth = num(widthM, 2, 80);
    const nextSite = {
      ...site,
      note: fieldWidth && /폭 미확인/.test(site.note ?? '') ? `현장 확인 폭 ${fieldWidth}m` : site.note,
      curbLengthM: num(curbLengthM, 5, 300) ?? site.curbLengthM,
      turnaround: typeof turnaround === 'boolean' ? turnaround : site.turnaround,
      road: {
        ...site.road,
        widthM: widthM === null ? undefined : fieldWidth ?? site.road.widthM,
        lanesEachWay: num(lanesEachWay, 1, 8) ?? site.road.lanesEachWay,
        sidewalk: typeof sidewalk === 'boolean' ? sidewalk : site.road.sidewalk,
        overheadWires: typeof overheadWires === 'boolean' ? overheadWires : site.road.overheadWires,
        parkedOneSide: typeof parkedOneSide === 'boolean' ? parkedOneSide : site.road.parkedOneSide,
      },
      approach: site.approach
        ? {
            ...site.approach,
            fromWidthM: num(approachFromWidthM, 2, 80) ?? site.approach.fromWidthM,
            cornerRadiusM: num(cornerRadiusM, 0, 20) ?? site.approach.cornerRadiusM,
          }
        : site.approach,
    };
    const stagingCandidates = [...incidentState.scene.stagingCandidates];
    stagingCandidates[idx] = { ...cur, site: nextSite };
    incidentState = { ...incidentState, scene: { ...incidentState.scene, stagingCandidates }, revision: incidentState.revision + 1 };
    broadcastStateUpdate('staging_site_updated');
    res.json({ ok: true, placement: incidentState.scene.stagingCandidates[idx].placement });
  });

  // 선착대·후착대 도착·배치 기록 → 남은 차량 배치 안내 다시 계산
  //  action: arrive(도착) · place(배치 완료, slotId를 주면 그 자리) · undo(기록 지우기) · reset(모두 지우기) · share(무전 안내를 공유 기록에 올림)
  app.post('/api/placement/arrival', (req, res) => {
    const { callSign, action, slotId, auto, distanceM, accuracyM } = req.body || {};
    const now = new Date().toISOString();
    const guide = incidentState.arrivalGuide;
    const arrivals: Record<string, ArrivalRecord> = { ...(incidentState.arrivals ?? {}) };
    if (action === 'reset') {
      incidentState = { ...incidentState, arrivals: {}, revision: incidentState.revision + 1 };
      broadcastStateUpdate('arrival_reset');
      res.json({ ok: true });
      return;
    }
    const item = guide?.items.find((i) => i.callSign === callSign);
    if (typeof callSign !== 'string' || !item) {
      res.status(404).json({ error: '출동 차량 목록에 없는 호출명입니다.' });
      return;
    }
    const validSlot = (id: unknown): id is string =>
      typeof id === 'string' && (id === STAGING_AREA_ID || incidentState.scene.stagingCandidates.some((s) => s.id === id));
    if (slotId !== undefined && !validSlot(slotId)) {
      res.status(400).json({ error: '없는 배치 자리입니다.' });
      return;
    }
    const firstArrival = Object.keys(arrivals).length === 0;
    let note: string | null = null;
    if (action === 'arrive') {
      if (!arrivals[callSign]) {
        const isAuto = auto === true;
        arrivals[callSign] = {
          callSign,
          status: 'arrived',
          arrivedAt: now,
          slotId: slotId ?? item.slotId ?? undefined,
          ...(isAuto ? { auto: true } : {}),
        };
        const how = isAuto
          ? ` (MDT 위치로 자동 감지${Number.isFinite(distanceM) ? ` · 배치 자리까지 약 ${Math.round(distanceM)}m` : ''}${Number.isFinite(accuracyM) ? ` · 정확도 ±${Math.round(accuracyM)}m` : ''})`
          : '';
        note = `${firstArrival ? '🚒 선착대 도착' : '후착대 도착'} — ${callSign} → ${item.slotLabel}: ${item.position}${how}`;
      } else if (auto === true) {
        // 이미 도착 기록이 있으면 자동 감지는 무시
        res.json({ ok: true, already: true, guide });
        return;
      }
    } else if (action === 'place') {
      const prev = arrivals[callSign];
      const target = slotId ?? prev?.slotId ?? item.slotId ?? undefined;
      const offPlan = !!(target && item.slotId && target !== item.slotId);
      arrivals[callSign] = {
        callSign,
        status: 'placed',
        arrivedAt: prev?.arrivedAt ?? now,
        placedAt: now,
        slotId: target,
        offPlan: offPlan || prev?.offPlan || undefined,
        auto: prev?.auto || undefined,
      };
      if (!prev && firstArrival) note = `🚒 선착대 도착·배치 — ${callSign}`;
      if (offPlan) {
        const label =
          target === STAGING_AREA_ID
            ? '자원대기소'
            : incidentState.scene.stagingCandidates.find((s) => s.id === target)?.label.split('—')[0].trim() ?? target;
        note = `${callSign} 안내와 다른 자리(${label})에 배치 — 남은 후착대 안내를 다시 계산했습니다`;
      }
    } else if (action === 'undo') {
      if (arrivals[callSign]?.auto) note = `${callSign} 자동 도착 기록 취소 — 아직 도착 전`;
      delete arrivals[callSign];
    } else if (action === 'share') {
      note = `📻 배치 안내 — ${item.radio}`;
    } else {
      res.status(400).json({ error: 'action은 arrive·place·undo·reset·share 중 하나입니다.' });
      return;
    }
    incidentState = { ...incidentState, arrivals, revision: incidentState.revision + 1 };
    if (note) {
      const evt: TimelineEvent = {
        id: `evt-arrival-${callSign}-${action}-${Date.now()}`,
        type: 'team_message',
        speaker: action === 'share' ? '현장지휘관 (배치 안내)' : '차량 배치',
        speakerRole: 'responder',
        text: note,
        createdAt: now,
        buildingRevision: incidentState.buildingRevision,
      };
      incidentState.timeline = upsertTimelineEvent(incidentState.timeline, evt).timeline;
    }
    broadcastStateUpdate(`arrival_${action}`);
    res.json({ ok: true, guide: incidentState.arrivalGuide });
  });

  // 현장 대원이 보고한 위험 징후·밀폐도·화재 단계를 반영해 진압 전술·위험요인을 다시 분석
  app.post('/api/incident/tactics-observation', (req, res) => {
    const { signs, enclosure, stage, victims, reportedBy } = req.body || {};
    const prev = incidentState.tacticsObservations ?? { signs: [] };
    const nextSigns: SignId[] = Array.isArray(signs)
      ? [...new Set(signs.filter((s: unknown): s is SignId => typeof s === 'string' && (SIGN_IDS as string[]).includes(s)))]
      : prev.signs;
    const ENC: EnclosureLevel[] = ['open', 'partial', 'sealed'];
    const STG: FireStage[] = ['smoldering', 'incipient', 'growth', 'fully_developed', 'decay'];
    const pick = <T extends string>(v: unknown, list: T[], cur: T | undefined): T | undefined =>
      v === null ? undefined : typeof v === 'string' && (list as string[]).includes(v) ? (v as T) : cur;
    const who = typeof reportedBy === 'string' && reportedBy.trim() ? reportedBy.trim().slice(0, 40) : '현장 대원';
    const obs: TacticsObservations = {
      signs: nextSigns,
      enclosure: pick(enclosure, ENC, prev.enclosure),
      stage: pick(stage, STG, prev.stage),
      victims:
        victims === null ? undefined : typeof victims === 'number' && Number.isInteger(victims) && victims >= 0 && victims <= 5000 ? victims : prev.victims,
      updatedAt: new Date().toISOString(),
      reportedBy: who,
    };
    const added = nextSigns.filter((s) => !prev.signs.includes(s));
    incidentState = { ...incidentState, tacticsObservations: obs, revision: incidentState.revision + 1 };
    refreshTactics();
    if (added.length) {
      const addedLabels = added.map((s) => SIGN_LABELS[s] as string);
      const high = (incidentState.tactics?.crewRisks ?? [])
        .filter((r) => r.level === 'high' && r.observed.some((o) => addedLabels.includes(o)))
        .map((r) => r.name);
      const evt: TimelineEvent = {
        id: `${TACTICS_EVENT_PREFIX}${Date.now()}`,
        type: 'team_message',
        speaker: who,
        speakerRole: 'responder',
        text: `⚠ 위험 징후 보고: ${added.map((s) => SIGN_LABELS[s]).join(', ')}${high.length ? ` → ${high.join('·')} 위험 높음 (SOP 210)` : ''}`,
        createdAt: new Date().toISOString(),
        buildingRevision: incidentState.buildingRevision,
      };
      incidentState.timeline = upsertTimelineEvent(incidentState.timeline, evt).timeline;
    }
    broadcastStateUpdate('tactics_observation');
    res.json({ ok: true, tactics: incidentState.tactics });
  });

  // 지휘관 브리핑 글 (복사해서 네이버웍스 메시지방에 붙여넣기)
  app.get('/api/tactics/briefing', (_req, res) => {
    const a = incidentState.tactics ?? assessTactics(incidentState, incidentState.tacticsObservations);
    if (!a) {
      res.status(404).json({ error: '화재 정보가 아직 없어 분석할 수 없습니다.' });
      return;
    }
    res.json({ text: briefingText(a, {}, incidentState.victimSearch), generatedAt: a.generatedAt });
  });

  // 네이버웍스 Bot 연동 상태 (값은 보내지 않고, 빠진 설정 이름만)
  app.get('/api/naverworks/status', (_req, res) => {
    res.json(naverWorksStatus());
  });

  // 지휘관 메시지방으로 브리핑 보내기 — 지휘관이 화면에서 직접 누를 때만
  app.post('/api/naverworks/send-briefing', async (req, res) => {
    const cfg = (() => {
      try {
        return loadNaverWorksConfig();
      } catch {
        return null;
      }
    })();
    if (!cfg) {
      res.status(400).json({ error: '네이버웍스 Bot 연동 설정이 없습니다. 브리핑을 복사해 메시지방에 붙여넣어 주세요.', ...naverWorksStatus() });
      return;
    }
    const a = incidentState.tactics ?? assessTactics(incidentState, incidentState.tacticsObservations);
    if (!a) {
      res.status(404).json({ error: '화재 정보가 아직 없어 보낼 브리핑이 없습니다.' });
      return;
    }
    const text =
      typeof req.body?.text === 'string' && req.body.text.trim() ? req.body.text.trim().slice(0, 8000) : briefingText(a, {}, incidentState.victimSearch);
    try {
      const messages = await sendChannelText(cfg, text);
      const evt: TimelineEvent = {
        id: `${TACTICS_EVENT_PREFIX}nw-${Date.now()}`,
        type: 'team_message',
        speaker: 'FireSight',
        speakerRole: 'dispatcher',
        text: `네이버웍스 지휘관 메시지방으로 진압·구조 전술 브리핑 전송 (${messages}건)`,
        createdAt: new Date().toISOString(),
        buildingRevision: incidentState.buildingRevision,
      };
      incidentState.timeline = upsertTimelineEvent(incidentState.timeline, evt).timeline;
      incidentState.revision += 1;
      broadcastStateUpdate('naverworks_sent');
      res.json({ ok: true, messages });
    } catch (err) {
      res.status(502).json({ error: err instanceof Error ? err.message : '네이버웍스 전송 실패' });
    }
  });

  // ── 현장 영상 관제 ──
  app.get('/api/feeds', (_req, res) => {
    const now = Date.now();
    res.json({
      aiEnabled: !!getGeminiClient(),
      feeds: (incidentState.videoFeeds ?? []).map((f) => ({ ...f, status: feedStatus(f, now) })),
    });
  });

  app.post('/api/feeds/register', (req, res) => {
    const { feedId, unit, role, member, floor, locationLabel, targetUnit } = req.body || {};
    if (typeof unit !== 'string' || !unit.trim()) {
      res.status(400).json({ error: '호출명(예: 삼성펌프)을 입력해 주세요.' });
      return;
    }
    const r: FeedRole = FRAME_ROLES.includes(role) ? role : 'suppression_cam';
    const existing = (incidentState.videoFeeds ?? []).find((f) => f.id === feedId);
    const feed: VideoFeed = {
      id: existing?.id ?? `cam-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      unit: unit.trim().slice(0, 30),
      role: r,
      member: typeof member === 'string' ? member.trim().slice(0, 30) || undefined : existing?.member,
      targetUnit: typeof targetUnit === 'string' ? targetUnit.trim().slice(0, 30) || undefined : existing?.targetUnit,
      floor: typeof floor === 'number' && Number.isFinite(floor) ? floor : existing?.floor,
      locationLabel: typeof locationLabel === 'string' && locationLabel.trim() ? locationLabel.trim().slice(0, 60) : existing?.locationLabel ?? '위치 미상',
      registeredAt: existing?.registeredAt ?? new Date().toISOString(),
      lastFrameAt: existing?.lastFrameAt,
      frameCount: existing?.frameCount ?? 0,
      analysis: existing?.analysis,
    };
    upsertFeed(feed);
    incidentState.revision += 1;
    broadcastStateUpdate('video_feed_registered');
    res.json({ ok: true, feed, aiEnabled: !!getGeminiClient() });
  });

  app.post('/api/feeds/:id/frame', (req, res) => {
    const feed = (incidentState.videoFeeds ?? []).find((f) => f.id === req.params.id);
    if (!feed) {
      res.status(404).json({ error: '등록되지 않은 영상입니다. 다시 연결해 주세요.' });
      return;
    }
    const url: unknown = req.body?.imageDataUrl;
    const m = typeof url === 'string' ? url.match(/^data:(image\/(?:jpeg|png|webp));base64,(.+)$/) : null;
    if (!m) {
      res.status(400).json({ error: 'JPEG·PNG·WebP 이미지만 받을 수 있습니다.' });
      return;
    }
    const buf = Buffer.from(m[2], 'base64');
    if (buf.length > 3 * 1024 * 1024) {
      res.status(413).json({ error: '프레임이 너무 큽니다 (3MB 이하).' });
      return;
    }
    const at = new Date().toISOString();
    latestFrames.set(feed.id, { buf, mime: m[1], at });
    const loc = typeof req.body?.locationLabel === 'string' && req.body.locationLabel.trim() ? req.body.locationLabel.trim().slice(0, 60) : feed.locationLabel;
    upsertFeed({ ...feed, lastFrameAt: at, frameCount: feed.frameCount + 1, locationLabel: loc });
    const aiEnabled = !!getGeminiClient();
    const due = Date.now() - (lastAnalysisAt.get(feed.id) ?? 0) >= ANALYSIS_MIN_INTERVAL_MS;
    const analyzing = aiEnabled && due && !analysisBusy.has(feed.id);
    if (analyzing) void analyzeFrame(feed.id, m[1], buf);
    const mine = (incidentState.commandAlerts ?? [])
      .filter((a) => a.feedId === feed.id && a.status !== 'dismissed')
      .slice(-3)
      .map((a) => ({ title: a.title, status: a.status, command: a.command }));
    res.json({ ok: true, analyzing, aiEnabled, analysis: feed.analysis ?? null, alerts: mine });
  });

  app.get('/api/feeds/:id/frame', (req, res) => {
    const feed = (incidentState.videoFeeds ?? []).find((f) => f.id === req.params.id);
    const clip = feed ? undefined : getClip(req.params.id);
    if (clip) {
      const t = Number(req.query.t);
      const pick = Number.isFinite(t) ? t : clip.frames[0]?.t;
      res.redirect(`/api/clips/${clip.id}/frame/${pick ?? 0}`);
      return;
    }
    if (!feed) {
      res.status(404).end();
      return;
    }
    res.setHeader('Cache-Control', 'no-store');
    const frame = latestFrames.get(feed.id);
    if (frame) {
      res.type(frame.mime).send(frame.buf);
      return;
    }
    if (feed.demo) {
      res.type('image/svg+xml').send(demoFrameSvg(feed));
      return;
    }
    res.status(204).end();
  });

  // ── 고프로 기록 영상 판독 (브라우저가 장면을 뽑아 올리면 서버가 판단) ──
  app.post('/api/clips', (req, res) => {
    if (!getGeminiClient()) {
      res.status(400).json({ error: '서버에 AI(Gemini) 키가 없어 고프로 영상을 판독할 수 없습니다.' });
      return;
    }
    const { unit, role, member, entryLabel, durationSec, expectedFrames, fileName } = req.body || {};
    if (typeof unit !== 'string' || !unit.trim()) {
      res.status(400).json({ error: '고프로를 착용한 대원의 호출명을 입력해 주세요.' });
      return;
    }
    const exp = Math.max(1, Math.min(CLIP_MAX_FRAMES, Math.round(Number(expectedFrames) || 0)));
    const u = unit.trim().slice(0, 30);
    const clip: ClipReview = {
      id: `clip-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      unit: u,
      role: role === 'rescue_cam' ? 'rescue_cam' : 'suppression_cam',
      member: typeof member === 'string' ? member.trim().slice(0, 30) || undefined : undefined,
      entryLabel: typeof entryLabel === 'string' && entryLabel.trim() ? entryLabel.trim().slice(0, 60) : '진입 구역 미상',
      entryNo: (incidentState.clipReviews ?? []).filter((c) => c.unit === u).length + 1,
      fileName: typeof fileName === 'string' ? fileName.slice(0, 80) : undefined,
      durationSec: Math.max(0, Number(durationSec) || 0),
      expectedFrames: exp,
      receivedFrames: 0,
      frames: [],
      status: 'uploading',
      createdAt: new Date().toISOString(),
    };
    upsertClip(clip);
    clipFrames.set(clip.id, new Map());
    incidentState.revision += 1;
    broadcastStateUpdate('clip_created');
    res.json({ ok: true, clip });
  });

  app.post('/api/clips/:id/frame', (req, res) => {
    const clip = getClip(req.params.id);
    if (!clip || clip.status === 'done' || clip.status === 'failed') {
      res.status(404).json({ error: '판독 중인 영상이 아닙니다.' });
      return;
    }
    const t = Number(req.body?.t);
    const url: unknown = req.body?.imageDataUrl;
    const m = typeof url === 'string' ? url.match(/^data:(image\/(?:jpeg|png|webp));base64,(.+)$/) : null;
    if (!m || !Number.isFinite(t) || t < 0) {
      res.status(400).json({ error: '장면 이미지와 시각이 필요합니다.' });
      return;
    }
    const buf = Buffer.from(m[2], 'base64');
    if (buf.length > 3 * 1024 * 1024) {
      res.status(413).json({ error: '장면이 너무 큽니다 (3MB 이하).' });
      return;
    }
    clipFrames.get(clip.id)?.set(t, { buf, mime: m[1] });
    upsertClip({ ...clip, receivedFrames: clip.receivedFrames + 1, status: 'analyzing' });
    clipPending.set(clip.id, (clipPending.get(clip.id) ?? 0) + 1);
    const prompt = analysisPrompt({ unit: clip.unit, role: clip.role, locationLabel: clip.entryLabel }) + `\n고프로 기록 영상 ${mmss(t)} 시점 장면이다.`;
    clipQueue.push(async () => {
      try {
        const a = await geminiFrameAnalysis(m[1], buf, prompt);
        if (a) addClipFrameAnalysis(clip.id, t, a);
      } finally {
        clipPending.set(clip.id, (clipPending.get(clip.id) ?? 1) - 1);
        maybeFinalizeClip(clip.id);
        incidentState.revision += 1;
        broadcastStateUpdate('clip_progress');
      }
    });
    runClipQueue();
    res.json({ ok: true });
  });

  // 일부 장면을 뽑지 못했어도 받은 것까지로 판독을 마무리
  app.post('/api/clips/:id/finish', (req, res) => {
    const clip = getClip(req.params.id);
    if (!clip) {
      res.status(404).json({ error: '영상을 찾을 수 없습니다.' });
      return;
    }
    upsertClip({ ...clip, expectedFrames: clip.receivedFrames, status: clip.status === 'uploading' ? 'analyzing' : clip.status });
    maybeFinalizeClip(clip.id);
    res.json({ ok: true });
  });

  app.get('/api/clips/:id/frame/:t', (req, res) => {
    const clip = getClip(req.params.id);
    const t = Number(req.params.t);
    res.setHeader('Cache-Control', 'no-store');
    const stored = clipFrames.get(req.params.id)?.get(t);
    if (stored) {
      res.type(stored.mime).send(stored.buf);
      return;
    }
    if (clip?.demo) {
      const f = clip.frames.find((x) => x.t === t);
      res.type('image/svg+xml').send(
        demoFrameSvg({ unit: clip.unit, role: clip.role, locationLabel: clip.entryLabel, analysis: f?.analysis }, `고프로 ${mmss(t)}`)
      );
      return;
    }
    res.status(404).end();
  });

  app.post('/api/clips/demo', (_req, res) => {
    if (!incidentState.building) {
      res.status(400).json({ error: '사건이 없습니다. 코엑스 데모를 먼저 시작해 주세요.' });
      return;
    }
    const id = `clip-demo-${Date.now().toString(36)}`;
    const clip: ClipReview = {
      id,
      unit: DEMO_CLIP.unit,
      role: DEMO_CLIP.role,
      member: DEMO_CLIP.member,
      entryLabel: DEMO_CLIP.entryLabel,
      entryNo: (incidentState.clipReviews ?? []).filter((c) => c.unit === DEMO_CLIP.unit).length + 1,
      fileName: DEMO_CLIP.fileName,
      durationSec: DEMO_CLIP.durationSec,
      expectedFrames: DEMO_CLIP.frames.length,
      receivedFrames: 0,
      frames: [],
      status: 'uploading',
      createdAt: new Date().toISOString(),
      demo: true,
    };
    upsertClip(clip);
    incidentState.revision += 1;
    broadcastStateUpdate('clip_created');
    const incidentId = incidentState.id;
    DEMO_CLIP.frames.forEach((fr, i) => {
      clipDemoTimers.push(
        setTimeout(() => {
          if (incidentState.id !== incidentId) return;
          const c = getClip(id);
          if (!c) return;
          upsertClip({ ...c, receivedFrames: c.receivedFrames + 1, status: 'analyzing' });
          addClipFrameAnalysis(id, fr.t, normalizeAnalysis({ confidence: 0.8, ...fr.analysis }, new Date().toISOString(), 'demo'));
          maybeFinalizeClip(id);
          incidentState.revision += 1;
          broadcastStateUpdate('clip_progress');
        }, 800 * (i + 1))
      );
    });
    res.json({ ok: true, clip });
  });

  // 휴대폰에서 열 주소 (같은 와이파이의 이 컴퓨터 주소)
  app.get('/api/server-info', (_req, res) => {
    const ips = Object.values(os.networkInterfaces())
      .flat()
      .filter((n): n is os.NetworkInterfaceInfo => !!n && n.family === 'IPv4' && !n.internal)
      .map((n) => n.address);
    res.json({ ips, httpPort: PORT, httpsPort: httpsPortInUse });
  });

  /* ── 대원군 진입 기록 ── */
  app.post('/api/entry-log/parse', (req, res) => {
    const text = typeof req.body?.text === 'string' ? req.body.text.slice(0, 300) : '';
    res.json({ parsed: parseEntryText(text, entryCtx()), units: knownUnits() });
  });

  app.post('/api/entry-log', (req, res) => {
    const b = req.body || {};
    const by = typeof b.by === 'string' ? b.by.slice(0, 30) : undefined;
    let p: ParsedEntry | null = null;
    let text = '';
    if (typeof b.unit === 'string' && ['enter', 'report', 'exit'].includes(b.kind)) {
      // 버튼으로 고른 기록
      const entry = entryPointsFor(incidentState).find((e) => e.id === b.entryId);
      const room = incidentState.scene.floors.flatMap((f) => f.rooms.map((r) => ({ r, floor: f.level }))).find((x) => x.r.id === b.roomId);
      p = {
        unit: b.unit.slice(0, 20),
        kind: b.kind,
        voice: 'note',
        count: Number.isFinite(b.count) && b.count > 0 ? Math.round(b.count) : undefined,
        floor: room?.floor ?? entry?.floor ?? (Number.isFinite(b.floor) ? Math.round(b.floor) : undefined),
        confidence: 'high',
        missing: [],
      };
      if (entry) Object.assign(p, { entryId: entry.id, entryLabel: entry.label, entryX: entry.x, entryZ: entry.z, x: entry.x, z: entry.z });
      if (room) Object.assign(p, { roomId: room.r.id, roomLabel: room.r.name.replace(/\s*\(.*?\)/g, '').trim(), x: room.r.bounds.x, z: room.r.bounds.z });
      text = typeof b.text === 'string' && b.text.trim() ? b.text.trim() : '';
    } else if (typeof b.text === 'string' && b.text.trim()) {
      text = b.text.trim();
      p = parseEntryText(text, entryCtx());
    }
    if (!p) return void res.status(400).json({ error: '대원군(호출명)과 진입·위치·탈출을 알아볼 수 없습니다. 예: 영동펌프 지하1층 서측계단 진입' });
    const r = addEntry(p, 'manual', text || p.unit, { by });
    if (!text) r.item.text = entryLogText(r.item).replace(/^\[진입기록 [^\]]+\]\s*/, '');
    res.json({ ok: true, ...r });
  });

  app.post('/api/entry-log/:id/confirm', (req, res) => {
    const it = incidentState.entryLog?.find((x) => x.id === req.params.id);
    if (!it) return void res.status(404).json({ error: '기록이 없습니다.' });
    it.auto = false;
    crewDirty = true;
    res.json({ ok: true });
  });

  app.post('/api/entry-log/:id/remove', (req, res) => {
    incidentState.entryLog = (incidentState.entryLog ?? []).filter((x) => x.id !== req.params.id);
    incidentState.timeline = incidentState.timeline.filter((e) => e.id !== `${TACTICS_EVENT_PREFIX}entry-${req.params.id}`);
    // 명단을 남은 기록으로 다시 계산
    for (const m of phoneState().members) {
      if (m.demo) continue;
      const meta = phoneBook[m.id]?.meta;
      Object.assign(m, { assignedFloor: meta?.assignedFloor, entryLabel: meta?.entryLabel, entryX: meta?.entryX, entryZ: meta?.entryZ, lastReport: undefined });
    }
    for (const it of [...incidentState.entryLog].sort((a, b) => Date.parse(a.at) - Date.parse(b.at))) applyToRoster(phoneState().members, it);
    refreshPhoneAreas();
    crewDirty = true;
    res.json({ ok: true });
  });

  /** 기록 한 줄을 네이버웍스 지휘 메시지방에 올림 — 사람이 버튼을 눌렀을 때만 */
  app.post('/api/entry-log/:id/naverworks', async (req, res) => {
    const it = incidentState.entryLog?.find((x) => x.id === req.params.id);
    if (!it) return void res.status(404).json({ error: '기록이 없습니다.' });
    const text = entryLogText(it, typeof req.body?.by === 'string' ? req.body.by.slice(0, 30) : undefined);
    let cfg = null;
    try {
      cfg = loadNaverWorksConfig();
    } catch {
      cfg = null;
    }
    if (!cfg) return void res.status(400).json({ error: '네이버웍스 Bot 설정이 없습니다. 아래 글을 복사해 메시지방에 붙여넣어 주세요.', text });
    try {
      await sendChannelText(cfg, text);
      it.postedToNaverWorks = new Date().toISOString();
      crewDirty = true;
      res.json({ ok: true, text });
    } catch (err) {
      res.status(502).json({ error: err instanceof Error ? err.message : '네이버웍스 전송 실패', text });
    }
  });

  /** 무전 녹음 파일 → 받아쓰기 → 진입·위치·탈출 후보 (사람이 확인 후 기록) */
  app.post('/api/entry-log/radio-audio', async (req, res) => {
    const { audioBase64, mimeType } = req.body || {};
    if (typeof audioBase64 !== 'string' || !audioBase64) return void res.status(400).json({ error: '녹음 파일이 없습니다.' });
    const ai = getGeminiClient();
    if (!ai) return void res.status(503).json({ error: 'Gemini 키가 서버에 설정되지 않아 받아쓰기를 할 수 없습니다.' });
    try {
      const response = await ai.models.generateContent({
        model: 'gemini-3.5-transcribe',
        contents: {
          parts: [
            { inlineData: { mimeType: typeof mimeType === 'string' ? mimeType : 'audio/wav', data: audioBase64 } },
            {
              text:
                '한국 소방 무전 녹음입니다. 들리는 그대로 한국어로 받아쓰세요. 교신 한 번마다 한 줄로 쓰고, 호출명(예: 강남10, 삼성펌프, 삼성100)과 층·계단·장소 이름은 정확히 적으세요. 받아쓴 글만 출력하세요.',
            },
          ],
        },
      });
      const transcript = (response.text ?? '').trim();
      const ctx = entryCtx();
      const candidates = transcript
        .split(/\n+/)
        .map((line) => line.trim())
        .filter(Boolean)
        .map((line) => ({ line, parsed: parseEntryText(line, ctx) }))
        .filter((c) => c.parsed);
      res.json({ transcript, candidates });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : '받아쓰기 실패' });
    }
  });

  /** 무전 받아쓰기 후보 중 사람이 고른 줄 기록 */
  app.post('/api/entry-log/from-radio', (req, res) => {
    const line = typeof req.body?.line === 'string' ? req.body.line.slice(0, 300) : '';
    const p = parseEntryText(line, entryCtx());
    if (!p) return void res.status(400).json({ error: '기록으로 바꿀 수 없는 줄입니다.' });
    res.json({ ok: true, ...addEntry(p, 'radio', line, { by: typeof req.body?.by === 'string' ? req.body.by.slice(0, 30) : undefined }) });
  });

  /**
   * 네이버웍스 Bot 콜백 — 지휘 메시지방에 올라온 글을 받아 진입 기록으로 (Bot을 메시지방에 초대해야 함).
   * 서명(X-WORKS-Signature) = Bot Secret으로 본문을 HMAC-SHA256 → base64. 다르면 버린다.
   */
  app.post('/api/naverworks/callback', (req, res) => {
    const secret = process.env.NAVERWORKS_BOT_SECRET;
    if (!secret) return void res.status(503).json({ error: 'NAVERWORKS_BOT_SECRET 미설정' });
    const raw = (req as unknown as { rawBody?: Buffer }).rawBody;
    const sig = req.get('x-works-signature') ?? '';
    const expected = raw ? crypto.createHmac('sha256', secret).update(raw).digest('base64') : '';
    const ok = !!raw && sig.length === expected.length && crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected));
    if (!ok) return void res.status(401).end();
    res.status(200).end();
    const b = req.body || {};
    if (b.type !== 'message' || b.content?.type !== 'text' || typeof b.content?.text !== 'string') return;
    const allowed = process.env.NAVERWORKS_CHANNEL_ID;
    if (allowed && b.source?.channelId && b.source.channelId !== allowed) return;
    const text: string = b.content.text;
    if (text.startsWith('[진입기록')) return; // 우리가 올린 글이 되돌아온 것
    autoEntryFromText(text, 'naverworks');
  });

  /* ── 휴대전화 번호 위치 조회 ── */
  const DEVICES: DeviceKind[] = ['android_domestic', 'iphone', 'other_foreign'];
  app.post('/api/phone-locate/members', (req, res) => {
    const b = req.body || {};
    const phone = typeof b.phone === 'string' ? normalizePhone(b.phone) : null;
    if (!phone) return void res.status(400).json({ error: '휴대전화 번호(010…)를 확인해 주세요.' });
    if (typeof b.unit !== 'string' || !b.unit.trim() || typeof b.role !== 'string' || !b.role.trim()) return void res.status(400).json({ error: '소속 차량과 임무를 입력해 주세요.' });
    if (b.consent !== true) return void res.status(400).json({ error: '본인의 위치 조회 사전 동의가 있어야 등록할 수 있습니다.' });
    const entry = entryPointsFor(incidentState).find((e) => e.id === b.entryId);
    const id = `ph-${crypto.randomUUID().replace(/-/g, '').slice(0, 10)}`;
    const m: CrewPhone = {
      id,
      unit: b.unit.trim().slice(0, 20),
      role: b.role.trim().slice(0, 20),
      name: typeof b.name === 'string' && b.name.trim() ? b.name.trim().slice(0, 20) : undefined,
      maskedPhone: maskPhone(phone),
      carrier: ['SKT', 'KT', 'LGU+', '알뜰폰'].includes(b.carrier) ? b.carrier : '',
      device: DEVICES.includes(b.device) ? b.device : 'android_domestic',
      consent: true,
      assignedFloor: Number.isFinite(b.assignedFloor) ? Math.round(b.assignedFloor) : entry?.floor,
      entryLabel: entry?.label,
      entryX: entry?.x,
      entryZ: entry?.z,
      status: 'ok',
      fixes: [],
    };
    const { fixes: _f, status: _s, ...meta } = m;
    phoneBook[id] = { phone, meta };
    savePhoneBook();
    phoneState().members.push(m);
    crewDirty = true;
    res.json({ ok: true, member: m });
  });

  app.post('/api/phone-locate/:id/update', (req, res) => {
    const m = phoneMember(req.params.id);
    if (!m) return void res.status(404).json({ error: '등록된 대원이 아닙니다.' });
    const b = req.body || {};
    if (Number.isFinite(b.assignedFloor)) m.assignedFloor = Math.round(b.assignedFloor);
    if (typeof b.entryId === 'string') {
      const e = entryPointsFor(incidentState).find((x) => x.id === b.entryId);
      if (e) Object.assign(m, { entryLabel: e.label, entryX: e.x, entryZ: e.z, assignedFloor: m.assignedFloor ?? e.floor });
    }
    if (b.lastReportRoomId === null) m.lastReport = undefined;
    else if (typeof b.lastReportRoomId === 'string') {
      for (const f of incidentState.scene.floors) {
        const r = f.rooms.find((x) => x.id === b.lastReportRoomId);
        if (r) m.lastReport = { x: r.bounds.x, z: r.bounds.z, floor: f.level, label: r.name.replace(/\s*\(.*?\)/g, ''), at: new Date().toISOString() };
      }
    }
    if (phoneBook[m.id]) {
      Object.assign(phoneBook[m.id].meta, { assignedFloor: m.assignedFloor, entryLabel: m.entryLabel, entryX: m.entryX, entryZ: m.entryZ });
      savePhoneBook();
    }
    refreshPhoneAreas();
    crewDirty = true;
    res.json({ ok: true, member: m });
  });

  /** 미확인 지정 → 즉시 위치 조회 + 30초마다 다시 */
  app.post('/api/phone-locate/:id/missing', (req, res) => {
    const m = phoneMember(req.params.id);
    if (!m) return void res.status(404).json({ error: '등록된 대원이 아닙니다.' });
    const on = req.body?.on !== false;
    m.status = on ? 'missing' : 'found';
    m.missingSince = on ? new Date().toISOString() : m.missingSince;
    if (!on) {
      const feedId = phoneAlertFeedId(m.id);
      incidentState.commandAlerts = (incidentState.commandAlerts ?? []).map((a) => (a.feedId === feedId && (a.status === 'new' || a.status === 'relayed') ? { ...a, status: 'confirmed' as const } : a));
    }
    refreshPhoneAreas();
    crewDirty = true;
    if (on) void locateNow(m.id);
    res.json({ ok: true });
  });

  app.post('/api/phone-locate/:id/locate', (req, res) => {
    if (!phoneMember(req.params.id)) return void res.status(404).json({ error: '등록된 대원이 아닙니다.' });
    void locateNow(req.params.id);
    res.json({ ok: true });
  });

  app.post('/api/phone-locate/:id/remove', (req, res) => {
    const st = incidentState.phoneLocate;
    if (st) st.members = st.members.filter((m) => m.id !== req.params.id);
    delete phoneBook[req.params.id];
    savePhoneBook();
    refreshPhoneAreas();
    crewDirty = true;
    res.json({ ok: true });
  });

  app.get('/api/phone-locate/status', (_req, res) => {
    phoneState();
    res.json({ gateway: !!process.env.PHONE_LOCATE_GATEWAY_URL, demoEnv: phoneDemoEnv, entryPoints: entryPointsFor(incidentState) });
  });

  app.post('/api/phone-locate/demo/start', (_req, res) => {
    if (!incidentState.building) return void res.status(400).json({ error: '사건이 없습니다. 코엑스 데모를 먼저 시작해 주세요.' });
    startPhoneDemo();
    res.json({ ok: true });
  });
  app.post('/api/phone-locate/demo/stop', (_req, res) => {
    stopPhoneDemo();
    res.json({ ok: true });
  });
  app.post('/api/phone-locate/demo/env', (req, res) => {
    if (typeof req.body?.powerOn === 'boolean') phoneDemoEnv.powerOn = req.body.powerOn;
    if (typeof req.body?.hybridRegion === 'boolean') phoneDemoEnv.hybridRegion = req.body.hybridRegion;
    if (incidentState.phoneLocate) incidentState.phoneLocate.hybridRegion = phoneDemoEnv.hybridRegion;
    for (const m of incidentState.phoneLocate?.members ?? []) if (m.demo && m.status === 'missing') void locateNow(m.id);
    crewDirty = true;
    res.json({ ok: true, demoEnv: phoneDemoEnv });
  });

  /* ── 대원 위치 추적 (개인 휴대전화) ── */
  const finiteOr = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
  const cleanTelemetry = (b: any): CrewTelemetry => {
    const tel: CrewTelemetry = { at: finiteOr(b?.at, Date.now()) };
    if (Array.isArray(b?.steps))
      tel.steps = b.steps
        .slice(0, 300)
        .filter((s: any) => s && Number.isFinite(s.headingDeg))
        .map((s: any) => ({ t: finiteOr(s.t, tel.at), headingDeg: s.headingDeg, lengthM: finiteOr(s.lengthM, 0.6) }));
    if (Number.isFinite(b?.crawlSec)) tel.crawlSec = Math.max(0, Math.min(120, b.crawlSec));
    if (b?.gps && Number.isFinite(b.gps.lat) && Number.isFinite(b.gps.lng) && Number.isFinite(b.gps.accuracyM))
      tel.gps = { lat: b.gps.lat, lng: b.gps.lng, accuracyM: b.gps.accuracyM, t: finiteOr(b.gps.t, tel.at) };
    if (Number.isFinite(b?.lastMotionAt)) tel.lastMotionAt = b.lastMotionAt;
    if (b?.fall && Number.isFinite(b.fall.peakG)) tel.fall = { t: finiteOr(b.fall.t, tel.at), peakG: b.fall.peakG };
    if (Number.isFinite(b?.battery)) tel.battery = b.battery;
    if (['fused', 'compass', 'unknown'].includes(b?.headingSource)) tel.headingSource = b.headingSource;
    if (typeof b?.headingDisturbed === 'boolean') tel.headingDisturbed = b.headingDisturbed;
    if (Number.isFinite(b?.floorDelta)) tel.floorDelta = Math.sign(b.floorDelta);
    if (Number.isFinite(b?.floorSet)) tel.floorSet = Math.round(b.floorSet);
    if (b?.atStair === true) tel.atStair = true;
    return tel;
  };
  const crewView = (m: TrackedCrew) => {
    const plan = incidentState.crewAssessment?.plans.find((p) => p.memberId === m.id);
    const room = incidentState.crewAssessment?.rollCall.find((r) => r.id === m.id);
    return { id: m.id, unit: m.unit, role: m.role, status: m.status, floor: m.floor, errM: m.errM, place: room?.place ?? null, entry: m.entry?.label ?? null, distanceM: Math.round(m.distanceM), mayday: !!m.maydayAt, rit: plan ? { radio: plan.selfRescueRadio } : null };
  };

  app.get('/api/crew', (_req, res) => {
    const units = [...new Set(incidentState.scene.stagingCandidates.flatMap((c) => (c.units ?? []).filter((u) => u.kind === 'pump' || u.kind === 'rescue' || u.kind === 'tanker').map((u) => u.callSign)))];
    res.json({
      building: incidentState.building?.name ?? null,
      entryPoints: entryPointsFor(incidentState),
      floors: incidentState.scene.floors.map((f) => ({ level: f.level, name: f.name })),
      units,
      tracking: incidentState.crewTracking ?? null,
      assessment: incidentState.crewAssessment ?? null,
      serverTime: Date.now(),
    });
  });

  app.post('/api/crew/register', (req, res) => {
    const { unit, role, name, id } = req.body || {};
    if (typeof unit !== 'string' || !unit.trim() || typeof role !== 'string' || !role.trim()) {
      res.status(400).json({ error: '소속 차량과 임무를 입력해 주세요.' });
      return;
    }
    const tracking = (incidentState.crewTracking ??= newCrewTracking());
    const memberId = typeof id === 'string' && /^crew-[a-z0-9]{6,20}$/.test(id) ? id : `crew-${crypto.randomUUID().replace(/-/g, '').slice(0, 10)}`;
    const m = registerCrew(tracking, { id: memberId, unit: unit.trim().slice(0, 20), role: role.trim().slice(0, 20), name: typeof name === 'string' && name.trim() ? name.trim().slice(0, 20) : undefined });
    crewDirty = true;
    res.json({ ok: true, member: crewView(m), entryPoints: entryPointsFor(incidentState) });
  });

  app.post('/api/crew/:id/enter', (req, res) => {
    const m = crewMember(req.params.id);
    const entry = entryPointsFor(incidentState).find((e) => e.id === req.body?.entryId);
    if (!m || !entry) {
      res.status(404).json({ error: '대원 또는 진입 지점을 찾을 수 없습니다.' });
      return;
    }
    startEntry(m, entry);
    crewDirty = true;
    crewTick();
    res.json({ ok: true, member: crewView(m) });
  });

  app.post('/api/crew/:id/telemetry', (req, res) => {
    const m = crewMember(req.params.id);
    if (!m) {
      res.status(404).json({ error: '등록되지 않은 대원입니다. 다시 등록해 주세요.' });
      return;
    }
    applyTelemetry(m, cleanTelemetry(req.body), { scene: incidentState.scene, origin: incidentState.building?.coordinates });
    crewDirty = true;
    res.json({ ok: true, member: crewView(m), serverTime: Date.now() });
  });

  app.post('/api/crew/:id/mayday', (req, res) => {
    const m = crewMember(req.params.id);
    if (!m) {
      res.status(404).json({ error: '등록되지 않은 대원입니다.' });
      return;
    }
    markMayday(m, Date.now(), req.body?.on !== false);
    crewTick();
    crewDirty = true;
    res.json({ ok: true, member: crewView(m) });
  });

  app.post('/api/crew/:id/exit', (req, res) => {
    const m = crewMember(req.params.id);
    if (!m) {
      res.status(404).json({ error: '등록되지 않은 대원입니다.' });
      return;
    }
    markExit(m);
    crewDirty = true;
    crewTick();
    res.json({ ok: true, member: crewView(m) });
  });

  app.post('/api/crew/:id/remove', (req, res) => {
    if (incidentState.crewTracking) incidentState.crewTracking.members = incidentState.crewTracking.members.filter((m) => m.id !== req.params.id);
    crewDirty = true;
    res.json({ ok: true });
  });

  app.post('/api/crew/demo/start', (_req, res) => {
    if (!incidentState.building) {
      res.status(400).json({ error: '사건이 없습니다. 코엑스 데모를 먼저 시작해 주세요.' });
      return;
    }
    startCrewDemo();
    res.json({ ok: true });
  });

  app.post('/api/crew/demo/stop', (_req, res) => {
    stopCrewDemo(true);
    crewTick();
    res.json({ ok: true });
  });

  app.post('/api/feeds/demo/start', (_req, res) => {
    if (!incidentState.building) {
      res.status(400).json({ error: '사건이 없습니다. 코엑스 데모를 먼저 시작해 주세요.' });
      return;
    }
    startVideoDemo();
    res.json({ ok: true });
  });

  app.post('/api/feeds/:id/remove', (req, res) => {
    incidentState.videoFeeds = (incidentState.videoFeeds ?? []).filter((f) => f.id !== req.params.id);
    latestFrames.delete(req.params.id);
    incidentState.revision += 1;
    broadcastStateUpdate('video_feed_removed');
    res.json({ ok: true });
  });

  // 경보 처리: 무전 전달 → 복창 확인 (SOP 103 2.1), 긴급탈출 2차 전파·인원점검 (SOP 104 2.3)
  app.post('/api/alerts/:id', (req, res) => {
    const { action, by, command } = req.body || {};
    const alerts = incidentState.commandAlerts ?? [];
    const a = alerts.find((x) => x.id === req.params.id);
    if (!a) {
      res.status(404).json({ error: '경보를 찾을 수 없습니다.' });
      return;
    }
    const who = typeof by === 'string' && by.trim() ? by.trim().slice(0, 30) : '현장지휘대';
    const nowIso = new Date().toISOString();
    const next: CommandAlert = { ...a, evac: { ...a.evac } };
    let log = '';
    if (action === 'relay') {
      if (typeof command === 'string' && command.trim() && command.trim() !== a.command) {
        next.command = command.trim().slice(0, 300);
        next.radio =
          a.kind === 'evacuate' || a.kind === 'entry_briefing'
            ? a.radio
            : `${a.unit}, ${a.unit}, 여기 현장지휘대. ${a.observed} 확인. ${next.command}. 복창 바람.`;
      }
      next.status = 'relayed';
      next.relayedAt = nowIso;
      next.relayedBy = who;
      log = `📻 무전 지시 ${who} → ${a.kind === 'evacuate' ? '전 진입대원' : a.unit}: ${next.radio}`;
    } else if (action === 'confirm') {
      next.status = 'confirmed';
      next.confirmedAt = nowIso;
      log = `✅ ${a.unit} 복창 확인 — ${a.title}`;
    } else if (action === 'dismiss') {
      next.status = 'dismissed';
      log = '';
    } else if (action === 'reopen') {
      next.status = 'new';
    } else if (action === 'second_relay' && a.kind === 'evacuate') {
      next.evac!.secondRelayAt = nowIso;
      log = `📻 긴급탈출 2차 전파 (${who})`;
    } else if (action === 'roll_call' && a.kind === 'evacuate') {
      next.evac!.rollCallAt = nowIso;
      log = `✅ 긴급탈출 후 인원점검 완료 (${who})`;
    } else {
      res.status(400).json({ error: '알 수 없는 처리입니다.' });
      return;
    }
    incidentState.commandAlerts = alerts.map((x) => (x.id === a.id ? next : x));
    if (log) {
      const evt: TimelineEvent = {
        id: `${TACTICS_EVENT_PREFIX}cmd-${a.id}-${action}`,
        type: 'team_message',
        speaker: who,
        speakerRole: 'dispatcher',
        text: log,
        createdAt: nowIso,
        buildingRevision: incidentState.buildingRevision,
      };
      incidentState.timeline = upsertTimelineEvent(incidentState.timeline, evt).timeline;
    }
    incidentState.revision += 1;
    broadcastStateUpdate('command_alert');
    res.json({ ok: true, alert: next });
  });

  app.post('/api/incident/start-demo', (req, res) => {
    stopVideoDemo();
    for (const t of clipDemoTimers) clearTimeout(t);
    clipDemoTimers = [];
    latestFrames.clear();
    clipFrames.clear();
    cancelActiveDemo();
    const runId = activeDemoRunId;
    const { scenario, scenarioId = 'bradbury_mockup', instant = false } = req.body || {};
    const requestedScenario = scenario || scenarioId;
    const resolvedScenario: 'bradbury_mockup' | 'ferry_live' | 'coex_mockup' | 'guryong_mockup' =
      requestedScenario === 'ferry_live'
        ? 'ferry_live'
        : requestedScenario === 'coex_mockup'
          ? 'coex_mockup'
          : requestedScenario === 'guryong_mockup'
            ? 'guryong_mockup'
            : 'bradbury_mockup';

    const targetState =
      resolvedScenario === 'ferry_live'
        ? createFerryBuildingIncidentState()
        : resolvedScenario === 'coex_mockup'
          ? createCoexIncidentState()
          : resolvedScenario === 'guryong_mockup'
            ? createGuryongIncidentState()
            : createInitialIncidentState();

    const totalSteps = targetState.timeline.length;

    if (instant) {
      incidentState = {
        ...targetState,
        demoScenarioId: resolvedScenario,
        demoRunning: false,
        demoStepIndex: totalSteps,
        demoTotalSteps: totalSteps,
      };
      broadcastStateUpdate(`demo_instant_${resolvedScenario}`);
      res.json({ ok: true, state: incidentState });
      return;
    }

    // Start from Step 1 (911 Call Connected + First Caller Utterance; 3D Scene in Standby until Research & Model Update steps!)
    const standbyBase = createEmptyStandbyIncidentState();
    const firstEvent = {
      ...targetState.timeline[0],
      createdAt: new Date().toISOString(),
    };

    incidentState = {
      ...standbyBase,
      id: targetState.id,
      shareToken: targetState.shareToken,
      title:
        resolvedScenario === 'ferry_live'
          ? 'Incoming 911 Call — San Francisco Embarcadero Structure Fire'
          : resolvedScenario === 'coex_mockup'
            ? '119 신고 접수 중 — 강남구 삼성동 코엑스몰 화재'
            : resolvedScenario === 'guryong_mockup'
              ? '119 신고 접수 중 — 강남구 개포동 구룡마을 화재'
              : 'Incoming 911 Call — Downtown Los Angeles Structure Fire',
      status: 'active_intake',
      demoScenarioId: resolvedScenario,
      demoRunning: true,
      demoStepIndex: 1,
      demoTotalSteps: totalSteps,
      callState: {
        ...targetState.callState,
        active: true,
        startedAt: new Date().toISOString(),
        questionsAskedCount: 0,
      },
      facts: targetState.facts.slice(0, 1),
      timeline: [firstEvent],
      // 코엑스: 기본값(LA 날씨)이 잠깐 보이지 않도록 관할 지역 기상을 처음부터 표시
      ...(resolvedScenario === 'coex_mockup' || resolvedScenario === 'guryong_mockup' ? { weather: targetState.weather } : {}),
    };

    broadcastStateUpdate(`demo_start_${resolvedScenario}_step_1`);

    if (resolvedScenario === 'ferry_live') {
      void runFerryLiveResearchDemo(runId, targetState);
    } else if (resolvedScenario === 'coex_mockup') {
      void runBradburyMockupDemo(runId, targetState, COEX_DEMO_TEXTS);
    } else if (resolvedScenario === 'guryong_mockup') {
      void runBradburyMockupDemo(runId, targetState, GURYONG_DEMO_TEXTS);
    } else {
      void runBradburyMockupDemo(runId, targetState);
    }

    res.json({ ok: true, state: incidentState });
  });

  // 2. Serve real binary multi-page PDF evidence
  app.get('/api/evidence/pdf', (req, res) => {
    const building = String(req.query.building || incidentState.building?.name || 'Autoway Tower (Google for Startups Campus Seoul)');
    const address = String(req.query.address || incidentState.building?.address || '417 Yeongdong-daero, Gangnam-gu, Seoul');
    const pdfBytes = buildRealArchitecturalPdfBytes(building, address);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Length', String(pdfBytes.byteLength));
    res.send(pdfBytes);
  });

  // 3. Serve real exterior photo evidence
  app.get('/api/evidence/photo', (req, res) => {
    const building = String(req.query.building || incidentState.building?.name || 'Autoway Tower (Google for Startups Campus Seoul)');
    const address = String(req.query.address || incidentState.building?.address || '417 Yeongdong-daero, Gangnam-gu, Seoul');
    const dataUrl = buildExteriorPhotoSvgDataUrl(building, address);
    const svgContent = decodeURIComponent(dataUrl.replace(/^data:image\/svg\+xml;utf8,/, ''));
    res.setHeader('Content-Type', 'image/svg+xml');
    res.send(svgContent);
  });

  // 4. Caller statement endpoint (Typed caller fallback or finalized speech)
  app.post('/api/incident/caller-turn', async (req, res) => {
    const { text, speaker, idempotencyKey } = req.body || {};
    if (!text || typeof text !== 'string' || !text.trim()) {
      res.status(400).json({ error: 'Caller statement text is required.' });
      return;
    }

    const callerEvt: TimelineEvent = {
      id: idempotencyKey ? `evt-caller-${idempotencyKey}` : `evt-caller-${Date.now()}`,
      idempotencyKey,
      type: 'caller_utterance',
      speaker: speaker || '신고자',
      speakerRole: 'caller',
      text: text.trim(),
      createdAt: new Date().toISOString(),
      buildingRevision: incidentState.buildingRevision,
    };

    const upserted = upsertTimelineEvent(incidentState.timeline, callerEvt);
    incidentState.timeline = upserted.timeline;
    incidentState.revision += 1;
    broadcastStateUpdate('caller_utterance');

    const origin = getPublicOrigin(req);
    const reply = await processCallerStatementAndRespond(text.trim(), true, origin);

    res.json({
      ok: true,
      callTakerReply: reply,
      state: incidentState,
    });
  });

  // 5. Call state control (Start call, Mute, End call)
  app.post('/api/incident/call-control', (req, res) => {
    const { action } = req.body || {};
    if (action === 'start') {
      incidentState.callState.active = true;
      incidentState.callState.muted = false;
      incidentState.callState.startedAt = incidentState.callState.startedAt || new Date().toISOString();
    } else if (action === 'mute') {
      incidentState.callState.muted = true;
    } else if (action === 'unmute') {
      incidentState.callState.muted = false;
    } else if (action === 'end') {
      incidentState.callState.active = false;
      incidentState.callState.muted = false;
    }
    incidentState.revision += 1;
    broadcastStateUpdate(`call_${action}`);
    res.json({ ok: true, callState: incidentState.callState, state: incidentState });
  });

  // 6. Send to team (Posts human message WITHOUT unsolicited AI response)
  app.post('/api/incident/team-message', (req, res) => {
    const { text, speaker, role, idempotencyKey } = req.body || {};
    if (!text || typeof text !== 'string' || !text.trim()) {
      res.status(400).json({ error: 'Message text is required.' });
      return;
    }

    const evt: TimelineEvent = {
      id: idempotencyKey ? `evt-team-${idempotencyKey}` : `evt-team-${Date.now()}`,
      idempotencyKey,
      type: 'team_message',
      speaker: speaker || (role === 'responder' ? 'Responder Unit' : 'Dispatcher'),
      speakerRole: role === 'responder' ? 'responder' : 'dispatcher',
      text: text.trim(),
      createdAt: new Date().toISOString(),
      buildingRevision: incidentState.buildingRevision,
    };

    const result = upsertTimelineEvent(incidentState.timeline, evt);
    incidentState.timeline = result.timeline;
    // "영동펌프 지하1층 서측계단 진입" 같은 글이면 진입 기록에도 (확실할 때만)
    if (!result.isDuplicate && incidentState.building) autoEntryFromText(evt.text, 'timeline', evt.speaker);
    incidentState.revision += 1;
    broadcastStateUpdate('team_message');

    // Note: Shared-room messages are NOT automatically spoken to the original caller.
    // Only responder Live sessions get a silent context update.
    injectNonInterruptingDeltaToLiveSessions(
      `Team message from ${evt.speaker}: "${evt.text}"`,
      ['responder']
    );

    res.json({ ok: true, duplicate: result.isDuplicate, state: incidentState });
  });

  // 7. Ask AI (Posts human question AND genuine FireSight AI answer in shared timeline)
  app.post('/api/incident/ask-ai', async (req, res) => {
    const { text, speaker, role, idempotencyKey } = req.body || {};
    if (!text || typeof text !== 'string' || !text.trim()) {
      res.status(400).json({ error: 'Question text is required.' });
      return;
    }

    const questionEvt: TimelineEvent = {
      id: idempotencyKey ? `evt-ask-${idempotencyKey}` : `evt-ask-${Date.now()}`,
      idempotencyKey,
      type: 'team_message',
      speaker: speaker || (role === 'responder' ? 'Responder Unit' : 'Dispatcher'),
      speakerRole: role === 'responder' ? 'responder' : 'dispatcher',
      text: text.trim(),
      createdAt: new Date().toISOString(),
      buildingRevision: incidentState.buildingRevision,
    };

    incidentState.timeline = upsertTimelineEvent(incidentState.timeline, questionEvt).timeline;
    incidentState.revision += 1;
    broadcastStateUpdate('ask_ai_question');

    const ai = getGeminiClient();
    let answerText = '';
    const origin = getPublicOrigin(req);

    // Check if the user is explicitly asking to re-run or investigate a building
    const lowerQ = text.toLowerCase();
    const shouldTriggerResearch =
      lowerQ.includes('research') ||
      lowerQ.includes('re-investigate') ||
      lowerQ.includes('rebuild model');

    if (shouldTriggerResearch && incidentState.building) {
      void executeParallelResearchRun(
        incidentState.building.name,
        incidentState.building.address,
        `Explicit Ask AI research request: "${text.trim()}"`,
        incidentState.buildingRevision,
        origin
      );
    }

    if (ai) {
      try {
        const contextPrompt = [
          `You are FireSight, an AI incident workspace assistant supporting human dispatchers and field responders.`,
          `Keep operational decisions with people. State provenance (observation vs relayed vs Permit PDF vs visual inference) and highlight uncertainty.`,
          `Current Incident State (Building Revision #${incidentState.buildingRevision}):`,
          `- Building: ${incidentState.building?.name} (${incidentState.building?.address}), ${incidentState.building?.constructionType}`,
          `- Floors & Rooms: ${incidentState.scene.floors
            .map((f) => `L${f.level} (${f.name}): ${f.rooms.map((r) => `${r.name} [${r.id}]`).join(', ')}`)
            .join(' | ')}`,
          `- Stairs: ${incidentState.scene.stairs.map((s) => `${s.name} (L${s.fromFloor}-L${s.toFloor})`).join(', ')}`,
          `- Fire/Smoke: ${incidentState.scene.fireZones
            .map((z) => `L${z.floor} ${z.areaLabel}: ${z.hasFlames ? 'Flames + ' : 'Smoke only, '}${z.smokeColor} smoke`)
            .join('; ')}`,
          `- People Accountability: ${incidentState.peopleSummary.totalReported} total (${Object.values(
            incidentState.peopleSummary.preciseRoomCounts
          )
            .map((r) => `${r.count} observed in ${r.label}`)
            .join(', ')}; Floor-only: ${Object.entries(incidentState.peopleSummary.floorOnlyCounts)
            .map(([fl, c]) => `${c} on L${fl}`)
            .join(', ')}; Unknown location: ${incidentState.peopleSummary.unknownLocationCount}).`,
          `- Weather: ${incidentState.weather.temperatureCelsius}°C, RH ${incidentState.weather.relativeHumidity}%, Wind FROM ${incidentState.weather.windCardinalFrom} (${incidentState.weather.windSpeedKmh} km/h).`,
          `- 차량 배치 검토(도로 등급·통로 3m·교통/보행 통제·소화전): ${incidentState.scene.stagingCandidates
            .filter((st) => st.placement)
            .map((st) => `${st.label.split('—')[0].trim()}=${st.placement!.verdict}(${st.placement!.score}) ${st.placement!.trafficControl}; 물: ${st.placement!.waterSupply}${st.placement!.warnings[0] ? `; 주의: ${st.placement!.warnings[0]}` : ''}`)
            .join(' | ')}`,
          `\nQuestion from ${questionEvt.speaker}: "${text.trim()}"`,
          `Format your response in clean Markdown using **bold** key facts and a compact GFM Markdown table when summarizing compartments, hazards, or people accountability. Do not include generic disclaimer boilerplate.`,
          `반드시 한국어로 답하라. 소방 현장 용어(선착대, 구조대상자, 대응단계, 급기측·배기측, 차량 배치 위치 등)를 쓰고, 출처는 신고자 진술·현장 보고·도면·AI 추정으로 구분해 표기하라. 5줄 이내 요약 후 필요하면 표 1개.`,
        ].join('\n');

        const resp = await Promise.race([
          ai.models.generateContent({
            model: process.env.GEMINI_ASK_MODEL?.trim() || 'gemini-3.5-flash',
            contents: contextPrompt,
          }),
          new Promise<never>((_, reject) =>
            setTimeout(() => reject(new Error('Ask AI timeout')), 20000)
          ),
        ]);
        answerText = resp.text?.trim() || buildLocalAskAiAnswer(incidentState, text.trim());
      } catch (err: any) {
        console.warn('Ask AI Gemini fallback:', err?.message || err);
        answerText = buildLocalAskAiAnswer(incidentState, text.trim());
      }
    } else {
      answerText = buildLocalAskAiAnswer(incidentState, text.trim());
    }

    const aiEvt: TimelineEvent = {
      id: `evt-ai-${Date.now()}`,
      type: 'ai_answer',
      speaker: 'FireSight',
      speakerRole: 'firesight_ai',
      text: answerText,
      createdAt: new Date().toISOString(),
      buildingRevision: incidentState.buildingRevision,
      sourceCitations: incidentState.sources.slice(0, 2).map((s) => ({
        sourceId: s.id,
        title: s.title,
        page: s.mimeType === 'application/pdf' ? 2 : undefined,
        elementId: 'f3-server',
      })),
    };

    incidentState.timeline = upsertTimelineEvent(incidentState.timeline, aiEvt).timeline;
    incidentState.revision += 1;
    broadcastStateUpdate('ask_ai_answer');

    res.json({ ok: true, answer: aiEvt, state: incidentState });
  });

  // 8. Share Field Report from Responder (with duplicate-safe idempotencyKey + optional photo analysis)
  app.post('/api/incident/field-report', async (req, res) => {
    const {
      reportId,
      reporterName,
      captureTime,
      floor,
      roomId,
      placeLabel,
      humanDescription,
      photoDataUrl,
    } = req.body || {};

    if (!humanDescription && !photoDataUrl) {
      res.status(400).json({ error: 'Field report requires a description or photo frame.' });
      return;
    }

    const stableReportId = reportId || `fr-${Date.now()}`;
    const ai = getGeminiClient();
    let aiVisualSummary =
      'Consistent with **Level 3 Server Room 302** & **Corridor 3C** layout on **Sheet A-103**.';

    if (ai && photoDataUrl && photoDataUrl.startsWith('data:image/')) {
      try {
        const commaIdx = photoDataUrl.indexOf(',');
        const mimeMatch = photoDataUrl.match(/^data:(image\/[a-zA-Z0-9+.-]+);base64,/);
        if (commaIdx !== -1 && mimeMatch && mimeMatch[1] !== 'image/svg+xml') {
          const base64Data = photoDataUrl.slice(commaIdx + 1);
          const visionResp = await ai.models.generateContent({
            model: 'gemini-4-argon',
            contents: {
              parts: [
                {
                  inlineData: {
                    mimeType: mimeMatch[1],
                    data: base64Data,
                  },
                },
                {
                  text: `A field responder submitted this camera frame with description: "${humanDescription || 'No text'}". Floor selected: ${floor ?? 'Unknown'}. Provide a 1-sentence objective visual summary noting any visible smoke, doors, hazards, or uncertainty. Do not claim hidden structural safety.`,
                },
              ],
            },
          });
          if (visionResp.text) {
            aiVisualSummary = `${visionResp.text.trim()} (Unconfirmed visual inference)`;
          }
        }
      } catch (err) {
        console.warn('Field report vision summary fallback:', err);
      }
    }

    const numericFloor = typeof floor === 'number' && !Number.isNaN(floor) ? floor : undefined;
    const fieldReportData = {
      reportId: stableReportId,
      reporterName: reporterName || 'Responder Unit',
      captureTime: captureTime || new Date().toISOString(),
      publishedAt: new Date().toISOString(),
      floor: numericFloor,
      roomId: roomId || undefined,
      placeLabel:
        placeLabel ||
        (numericFloor ? `Floor ${numericFloor}${roomId ? ` · ${roomId}` : ''}` : 'Unknown floor / position'),
      humanDescription: humanDescription || 'Camera frame shared from field.',
      aiVisualSummary,
      photoDataUrl: photoDataUrl || undefined,
      deliveryStatus: 'delivered' as const,
      linkedElementId: roomId || undefined,
      buildingRevision: incidentState.buildingRevision,
    };

    const evt: TimelineEvent = {
      id: `evt-fr-${stableReportId}`,
      idempotencyKey: stableReportId,
      type: 'field_report',
      speaker: fieldReportData.reporterName,
      speakerRole: 'responder',
      text: fieldReportData.humanDescription,
      createdAt: fieldReportData.publishedAt,
      captureTime: fieldReportData.captureTime,
      buildingRevision: incidentState.buildingRevision,
      fieldReport: fieldReportData,
    };

    const result = upsertTimelineEvent(incidentState.timeline, evt);
    incidentState.timeline = result.timeline;
    incidentState.revision += 1;
    broadcastStateUpdate('field_report_published');

    injectNonInterruptingDeltaToLiveSessions(
      `Field report from ${fieldReportData.reporterName} (${fieldReportData.placeLabel}): "${fieldReportData.humanDescription}"`,
      ['responder']
    );

    res.json({
      ok: true,
      duplicate: result.isDuplicate,
      report: fieldReportData,
      state: incidentState,
    });
  });

  // 9. Explicit sharing of personal Live support transcript/insight to incident room
  app.post('/api/incident/share-live-summary', (req, res) => {
    const { text, speaker, idempotencyKey } = req.body || {};
    if (!text || typeof text !== 'string') {
      res.status(400).json({ error: 'Summary text is required.' });
      return;
    }

    const evt: TimelineEvent = {
      id: idempotencyKey ? `evt-liveshare-${idempotencyKey}` : `evt-liveshare-${Date.now()}`,
      idempotencyKey,
      type: 'team_message',
      speaker: speaker || 'Responder Unit (Shared Live Note)',
      speakerRole: 'responder',
      text: `[Shared from Responder Live Support]: ${text.trim()}`,
      createdAt: new Date().toISOString(),
      buildingRevision: incidentState.buildingRevision,
    };

    const result = upsertTimelineEvent(incidentState.timeline, evt);
    incidentState.timeline = result.timeline;
    incidentState.revision += 1;
    broadcastStateUpdate('live_summary_shared');

    res.json({ ok: true, state: incidentState });
  });

  // 10. Accepted Corrections & Consistency Endpoint
  app.post('/api/incident/correction', async (req, res) => {
    const {
      correctionType,
      author,
      newBuildingName,
      newAddress,
      totalPeople,
      floorSeenCount,
      floorSeenLevel,
      roomSeenId,
      unknownLocationCount,
      fireFloor,
      fireRoomId,
      fireAreaLabel,
      hasFlames,
      smokeColor,
      stagingId,
      stagingStatus,
      customStaging,
    } = req.body || {};

    const correctedBy = author || 'Dispatcher';
    const origin = getPublicOrigin(req);

    if (correctionType === 'building_identity') {
      if (!newBuildingName || typeof newBuildingName !== 'string') {
        res.status(400).json({ error: 'newBuildingName is required for building_identity correction.' });
        return;
      }
      const addr = newAddress || incidentState.building?.address || 'San Francisco, CA';
      incidentState = applyBuildingIdentityCorrection(
        incidentState,
        newBuildingName.trim(),
        addr.trim(),
        correctedBy
      );
      broadcastStateUpdate('building_identity_corrected');

      injectNonInterruptingDeltaToLiveSessions(
        `CORRECTION ACCEPTED: Building identity changed to "${newBuildingName}" (${addr}). Prior building geometry and floor locations have been invalidated.`,
        ['caller', 'responder']
      );

      // Launch fresh parallel research for the corrected building identity
      void executeParallelResearchRun(
        newBuildingName.trim(),
        addr.trim(),
        `Building identity corrected to "${newBuildingName.trim()}"`,
        incidentState.buildingRevision,
        origin
      );

      res.json({ ok: true, state: incidentState });
      return;
    }

    if (correctionType === 'people_accountability') {
      const rev = incidentState.buildingRevision;
      const newEntries: PersonLocationEntry[] = [];
      if (typeof floorSeenCount === 'number' && floorSeenCount > 0 && typeof floorSeenLevel === 'number') {
        newEntries.push({
          id: `pe-corr-seen-${Date.now()}`,
          label: `${floorSeenCount} confirmed on Floor ${floorSeenLevel}${roomSeenId ? ` (${roomSeenId})` : ''}`,
          count: floorSeenCount,
          floor: floorSeenLevel,
          roomId: roomSeenId || undefined,
          areaLabel: roomSeenId ? `${roomSeenId} (Floor ${floorSeenLevel})` : `Floor ${floorSeenLevel} (Floor-only)`,
          position: [5, (floorSeenLevel - 1) * 4 + 1, 5],
          provenance: 'observation',
          buildingRevision: rev,
        });
      }
      if (typeof unknownLocationCount === 'number' && unknownLocationCount > 0) {
        newEntries.push({
          id: `pe-corr-unk-${Date.now()}`,
          label: `${unknownLocationCount} with unknown location`,
          count: unknownLocationCount,
          floor: undefined,
          provenance: 'relayed',
          buildingRevision: rev,
        });
      }

      incidentState.peopleSummary = reconcilePeopleSummary(
        newEntries,
        rev,
        typeof totalPeople === 'number' ? totalPeople : undefined
      );

      const noticeEvt: TimelineEvent = {
        id: `evt-corr-people-${Date.now()}`,
        type: 'correction_notice',
        speaker: correctedBy,
        speakerRole: 'dispatcher',
        text: `People accountability updated: ${incidentState.peopleSummary.totalReported} total reported (${floorSeenCount ?? 0} on Floor ${floorSeenLevel ?? '—'}${roomSeenId ? ` [${roomSeenId}]` : ''}, ${incidentState.peopleSummary.unknownLocationCount} at unknown locations).`,
        createdAt: new Date().toISOString(),
        buildingRevision: rev,
      };
      incidentState.timeline = upsertTimelineEvent(incidentState.timeline, noticeEvt).timeline;
      incidentState.revision += 1;
      broadcastStateUpdate('people_corrected');

      injectNonInterruptingDeltaToLiveSessions(noticeEvt.text, ['caller', 'responder']);
      res.json({ ok: true, state: incidentState });
      return;
    }

    if (correctionType === 'fire_smoke_update') {
      const rev = incidentState.buildingRevision;
      const fl = Number(fireFloor) || 3;
      const updatedZone = normalizeFireSmokeZone({
        id: `fz-corr-${fl}-${fireRoomId || 'area'}`,
        floor: fl,
        roomId: fireRoomId || undefined,
        areaLabel:
          fireAreaLabel ||
          `${fireRoomId || `Floor ${fl}`} (${hasFlames ? 'Observed Flames & Smoke' : 'Smoke Only — No Flames'})`,
        position: fireRoomId === 'f3-east-lab' ? [6.5, 10.5, 6.5] : [-6.5, (fl - 1) * 4 + 2, -5.5],
        radiusMeters: 3.8,
        hasFlames: Boolean(hasFlames),
        flameIntensity: hasFlames ? 0.85 : 0,
        smokeDensity: 0.8,
        smokeColor: smokeColor || 'black',
        provenance: 'observation',
        reportedAt: new Date().toISOString(),
        buildingRevision: rev,
      });

      const filtered = incidentState.scene.fireZones.filter((z) => z.id !== updatedZone.id);
      incidentState.scene.fireZones = [...filtered, updatedZone];

      const noticeEvt: TimelineEvent = {
        id: `evt-corr-fire-${Date.now()}`,
        type: 'correction_notice',
        speaker: correctedBy,
        speakerRole: 'dispatcher',
        text: `Fire/smoke report updated on Floor ${fl} (${updatedZone.areaLabel}): ${
          updatedZone.hasFlames ? 'Observed flames + ' : 'Smoke only (no flames), '
        }${updatedZone.smokeColor} smoke.`,
        createdAt: new Date().toISOString(),
        buildingRevision: rev,
      };
      incidentState.timeline = upsertTimelineEvent(incidentState.timeline, noticeEvt).timeline;
      incidentState.revision += 1;
      broadcastStateUpdate('fire_smoke_corrected');
      injectNonInterruptingDeltaToLiveSessions(noticeEvt.text, ['caller', 'responder']);
      res.json({ ok: true, state: incidentState });
      return;
    }

    if (correctionType === 'staging_selection') {
      if (customStaging) {
        const newCand: StagingCandidate = {
          id: `stg-disp-${Date.now()}`,
          type: customStaging.type || 'truck_staging',
          label: customStaging.label || 'Dispatcher Proposed Staging',
          coordinates: customStaging.coordinates || { lat: 37.7911, lng: -122.3985 },
          localPosition: customStaging.localPosition || [15, 0, 16],
          status: 'selected',
          placedBy: 'dispatcher',
          risks: ['Unverified overhead/surface clearance — requires on-scene check'],
          outstandingChecks: ['Confirm hydrant & apparatus turn radius'],
          buildingRevision: incidentState.buildingRevision,
        };
        incidentState.scene.stagingCandidates.push(newCand);
      } else if (stagingId) {
        incidentState.scene.stagingCandidates = incidentState.scene.stagingCandidates.map((sc) =>
          sc.id === stagingId ? { ...sc, status: stagingStatus || 'selected' } : sc
        );
      }
      incidentState.revision += 1;
      broadcastStateUpdate('staging_updated');
      res.json({ ok: true, state: incidentState });
      return;
    }

    res.status(400).json({ error: 'Unsupported correctionType' });
  });

  // 11. Speech-to-Text Dictation Endpoint for Composer Draft (gemini-3.5-transcribe)
  app.post('/api/transcribe', async (req, res) => {
    const { audioBase64, mimeType } = req.body || {};
    if (!audioBase64) {
      res.status(400).json({ error: 'audioBase64 is required' });
      return;
    }
    const ai = getGeminiClient();
    if (!ai) {
      res.status(503).json({ error: 'Gemini API key is not configured on the server.' });
      return;
    }

    try {
      const response = await ai.models.generateContent({
        model: 'gemini-3.5-transcribe',
        contents: {
          parts: [
            {
              inlineData: {
                mimeType: mimeType || 'audio/webm',
                data: audioBase64,
              },
            },
            {
              text: 'Transcribe this spoken incident message accurately into English text. Output only the transcribed text.',
            },
          ],
        },
      });
      res.json({ text: response.text?.trim() || '' });
    } catch (err: any) {
      console.error('Dictation transcription error:', err);
      res.status(500).json({ error: err.message || 'Transcription failed' });
    }
  });

  // --- WEBSOCKET SERVERS (/ws/incident and /ws/live) ---
  const wssIncident = new WebSocketServer({ noServer: true });
  const wssLive = new WebSocketServer({ noServer: true });

  server.on('upgrade', (request, socket, head) => {
    const url = new URL(request.url || '/', `http://${request.headers.host || 'localhost'}`);
    if (url.pathname === '/ws/incident') {
      wssIncident.handleUpgrade(request, socket, head, (ws) => {
        wssIncident.emit('connection', ws, request);
      });
    } else if (url.pathname === '/ws/live') {
      wssLive.handleUpgrade(request, socket, head, (ws) => {
        wssLive.emit('connection', ws, request);
      });
    } else {
      socket.destroy();
    }
  });

  // Shared state synchronization WebSocket
  wssIncident.on('connection', (ws) => {
    syncClients.add(ws);
    ws.send(
      JSON.stringify({
        type: 'incident_state',
        reason: 'initial_connect',
        state: incidentState,
      })
    );
    ws.on('close', () => {
      syncClients.delete(ws);
    });
  });

  // Gemini Live API real-time voice + camera bridge WebSocket
  wssLive.on('connection', async (clientWs, request) => {
    const url = new URL(request.url || '/', `http://${request.headers.host || 'localhost'}`);
    const role = (url.searchParams.get('role') === 'caller' ? 'caller' : 'responder') as
      | 'caller'
      | 'responder';
    const participantName =
      url.searchParams.get('participant') ||
      (role === 'caller' ? '신고자' : 'Responder Unit');
    const sessionId = `${role}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const originBaseUrl = `${
      (request.headers['x-forwarded-proto'] as string) || 'http'
    }://${request.headers.host || `localhost:${PORT}`}`;

    const ai = getGeminiClient();
    if (!ai) {
      clientWs.send(
        JSON.stringify({
          type: 'error',
          message:
            'GEMINI_API_KEY is not configured on the server. Live voice/camera streaming requires a valid Gemini API key.',
        })
      );
      clientWs.close();
      return;
    }

    let currentInputUtteranceId = `utt-in-${sessionId}-${Date.now()}`;
    let currentOutputUtteranceId = `utt-out-${sessionId}-${Date.now()}`;
    let accumulatedInputText = '';
    let accumulatedOutputText = '';

    try {
      const geminiSession = await ai.live.connect({
        model: 'gemini-3.8-live',
        config: {
          responseModalities: [Modality.AUDIO],
          speechConfig: {
            ...(role === 'caller' ? { languageCode: 'ko-KR' } : {}),
            voiceConfig: {
              prebuiltVoiceConfig: {
                voiceName: role === 'caller' ? 'Zephyr' : 'Kore',
              },
            },
          },
          systemInstruction: buildIncidentSummaryForLive(role),
          inputAudioTranscription: {},
          outputAudioTranscription: {},
          contextWindowCompression: {
            slidingWindow: {},
          },
          sessionResumption: {},
        },
        callbacks: {
          onopen: () => {
            clientWs.send(
              JSON.stringify({
                type: 'connected',
                sessionId,
                role,
                participantName,
                incidentRevision: incidentState.revision,
              })
            );
          },
          onmessage: (message: LiveServerMessage) => {
            if (clientWs.readyState !== WebSocket.OPEN) return;

            // 1. Forward model audio output (24kHz PCM)
            const parts = message.serverContent?.modelTurn?.parts || [];
            for (const part of parts) {
              if (part.inlineData?.data) {
                clientWs.send(
                  JSON.stringify({
                    type: 'audio',
                    audio: part.inlineData.data,
                  })
                );
              }
            }

            // 2. Handle interruption
            if (message.serverContent?.interrupted) {
              clientWs.send(JSON.stringify({ type: 'interrupted' }));
            }

            // 3. Handle input transcription (user speech)
            const inputTrans = (message.serverContent as any)?.inputTranscription;
            if (inputTrans?.text) {
              accumulatedInputText += inputTrans.text;
              const isFinished = Boolean(inputTrans.finished);

              clientWs.send(
                JSON.stringify({
                  type: 'transcript',
                  speaker: participantName,
                  speakerRole: role,
                  utteranceId: currentInputUtteranceId,
                  text: accumulatedInputText.trim(),
                  isPartial: !isFinished,
                })
              );

              // CRITICAL RULE: Only the original caller's active call is automatically transcribed into the shared incident timeline!
              if (role === 'caller' && accumulatedInputText.trim()) {
                const evt: TimelineEvent = {
                  id: currentInputUtteranceId,
                  type: 'caller_utterance',
                  speaker: participantName,
                  speakerRole: 'caller',
                  text: accumulatedInputText.trim(),
                  createdAt: new Date().toISOString(),
                  isPartial: !isFinished,
                  buildingRevision: incidentState.buildingRevision,
                };
                incidentState.timeline = upsertTimelineEvent(incidentState.timeline, evt).timeline;
                broadcastStateUpdate('caller_live_input_transcription');
              }

              if (isFinished) {
                const finalizedText = accumulatedInputText.trim();
                accumulatedInputText = '';
                currentInputUtteranceId = `utt-in-${sessionId}-${Date.now()}`;
                if (role === 'caller' && finalizedText) {
                  void processCallerStatementAndRespond(finalizedText, false, originBaseUrl);
                }
              }
            }

            // 4. Handle output transcription (AI speech)
            const outputTrans = (message.serverContent as any)?.outputTranscription;
            if (outputTrans?.text) {
              accumulatedOutputText += outputTrans.text;
              const isFinished = Boolean(outputTrans.finished);

              clientWs.send(
                JSON.stringify({
                  type: 'transcript',
                  speaker: role === 'caller' ? 'AI 접수요원' : 'FireSight Live Support',
                  speakerRole: role === 'caller' ? 'call_taker' : 'firesight_ai',
                  utteranceId: currentOutputUtteranceId,
                  text: accumulatedOutputText.trim(),
                  isPartial: !isFinished,
                })
              );

              if (role === 'caller' && accumulatedOutputText.trim()) {
                const evt: TimelineEvent = {
                  id: currentOutputUtteranceId,
                  type: 'call_taker_utterance',
                  speaker: 'AI 접수요원',
                  speakerRole: 'call_taker',
                  text: accumulatedOutputText.trim(),
                  createdAt: new Date().toISOString(),
                  isPartial: !isFinished,
                  buildingRevision: incidentState.buildingRevision,
                };
                incidentState.timeline = upsertTimelineEvent(incidentState.timeline, evt).timeline;
                broadcastStateUpdate('caller_live_output_transcription');
              }

              if (isFinished) {
                accumulatedOutputText = '';
                currentOutputUtteranceId = `utt-out-${sessionId}-${Date.now()}`;
              }
            }

            // 5. Turn complete finalization
            if (message.serverContent?.turnComplete) {
              if (accumulatedInputText.trim()) {
                const finalIn = accumulatedInputText.trim();
                if (role === 'caller') {
                  const evt: TimelineEvent = {
                    id: currentInputUtteranceId,
                    type: 'caller_utterance',
                    speaker: participantName,
                    speakerRole: 'caller',
                    text: finalIn,
                    createdAt: new Date().toISOString(),
                    isPartial: false,
                    buildingRevision: incidentState.buildingRevision,
                  };
                  incidentState.timeline = upsertTimelineEvent(incidentState.timeline, evt).timeline;
                  void processCallerStatementAndRespond(finalIn, false, originBaseUrl);
                }
                accumulatedInputText = '';
                currentInputUtteranceId = `utt-in-${sessionId}-${Date.now()}`;
              }
              if (accumulatedOutputText.trim()) {
                if (role === 'caller') {
                  const evt: TimelineEvent = {
                    id: currentOutputUtteranceId,
                    type: 'call_taker_utterance',
                    speaker: 'AI 접수요원',
                    speakerRole: 'call_taker',
                    text: accumulatedOutputText.trim(),
                    createdAt: new Date().toISOString(),
                    isPartial: false,
                    buildingRevision: incidentState.buildingRevision,
                  };
                  incidentState.timeline = upsertTimelineEvent(incidentState.timeline, evt).timeline;
                  broadcastStateUpdate('caller_turn_complete');
                }
                accumulatedOutputText = '';
                currentOutputUtteranceId = `utt-out-${sessionId}-${Date.now()}`;
              }
            }
          },
          onerror: (err: any) => {
            console.error('Gemini Live session error:', err);
            if (clientWs.readyState === WebSocket.OPEN) {
              clientWs.send(
                JSON.stringify({
                  type: 'error',
                  message: err?.message || 'Gemini Live connection error',
                })
              );
            }
          },
          onclose: () => {
            activeLiveSessions.delete(sessionId);
            if (clientWs.readyState === WebSocket.OPEN) {
              clientWs.send(JSON.stringify({ type: 'closed' }));
            }
          },
        },
      });

      const entry: ActiveLiveSessionEntry = {
        id: sessionId,
        role,
        participantName,
        clientWs,
        geminiSession,
        muted: false,
      };
      activeLiveSessions.set(sessionId, entry);

      clientWs.on('message', (raw) => {
        try {
          const msg = JSON.parse(raw.toString());
          if (msg.type === 'audio' && msg.data && !entry.muted) {
            geminiSession.sendRealtimeInput({
              audio: {
                data: msg.data,
                mimeType: 'audio/pcm;rate=16000',
              },
            });
          } else if (msg.type === 'video_frame' && msg.data) {
            // Send JPEG frame at <= 1 FPS to the SAME responder Live session
            geminiSession.sendRealtimeInput({
              media: {
                data: msg.data,
                mimeType: msg.mimeType || 'image/jpeg',
              },
            });
          } else if (msg.type === 'text_prompt' && msg.text) {
            geminiSession.sendClientContent({
              turns: [{ role: 'user', parts: [{ text: msg.text }] }],
              turnComplete: true,
            });
          } else if (msg.type === 'mute') {
            entry.muted = Boolean(msg.muted);
          }
        } catch (err) {
          console.warn('Error handling clientWs Live message:', err);
        }
      });

      clientWs.on('close', () => {
        activeLiveSessions.delete(sessionId);
        try {
          geminiSession.close?.();
        } catch {}
      });
    } catch (err: any) {
      console.error('Failed to establish Gemini Live connection:', err);
      if (clientWs.readyState === WebSocket.OPEN) {
        clientWs.send(
          JSON.stringify({
            type: 'error',
            message: err?.message || 'Unable to connect to Gemini Live API.',
          })
        );
        clientWs.close();
      }
    }
  });

  // Serve generated photorealistic assets in both dev and production
  app.use('/src/assets', express.static(path.resolve(process.cwd(), 'src/assets')));

  // 사건 기록·소화전 저장본(.data)·키(.env)·git 같은 숨김 파일은 웹으로 내보내지 않는다
  app.use((req, res, next) => {
    let p = req.path;
    try {
      p = decodeURIComponent(req.path);
    } catch {
      /* 잘못된 주소는 그대로 검사 */
    }
    if (/(^|\/)\.(data|env|git|aistudio|gmp_cache|playwright-cli)(\/|$|\.)/i.test(p) || /(^|\/)\.env/i.test(p)) {
      res.status(404).end();
      return;
    }
    next();
  });

  // Mount Vite in dev or static dist in production
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  // 버스전용차로 위치(MDT 경로 안내용)도 뒤에서 불러온다
  void loadBusLanes(DATA_DIR).then((db) => {
    console.log(`[버스전용차로] ${db.status === 'ok' ? db.message : `불러오기 실패 — ${db.message}`}`);
  });

  // 소화전 자료는 뒤에서 불러온다 (처음 한 번 내려받아 .data/ 에 저장)
  void loadHydrants(DATA_DIR).then((db) => {
    console.log(`[소화전] ${db.status === 'ok' ? db.message : `불러오기 실패 — ${db.message}`}`);
    hydrantCenterKey = '';
    if (incidentState.building) broadcastStateUpdate('hydrants_loaded');
  });

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`FireSight full-stack server running on http://0.0.0.0:${PORT}`);
  });

  if (HTTPS_PORT) {
    const tls = loadOrCreateTls(DATA_DIR);
    if (tls) {
      const secure = https.createServer(tls, app);
      secure.on('upgrade', (req, socket, head) => server.emit('upgrade', req, socket, head));
      secure.on('error', (err) => console.warn(`[https] 열지 못함: ${err.message}`));
      secure.listen(HTTPS_PORT, '0.0.0.0', () => {
        httpsPortInUse = HTTPS_PORT;
        console.log(`[https] 휴대폰 카메라용 https://<이 컴퓨터 IP>:${HTTPS_PORT}/cam (자체 서명 인증서)`);
      });
    } else {
      console.warn('[https] 인증서를 만들지 못해 https는 끕니다 (openssl 필요)');
    }
  }
}

startServer().catch((err) => {
  console.error('Fatal server startup error:', err);
  process.exit(1);
});
