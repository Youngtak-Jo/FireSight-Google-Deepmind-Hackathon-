/**
 * 현장 영상 관제 시연 — 코엑스 지하1층 식당가 화재 (지휘차 운전대원 휴대폰 실시간 + 고프로 판독)
 * 실제 영상이 없으므로 AI 판단 결과를 정해진 순서로 넣고, 화면에는 '시연용' 그림을 보여준다.
 */
import { FEED_ROLE_LABEL, type FrameAnalysis, type VideoFeed } from './scene-video.ts';

/** 현장영상 담당은 보통 지휘차 운전대원이 겸한다 — 한 사람이 위치를 옮기며 촬영 */
export const DEMO_VIDEO_FEEDS: VideoFeed[] = [
  {
    id: 'demo-phone-1',
    unit: '강남10',
    member: '지휘차 운전대원 (현장영상 겸임)',
    targetUnit: '삼성펌프',
    role: 'scene_video',
    floor: 1,
    locationLabel: '지상 북문 출입구 (봉은사로)',
    registeredAt: '',
    frameCount: 0,
    demo: true,
  },
];

type Step = {
  atSec: number;
  feedId: string;
  /** 촬영자가 옮겨 간 위치 */
  locationLabel?: string;
  analysis: Partial<Omit<FrameAnalysis, 'at' | 'source'>>;
};

const NORTH = '지상 북문 출입구 (봉은사로)';
const STAIR = '지하1층 북측 진입계단 위 (진입 대기 지점)';

/** 지휘차 운전대원 휴대폰 실시간 영상 시연 */
export const DEMO_VIDEO_SCRIPT: Step[] = [
  {
    atSec: 2,
    feedId: 'demo-phone-1',
    locationLabel: NORTH,
    analysis: { summary: '북문 출입구 상부로 회색 연기 배출, 대피 인원 계단으로 올라오는 중', smokeDensity: 0.4, smokeColor: 'gray', visibility: 'good' },
  },
  {
    atSec: 7,
    feedId: 'demo-phone-1',
    locationLabel: STAIR,
    analysis: { summary: '계단 아래 통로 검은 연기, 삼성펌프 진입조 호스 전개 중', smokeDensity: 0.7, smokeColor: 'black', visibility: 'reduced' },
  },
  {
    atSec: 13,
    feedId: 'demo-phone-1',
    locationLabel: STAIR,
    analysis: {
      summary: '진입 통로 검은 연기층이 무릎 높이까지 빠르게 내려옴, 안쪽 천장 쪽 붉은빛',
      smokeDensity: 0.9,
      smokeColor: 'black',
      smokeLayerLow: true,
      signs: ['smoke_lowering'],
      visibility: 'reduced',
    },
  },
  {
    atSec: 19,
    feedId: 'demo-phone-1',
    locationLabel: STAIR,
    analysis: {
      summary: '계단 아래 통로 바닥에 쓰러진 1명, 연기 속',
      smokeDensity: 0.8,
      smokeColor: 'black',
      victimsVisible: 1,
      victimNote: '진입계단 아래 통로 바닥',
      visibility: 'reduced',
    },
  },
  {
    atSec: 25,
    feedId: 'demo-phone-1',
    locationLabel: NORTH,
    analysis: {
      summary: '북문 출입구 연기가 안으로 빨려 들어갔다 다시 뿜어져 나옴',
      smokeDensity: 0.7,
      smokeColor: 'black',
      signs: ['pulsing_smoke'],
      visibility: 'reduced',
    },
  },
];

/** 고프로 판독 시연 — 삼성펌프 관창수 1차 진입 (7분) */
export const DEMO_CLIP = {
  unit: '삼성펌프',
  role: 'suppression_cam' as const,
  member: '관창수',
  entryLabel: '지하1층 식당가 (북측 통로 → 식당 홀)',
  fileName: 'GX010245.MP4 (시연)',
  durationSec: 420,
  frames: [
    { t: 40, analysis: { summary: '북측 통로 회색 연기, 바닥 쪽 시야 3m', smokeDensity: 0.6, smokeColor: 'gray', visibility: 'reduced' } },
    { t: 95, analysis: { summary: '통로 끝 식당가 입구, 검은 연기 천장', smokeDensity: 0.75, smokeColor: 'black', visibility: 'reduced' } },
    {
      t: 130,
      analysis: {
        summary: '주방 출입구 안쪽 화염, 천장 쪽 불꽃이 홀 방향으로 번짐',
        smokeDensity: 0.85,
        smokeColor: 'black',
        flamesVisible: true,
        flameLocation: '주방 출입구 안쪽',
        signs: ['rollover'],
        smokeLayerLow: true,
        visibility: 'reduced',
      },
    },
    {
      t: 220,
      analysis: { summary: '식당 홀 안쪽 좌석에 사람 3명 웅크림', smokeDensity: 0.8, smokeColor: 'black', victimsVisible: 3, victimNote: '식당 홀 안쪽 좌석 (성인 1·아동 2로 보임)', visibility: 'reduced' },
    },
    { t: 300, analysis: { summary: '식당 홀 천장 흡음재가 처지고 일부 떨어짐', smokeDensity: 0.8, smokeColor: 'black', hazards: ['structural_damage'], visibility: 'reduced' } },
    { t: 380, analysis: { summary: '짙은 검은 연기로 화면이 거의 보이지 않음', smokeDensity: 0.95, smokeColor: 'black', visibility: 'zero' } },
  ] as Array<{ t: number; analysis: Partial<Omit<FrameAnalysis, 'at' | 'source'>> }>,
};

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

/** 시연용 화면 그림 (실제 영상 아님 표시) */
export function demoFrameSvg(feed: Pick<VideoFeed, 'unit' | 'role' | 'locationLabel' | 'analysis' | 'lastFrameAt'>, clock?: string): string {
  const a = feed.analysis;
  const d = a?.smokeDensity ?? 0.2;
  const color = a?.smokeColor === 'black' ? '#151515' : a?.smokeColor === 'gray' ? '#5b5b5b' : a?.smokeColor === 'white' ? '#bdbdbd' : '#3a3a3a';
  const layer = a?.smokeLayerLow ? 250 : 120 + d * 90;
  const flames = a?.flamesVisible
    ? `<g opacity="0.9"><ellipse cx="470" cy="300" rx="70" ry="45" fill="#f97316"/><ellipse cx="470" cy="285" rx="40" ry="35" fill="#fbbf24"/><ellipse cx="520" cy="${a?.signs.includes('rollover') ? 60 : 310}" rx="90" ry="18" fill="#ef4444" opacity="${a?.signs.includes('rollover') ? 0.8 : 0}"/></g>`
    : '';
  const people = Array.from({ length: a?.victimsVisible ?? 0 }, (_, i) => `<g transform="translate(${150 + i * 60},270)" fill="#e5e7eb" opacity="0.85"><circle cx="0" cy="0" r="11"/><rect x="-13" y="13" width="26" height="40" rx="10"/></g>`).join('');
  const fog = a?.visibility === 'zero' ? '<rect width="640" height="360" fill="#0d0d0d" opacity="0.85"/>' : '';
  const time = clock ?? new Date(feed.lastFrameAt ?? Date.now()).toLocaleTimeString('ko-KR', { hour12: false, timeZone: 'Asia/Seoul' });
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
