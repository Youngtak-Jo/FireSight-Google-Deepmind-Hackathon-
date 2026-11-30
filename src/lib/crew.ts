/**
 * 차량별 탑승 대원·인원·업무
 *
 * 운전대원(현장) 확인 사항:
 *  - 지휘차(조사관 동승 없음): 현장대응단장(현장지휘관)·운전대원·통신 담당(지휘보조·상황관리)·안전담당 4명.
 *  - 현장영상 담당은 지휘차 운전대원이 겸하는 경우가 일반적이다.
 *  - 화재조사관이 3명인 소방서는 화재조사차가 따로 출동하고,
 *    2명인 소방서는 화재조사관이 지휘차에 같이 탄다.
 *  - 강남소방서는 화재조사관 3명 → 화재조사차가 같이 출동한다.
 * 그 밖의 인원·업무는 일반적인 구성(가정)이며 소방서마다 다를 수 있다.
 */
import type { ResponseUnit, ResponseUnitKind } from './incident-engine.ts';

export interface CrewSeat {
  role: string;
  count: number;
  duties: string[];
  /** 현장 운전대원이 확인해 준 내용인지 (false = 일반값 가정) */
  confirmed: boolean;
}

/** 소방서별 화재조사관 수 (확인된 곳만) */
export const STATION_FIRE_INVESTIGATORS: Record<string, 2 | 3> = {
  강남소방서: 3,
};

export function investigatorsOf(station: string): 2 | 3 | undefined {
  const key = Object.keys(STATION_FIRE_INVESTIGATORS).find((k) => station.includes(k));
  return key ? STATION_FIRE_INVESTIGATORS[key] : undefined;
}

/** 화재조사관 3명인 소방서만 화재조사차를 따로 띄운다 */
export function hasInvestigationCar(station: string): boolean {
  return investigatorsOf(station) === 3;
}

const INVESTIGATOR_DUTIES = [
  '발화 지점·연소 흔적 보존 요청 (불필요한 파괴·과잉 주수 자제 협조)',
  '관계자·목격자 진술, CCTV·고프로·현장 영상 확보',
  '잔화 정리 후 현장 감식, 화재현장조사서 작성',
];

export const CREW_TEMPLATES: Record<ResponseUnitKind, CrewSeat[]> = {
  pump: [
    { role: '팀장(선임)', count: 1, duties: ['진입 여부 판단', '지휘관 무전 수령·복창, 진행 상황 보고'], confirmed: false },
    { role: '운전대원(기관원)', count: 1, duties: ['MDT 긴급 경로로 출동 운전', '차량 배치', '소화전 점령·급수 연결', '펌프 조작·방수압 관리'], confirmed: false },
    { role: '진압대원(관창수·보조)', count: 2, duties: ['호스 전개', '2인 1조 진입·방수', '인명검색 보조', '고프로 기록'], confirmed: false },
  ],
  tanker: [{ role: '운전대원', count: 1, duties: ['펌프차 중계 급수', '소화전 점령', '수원 부족 시 왕복 급수'], confirmed: false }],
  rescue: [
    { role: '구조대장(팀장)', count: 1, duties: ['구조 방법 결정', '진입 인원·시간 관리, 지휘관 보고'], confirmed: false },
    { role: '운전대원', count: 1, duties: ['출동 운전·차량 배치', '구조 장비 지원'], confirmed: false },
    { role: '구조대원', count: 3, duties: ['인명검색·구조', '문 개방·파괴', '구조대상자 반출·인계', '고프로 기록'], confirmed: false },
  ],
  ambulance: [
    { role: '구급대원(응급구조사·간호사)', count: 2, duties: ['중증도 분류', '응급처치', '의료지도 요청'], confirmed: false },
    { role: '운전대원', count: 1, duties: ['출동·병원 이송 운전 (MDT 병원 이송 경로)', '처치 보조'], confirmed: false },
  ],
  command: [
    { role: '현장대응단장 (현장지휘관)', count: 1, duties: ['지휘선언', '출동대 임무 부여·재지휘', '대응 단계 판단'], confirmed: true },
    {
      role: '운전대원 (현장영상 담당 겸임)',
      count: 1,
      duties: ['지휘차 운전·현장지휘소 배치', '휴대폰 현장영상 촬영·송출 (FireSight 영상 관제)'],
      confirmed: true,
    },
    {
      role: '통신 담당 (지휘보조·상황관리)',
      count: 1,
      duties: ['무전 송수신·지시 전달·복창 확인 (SOP 103 2.1)', '상황판·지휘 기록 (SOP 103 2.14)', 'FireSight 재지휘 경보 무전 전달'],
      confirmed: true,
    },
    {
      role: '안전담당',
      count: 1,
      duties: ['진입대원 현황·공기호흡기 교대 관리 (SOP 201 3.7)', '위험 징후 감시·긴급탈출 판단 (SOP 104)', 'FireSight 영상 위험 경보 확인'],
      confirmed: true,
    },
  ],
  investigation: [{ role: '화재조사관', count: 3, duties: ['화재조사차 운전', ...INVESTIGATOR_DUTIES], confirmed: true }],
};

/** 이 출동대의 탑승 구성 (소방서 화재조사관 수 반영) */
export function crewFor(unit: Pick<ResponseUnit, 'kind' | 'station'>): CrewSeat[] {
  const seats = CREW_TEMPLATES[unit.kind].map((s) => ({ ...s, duties: [...s.duties] }));
  if (unit.kind === 'command') {
    const inv = investigatorsOf(unit.station);
    if (inv === 2) seats.push({ role: '화재조사관 (지휘차 동승)', count: 2, duties: INVESTIGATOR_DUTIES, confirmed: true });
  }
  return seats;
}

export const crewCount = (seats: CrewSeat[]) => seats.reduce((n, s) => n + s.count, 0);

/** 출동 편성표용 짧은 표기 — 예: "팀장·운전·진압2 (4명)" */
export function crewShort(unit: Pick<ResponseUnit, 'kind' | 'station'>): string {
  const seats = crewFor(unit);
  const short = (r: string) =>
    r.startsWith('운전대원 (현장영상')
      ? '운전·영상'
      : r.startsWith('화재조사관 (지휘차')
        ? '조사관'
        : r.startsWith('현장대응단장')
          ? '대응단장'
          : r.replace(/\(.*\)/, '').trim().replace(/대원$/, '').replace(/\s?담당$/, '');
  return `${seats.map((s) => `${short(s.role)}${s.count > 1 ? s.count : ''}`).join('·')} (${crewCount(seats)}명)`;
}
