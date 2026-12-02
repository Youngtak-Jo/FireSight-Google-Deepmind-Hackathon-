/**
 * 소방 차량 옆모습 그림 (FireSight 자체 그림 — 실제 기관 로고·상표는 넣지 않음)
 * 색: 화재 = 빨강, 구조 = 주황 띠, 구급 = 흰색 + 빨간 띠 (소방 표준 도색에 쓰는 빨강·주황·흰색 계열)
 * 모든 차량은 오른쪽을 보고 달린다. viewBox 0 0 120 54.
 */
import type { ResponseUnitKind } from '../lib/incident-engine';

export type VehicleArtKind = ResponseUnitKind | 'ladder';

export const VEHICLE_KIND_LABEL: Record<VehicleArtKind, string> = {
  pump: '펌프차',
  tanker: '물탱크차',
  ladder: '고가사다리차',
  rescue: '구조공작차',
  ambulance: '구급차',
  command: '지휘차',
  investigation: '화재조사차',
};

const RED = '#d7261e';
const RED_D = '#a3170f';
const GLASS = '#bfe0f5';
const TIRE = '#27272a';
const HUB = '#a1a1aa';
const STRIPE_Y = '#f5c518';
const ORANGE = '#f28c1e';

function Wheel({ x }: { x: number }) {
  return (
    <g>
      <circle cx={x} cy={44} r={7} fill={TIRE} />
      <circle cx={x} cy={44} r={3} fill={HUB} />
    </g>
  );
}

function LightBar({ x, y, w = 14 }: { x: number; y: number; w?: number }) {
  return (
    <g>
      <rect x={x} y={y} width={w / 2} height={3.5} rx={1} fill="#e11d48" />
      <rect x={x + w / 2} y={y} width={w / 2} height={3.5} rx={1} fill="#2563eb" />
    </g>
  );
}

/** 운전석 (오른쪽 앞) */
function Cab({ x, color = RED, w = 26 }: { x: number; color?: string; w?: number }) {
  return (
    <g>
      <path d={`M${x},14 h${w - 8} q6,0 8,8 v18 h-${w} z`} fill={color} />
      <path d={`M${x + 4},17 h${w - 13} q4,0 5.5,6 v3 h-${w - 7.5} z`} fill={GLASS} />
      <rect x={x + w - 3} y={34} width={3} height={3} fill="#fde68a" />
    </g>
  );
}

function Body({ kind }: { kind: VehicleArtKind }) {
  switch (kind) {
    case 'pump':
      return (
        <g>
          <rect x={6} y={12} width={78} height={28} rx={2} fill={RED} />
          {[16, 30, 44, 58, 72].map((x) => (
            <rect key={x} x={x - 6} y={15} width={12} height={16} rx={1} fill={RED_D} opacity={0.55} />
          ))}
          <rect x={8} y={7} width={70} height={3} rx={1} fill="#d4d4d8" />
          {[14, 26, 38, 50, 62, 74].map((x) => (
            <rect key={x} x={x} y={7} width={1.5} height={3} fill="#71717a" />
          ))}
          <rect x={6} y={33} width={106} height={3} fill={STRIPE_Y} />
          <text x={30} y={28} fontSize={9} fontWeight={800} fill="#fff">
            119
          </text>
          <Cab x={84} />
          <LightBar x={88} y={10} />
        </g>
      );
    case 'tanker':
      return (
        <g>
          <rect x={6} y={30} width={80} height={10} fill={RED_D} />
          <rect x={8} y={12} width={76} height={20} rx={10} fill={RED} />
          <rect x={8} y={20} width={76} height={2} fill="#fff" opacity={0.35} />
          <rect x={6} y={34} width={106} height={3} fill={STRIPE_Y} />
          <text x={34} y={28} fontSize={8} fontWeight={800} fill="#fff">
            물탱크
          </text>
          <Cab x={84} />
          <LightBar x={88} y={10} />
        </g>
      );
    case 'ladder':
      return (
        <g>
          <rect x={6} y={18} width={78} height={22} rx={2} fill={RED} />
          <rect x={6} y={33} width={106} height={3} fill={STRIPE_Y} />
          <g>
            <rect x={-2} y={9} width={104} height={2} fill="#d4d4d8" />
            <rect x={-2} y={14} width={104} height={2} fill="#d4d4d8" />
            {Array.from({ length: 14 }, (_, i) => (
              <rect key={i} x={i * 7.5} y={9} width={1.4} height={7} fill="#a1a1aa" />
            ))}
          </g>
          <rect x={70} y={16} width={10} height={4} fill="#71717a" />
          <Cab x={84} />
          <LightBar x={88} y={10} />
        </g>
      );
    case 'rescue':
      return (
        <g>
          <rect x={6} y={12} width={78} height={28} rx={2} fill={RED} />
          <rect x={6} y={30} width={106} height={6} fill={ORANGE} />
          <rect x={10} y={6} width={30} height={6} rx={1} fill="#52525b" />
          <rect x={44} y={8} width={26} height={4} rx={1} fill="#71717a" />
          <text x={14} y={26} fontSize={9} fontWeight={800} fill="#fff">
            구조 119
          </text>
          <Cab x={84} />
          <LightBar x={88} y={10} />
        </g>
      );
    case 'ambulance':
      return (
        <g>
          <path d="M6,10 h76 v30 h-76 z" fill="#fafafa" stroke="#a1a1aa" strokeWidth={0.8} />
          <path d="M82,16 h14 q8,0 11,10 v14 h-25 z" fill="#fafafa" stroke="#a1a1aa" strokeWidth={0.8} />
          <path d="M86,19 h10 q5,0 7,6 v2 h-17 z" fill={GLASS} />
          <rect x={6} y={30} width={101} height={4} fill={RED} />
          <rect x={6} y={25} width={101} height={2} fill={ORANGE} />
          <rect x={22} y={13} width={4} height={11} fill={RED} />
          <rect x={18.5} y={16.5} width={11} height={4} fill={RED} />
          <text x={38} y={22} fontSize={8.5} fontWeight={800} fill={RED}>
            119 구급
          </text>
          <LightBar x={60} y={6.5} w={18} />
          <rect x={104} y={35} width={3} height={3} fill="#fde68a" />
        </g>
      );
    case 'command':
      return (
        <g>
          <path d="M8,10 h90 q10,0 12,12 v18 h-102 z" fill={RED} />
          {[14, 30, 46, 62, 78].map((x) => (
            <rect key={x} x={x} y={14} width={13} height={9} rx={1} fill={GLASS} />
          ))}
          <path d="M94,14 h3 q8,0 10,10 v2 h-13 z" fill={GLASS} />
          <rect x={8} y={25} width={102} height={2.5} fill="#fff" />
          <LightBar x={46} y={6.5} w={18} />
          <rect x={106} y={34} width={3} height={3} fill="#fde68a" />
          <text x={40} y={35} fontSize={6.5} fontWeight={800} fill="#fff">
            현장지휘 10
          </text>
        </g>
      );
    case 'investigation':
    default:
      // 화재조사차: 노란색 소형 SUV
      return (
        <g>
          <path d="M16,24 l10,-11 h44 q6,0 10,6 l6,5 h10 q8,0 9,8 v8 h-89 z" fill="#f5c518" stroke="#b8860b" strokeWidth={0.8} />
          <path d="M29,15.5 h17 v8 h-24 z" fill={GLASS} />
          <path d="M49,15.5 h20 q4,0 7,4 l3,4 h-30 z" fill={GLASS} />
          <rect x={30} y={9} width={34} height={2.5} rx={1} fill="#52525b" />
          <LightBar x={40} y={5.5} />
          <rect x={16} y={31} width={89} height={3} fill={RED} />
          <text x={24} y={30} fontSize={6.5} fontWeight={800} fill="#7c2d12">
            화재조사 15
          </text>
          <rect x={101} y={27} width={3} height={3} fill="#fde68a" />
        </g>
      );
  }
}

const WHEELS: Record<VehicleArtKind, number[]> = {
  pump: [22, 64, 96],
  tanker: [22, 64, 96],
  ladder: [22, 64, 96],
  rescue: [22, 64, 96],
  ambulance: [24, 92],
  command: [26, 92],
  investigation: [32, 88],
};

export function VehicleArt({ kind: rawKind, className, title, width = 120 }: { kind: VehicleArtKind; className?: string; title?: string; width?: number }) {
  const kind: VehicleArtKind = rawKind in WHEELS ? rawKind : 'pump';
  return (
    <svg viewBox="-4 0 124 54" width={width} height={(width * 54) / 124} className={className} role="img" aria-label={title ?? VEHICLE_KIND_LABEL[kind]}>
      <rect x={0} y={50} width={116} height={1.5} rx={0.75} fill="#000" opacity={0.12} />
      <Body kind={kind} />
      {WHEELS[kind].map((x) => (
        <Wheel key={x} x={x} />
      ))}
    </svg>
  );
}

/** 호출명 판 + 차량 그림 */
export function VehicleBadge({ kind, callSign, sub, width = 96 }: { kind: VehicleArtKind; callSign: string; sub?: string; width?: number }) {
  return (
    <div className="flex flex-col items-center gap-0.5">
      <VehicleArt kind={kind} width={width} title={`${callSign} ${VEHICLE_KIND_LABEL[kind]}`} />
      <span className="rounded-xs border border-zinc-700 bg-zinc-950 px-1.5 text-[11px] font-bold text-zinc-100">{callSign}</span>
      {sub && <span className="text-[10px] text-zinc-500">{sub}</span>}
    </div>
  );
}

/** 서울 무선 호출명 끝말로 차량 종류 추정 (삼성펌프·삼성탱크·삼성100·삼성구급·강남10·강남15) */
export function unitKindFromName(text: string): { unit: string; kind: VehicleArtKind } | null {
  const m = text.match(/([가-힣]{1,4})(펌프|탱크|구급|100|10|15)(?![0-9])/);
  if (!m) return null;
  const tail = m[2];
  const kind: VehicleArtKind = tail === '펌프' ? 'pump' : tail === '탱크' ? 'tanker' : tail === '구급' ? 'ambulance' : tail === '100' ? 'rescue' : tail === '10' ? 'command' : 'investigation';
  return { unit: m[1] + tail, kind };
}
