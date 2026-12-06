/**
 * 구룡마을 데모용 시연 도식 (브라우저·서버 공용, 외부 의존성 없음)
 *
 * 실제 사진·지도·도면이 아니라 화면 시연을 위해 단순화한 그림이다.
 * 모든 그림에 "시연용 도식" 표시를 넣어 실제 자료로 오해하지 않게 한다.
 */
import type { BuildingReferencePhoto } from './three-assets';
import { svgToDataUrl } from './coex-visuals.ts';

const FONT = "Pretendard, 'Noto Sans KR', 'Apple SD Gothic Neo', 'Malgun Gothic', sans-serif";

function watermark(w: number, h: number): string {
  return `<text x="${w - 12}" y="${h - 12}" text-anchor="end" font-family="${FONT}" font-size="13" fill="#f59e0b" opacity="0.95">시연용 도식 · 실제 지도·사진 아님</text>`;
}

/** 위치도: 북쪽 양재대로·마을 입구, 남쪽 구룡산, 가운데 판잣집 밀집 */
function buildSiteMapSvg(): string {
  const W = 720;
  const H = 440;
  const shacks: string[] = [];
  for (let r = 0; r < 4; r++) {
    for (let c = 0; c < 7; c++) {
      const x = 170 + c * 56 + (r % 2) * 10;
      const y = 150 + r * 46;
      const burning = (r === 1 && (c === 2 || c === 3));
      shacks.push(`<rect x="${x}" y="${y}" width="44" height="32" rx="2" fill="${burning ? '#dc2626' : '#64748b'}" stroke="#1e293b" stroke-width="1"/>`);
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
  <rect width="${W}" height="${H}" fill="#f1f5f9"/>
  <rect x="0" y="40" width="${W}" height="46" fill="#cbd5e1"/>
  <line x1="0" y1="63" x2="${W}" y2="63" stroke="#ffffff" stroke-width="2" stroke-dasharray="18 12"/>
  <text x="20" y="32" font-family="${FONT}" font-size="15" font-weight="700" fill="#0f172a">양재대로</text>
  <rect x="300" y="86" width="40" height="60" fill="#e2e8f0"/>
  <text x="352" y="118" font-family="${FONT}" font-size="13" fill="#b91c1c" font-weight="700">마을 입구 — 소방차는 여기까지</text>
  ${shacks.join('\n  ')}
  <text x="150" y="350" font-family="${FONT}" font-size="13" fill="#334155">골목 폭 약 3m · 판잣집(떡솜·비닐·합판) 밀집</text>
  <path d="M0 380 Q 120 340 240 372 T 480 366 T ${W} 360 L ${W} ${H} L 0 ${H} Z" fill="#86efac"/>
  <text x="${W / 2}" y="412" text-anchor="middle" font-family="${FONT}" font-size="15" font-weight="700" fill="#14532d">구룡산 (산림 연접부)</text>
  <circle cx="300" cy="196" r="9" fill="#fbbf24" stroke="#7f1d1d" stroke-width="2"/>
  <text x="314" y="190" font-family="${FONT}" font-size="12" font-weight="700" fill="#7f1d1d">화점 2-07</text>
  <g transform="translate(640 150)"><circle r="26" fill="#ffffff" stroke="#94a3b8"/><path d="M-14 -14 L10 10" stroke="#0369a1" stroke-width="4"/><path d="M10 10 L2 9 L9 2 Z" fill="#0369a1"/><text y="44" text-anchor="middle" font-family="${FONT}" font-size="12" fill="#0369a1">북서풍</text></g>
  ${watermark(W, H)}
</svg>`;
}

/** 판잣집 골목 그림 */
function buildAlleySvg(): string {
  const W = 720;
  const H = 440;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
  <rect width="${W}" height="${H}" fill="#dbeafe"/>
  <rect y="300" width="${W}" height="140" fill="#a8a29e"/>
  <polygon points="300,300 420,300 520,${H} 200,${H}" fill="#d6d3d1"/>
  <rect x="20" y="170" width="260" height="130" fill="#78716c"/>
  <polygon points="10,175 290,175 260,140 40,140" fill="#334155"/>
  <rect x="40" y="128" width="200" height="14" rx="6" fill="#e7e5e4"/>
  <rect x="440" y="160" width="270" height="140" fill="#57534e"/>
  <polygon points="430,165 715,165 690,128 460,128" fill="#1e3a8a"/>
  <rect x="470" y="116" width="200" height="14" rx="6" fill="#e7e5e4"/>
  <rect x="60" y="220" width="40" height="50" fill="#292524"/>
  <rect x="470" y="215" width="44" height="55" fill="#292524"/>
  <rect x="250" y="250" width="22" height="46" rx="8" fill="#9ca3af" stroke="#4b5563"/>
  <text x="261" y="244" text-anchor="middle" font-family="${FONT}" font-size="11" fill="#b91c1c" font-weight="700">LPG</text>
  <path d="M300 300 C 330 270, 380 280, 420 300" stroke="#f97316" stroke-width="0"/>
  <text x="24" y="40" font-family="${FONT}" font-size="20" font-weight="700" fill="#0f172a">마을 안길 (폭 약 3m) — 떡솜 지붕·LPG통</text>
  <text x="24" y="66" font-family="${FONT}" font-size="14" fill="#334155">지붕 위 흰 띠 = 단열용 떡솜, 파란·검은 지붕 = 비닐·방수포</text>
  ${watermark(W, H)}
</svg>`;
}

export const GURYONG_SITE_MAP_URL = svgToDataUrl(buildSiteMapSvg());

export const GURYONG_REFERENCE_PHOTOS: BuildingReferencePhoto[] = [
  {
    id: 'guryong-illust-site',
    title: '구룡마을 2지구 위치도',
    angleLabel: '위치도 · 시연용 도식',
    materialTags: ['양재대로 마을 입구', '판잣집 밀집', '구룡산 연접'],
    caption: '북쪽 양재대로 마을 입구, 가운데 판잣집 밀집 구역, 남쪽 구룡산을 단순화한 시연용 그림입니다.',
    sourceLabel: '시연용 도식 (실제 지도 아님)',
    dataUrl: GURYONG_SITE_MAP_URL,
  },
  {
    id: 'guryong-illust-alley',
    title: '마을 안길 · 떡솜 지붕',
    angleLabel: '골목 · 시연용 도식',
    materialTags: ['떡솜', '비닐·합판', 'LPG통'],
    caption: '폭 약 3m 골목 양쪽 판잣집, 지붕 위 떡솜과 집 앞 LPG통을 단순화한 시연용 그림입니다. 실제 사진이 아닙니다.',
    sourceLabel: '시연용 도식 (실제 사진 아님)',
    dataUrl: svgToDataUrl(buildAlleySvg()),
  },
];

/** 건물 자료 화면 '외장재·화재 특성' 탭용 */
export const GURYONG_MATERIAL_SPECS = [
  {
    id: 'guryong-mat-ddeoksom',
    name: '떡솜 (지붕 단열재)',
    location: '판잣집 지붕 위·벽 사이',
    swatchHex: '#e7e5e4',
    accentHex: '#dc2626',
    fireBehavior: '불이 붙으면 빠르게 타고 물을 먹으면 무거워져 지붕이 내려앉을 수 있습니다. 진입 대원 붕괴 위험.',
  },
  {
    id: 'guryong-mat-vinyl',
    name: '비닐·방수포·합판',
    location: '지붕·외벽',
    swatchHex: '#1e3a8a',
    accentHex: '#a855f7',
    fireBehavior: '녹으면서 검은 연기와 유독가스가 많이 나옵니다. 바람이 불면 옆집으로 빠르게 번집니다.',
  },
  {
    id: 'guryong-mat-lpg',
    name: 'LPG통 (난방·취사)',
    location: '집 앞·골목',
    swatchHex: '#9ca3af',
    accentHex: '#f59e0b',
    fireBehavior: '열을 받으면 폭발할 수 있습니다. 위치 확인 후 냉각·이동, 정면 접근 피하기.',
  },
];
