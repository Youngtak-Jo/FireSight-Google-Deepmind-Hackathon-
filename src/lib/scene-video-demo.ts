/**
 * 현장 영상 관제 시연 — 코엑스 지하1층 식당가 화재
 * 실제 영상이 없으므로 AI 판단 결과를 정해진 순서로 넣고, 화면에는 '시연용' 그림을 보여준다.
 */
import { FEED_ROLE_LABEL, type FrameAnalysis, type VideoFeed } from './scene-video.ts';

export const DEMO_VIDEO_FEEDS: VideoFeed[] = [
  {
    id: 'demo-cam-1',
    unit: '삼성펌프',
    role: 'suppression_cam',
    member: '관창수',
    floor: -1,
    locationLabel: '지하1층 식당가 북측 통로',
    registeredAt: '',
    frameCount: 0,
    demo: true,
  },
  {
    id: 'demo-cam-2',
    unit: '삼성100',
    role: 'rescue_cam',
    member: '구조대원',
    floor: -1,
    locationLabel: '지하1층 식당 홀 (B-12 앞)',
    registeredAt: '',
    frameCount: 0,
    demo: true,
  },
  {
    id: 'demo-cam-3',
    unit: '현장영상',
    role: 'scene_video',
    floor: 1,
    locationLabel: '지상 북문 출입구 (봉은사로)',
    registeredAt: '',
    frameCount: 0,
    demo: true,
  },
];

type Step = { atSec: number; feedId: string; analysis: Partial<Omit<FrameAnalysis, 'at' | 'source'>> };

export const DEMO_VIDEO_SCRIPT: Step[] = [
  {
    atSec: 2,
    feedId: 'demo-cam-3',
    analysis: { summary: '북문 출입구 상부로 회색 연기 배출, 대피 인원 계단으로 이동 중', smokeDensity: 0.4, smokeColor: 'gray', visibility: 'good' },
  },
  {
    atSec: 5,
    feedId: 'demo-cam-1',
    analysis: { summary: '북측 통로 천장 부근 회색 연기층, 바닥 쪽 시야 3~4m', smokeDensity: 0.6, smokeColor: 'gray', visibility: 'reduced' },
  },
  {
    atSec: 8,
    feedId: 'demo-cam-2',
    analysis: {
      summary: '식당 홀 안쪽 좌석에 사람 3명 웅크림, 검은 연기 천장 쪽',
      smokeDensity: 0.7,
      smokeColor: 'black',
      victimsVisible: 3,
      victimNote: '식당 홀 안쪽 좌석 — 성인 1·아동 2로 보임',
      visibility: 'reduced',
    },
  },
  {
    atSec: 14,
    feedId: 'demo-cam-1',
    analysis: {
      summary: '주방 출입구 안쪽 화염, 검은 연기층이 허리 높이까지 내려오고 천장 쪽 불꽃',
      smokeDensity: 0.85,
      smokeColor: 'black',
      smokeLayerLow: true,
      flamesVisible: true,
      flameLocation: '주방 출입구 안쪽',
      signs: ['smoke_lowering', 'rollover'],
      visibility: 'reduced',
    },
  },
  {
    atSec: 20,
    feedId: 'demo-cam-2',
    analysis: { summary: '식당 홀 짙은 검은 연기로 화면이 거의 보이지 않음', smokeDensity: 0.95, smokeColor: 'black', visibility: 'zero', victimsVisible: 0 },
  },
  {
    atSec: 26,
    feedId: 'demo-cam-1',
    analysis: {
      summary: '닫힌 옆 점포 셔터 틈으로 연기가 들락날락, 진열창 안쪽 검은 그을음',
      smokeDensity: 0.8,
      smokeColor: 'black',
      signs: ['pulsing_smoke', 'stained_windows'],
      flamesVisible: false,
      visibility: 'reduced',
    },
  },
  {
    atSec: 32,
    feedId: 'demo-cam-2',
    analysis: {
      summary: '식당 홀 천장 흡음재가 처지고 일부 바닥으로 떨어짐',
      smokeDensity: 0.75,
      smokeColor: 'black',
      hazards: ['structural_damage'],
      visibility: 'reduced',
    },
  },
];

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

/** 시연용 화면 그림 (실제 영상 아님 표시) */
export function demoFrameSvg(feed: VideoFeed): string {
  const a = feed.analysis;
  const d = a?.smokeDensity ?? 0.2;
  const color = a?.smokeColor === 'black' ? '#151515' : a?.smokeColor === 'gray' ? '#5b5b5b' : a?.smokeColor === 'white' ? '#bdbdbd' : '#3a3a3a';
  const layer = a?.smokeLayerLow ? 250 : 120 + d * 90;
  const flames = a?.flamesVisible
    ? `<g opacity="0.9"><ellipse cx="470" cy="300" rx="70" ry="45" fill="#f97316"/><ellipse cx="470" cy="285" rx="40" ry="35" fill="#fbbf24"/><ellipse cx="520" cy="${a?.signs.includes('rollover') ? 60 : 310}" rx="90" ry="18" fill="#ef4444" opacity="${a?.signs.includes('rollover') ? 0.8 : 0}"/></g>`
    : '';
  const people = Array.from({ length: a?.victimsVisible ?? 0 }, (_, i) => `<g transform="translate(${150 + i * 60},270)" fill="#e5e7eb" opacity="0.85"><circle cx="0" cy="0" r="11"/><rect x="-13" y="13" width="26" height="40" rx="10"/></g>`).join('');
  const fog = a?.visibility === 'zero' ? '<rect width="640" height="360" fill="#0d0d0d" opacity="0.85"/>' : '';
  const time = new Date(feed.lastFrameAt ?? Date.now()).toLocaleTimeString('ko-KR', { hour12: false, timeZone: 'Asia/Seoul' });
  return `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360" viewBox="0 0 640 360">
<defs><linearGradient id="s" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${color}" stop-opacity="${Math.min(1, 0.5 + d / 2)}"/><stop offset="1" stop-color="${color}" stop-opacity="0"/></linearGradient></defs>
<rect width="640" height="360" fill="#2b2620"/>
<polygon points="0,360 200,200 440,200 640,360" fill="#3d362c"/>
<rect x="200" y="120" width="240" height="80" fill="#1f1b16"/>
${people}${flames}
<rect width="640" height="${layer}" fill="url(#s)"/>
${fog}
<rect x="0" y="0" width="640" height="30" fill="#000" opacity="0.55"/>
<text x="10" y="20" font-family="sans-serif" font-size="14" fill="#fff">● ${esc(feed.unit)} · ${esc(FEED_ROLE_LABEL[feed.role])}</text>
<text x="630" y="20" font-family="monospace" font-size="13" fill="#fff" text-anchor="end">${time}</text>
<text x="10" y="350" font-family="sans-serif" font-size="13" fill="#fde68a">${esc(feed.locationLabel)}</text>
<text x="320" y="190" font-family="sans-serif" font-size="22" font-weight="bold" fill="#fff" opacity="0.35" text-anchor="middle">시연용 화면 — 실제 영상 아님</text>
</svg>`;
}
