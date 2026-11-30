import test from 'node:test';
import assert from 'node:assert/strict';
import {
  assessPlacement,
  classifyRoadName,
  reviewPlacements,
  roadWidth,
  isDownwind,
  type SiteContext,
  type HydrantPoint,
} from './vehicle-placement.ts';
import type { ResponseUnit } from './incident-engine.ts';
import { parseHydrantCsv, decodeCsv, hydrantsNear } from './hydrants.ts';
import { createCoexIncidentState } from './coex-scenario.ts';
import { applyPlacementReview } from './placement-review.ts';

const u = (callSign: string, kind: ResponseUnit['kind'], sec: number): ResponseUnit => ({
  callSign,
  kind,
  station: '',
  role: '',
  dispatchPhase: 'initial',
  routeDurationSeconds: sec,
});

const base: SiteContext = {
  buildingHeightM: 12,
  fireAboveGround: true,
  windFromDeg: 0,
  exhaustSides: [],
  pedestrianLevel: null,
  hydrants: [],
};

test('도로명 끝말로 대로·로·길 구분 (도로명주소법 시행령 제3조)', () => {
  assert.equal(classifyRoadName('영동대로'), '대로');
  assert.equal(classifyRoadName('봉은사로'), '로');
  assert.equal(classifyRoadName('테헤란로87길'), '길');
  assert.equal(classifyRoadName('봉은사로86길'), '길');
  assert.equal(classifyRoadName('도산대로45길'), '길');
  assert.equal(roadWidth({ name: '오금로51길' }).widthM, 4, '폭 모르는 길은 4m로 보수적 가정');
  assert.equal(roadWidth({ name: '오금로51길', widthM: 8 }).source, 'field');
});

test('좁은 골목: 펌프차 1대만 들어가도 통로 3m가 안 남으면 경고하고 넘치는 차는 대기', () => {
  const a = assessPlacement(
    {
      site: {
        road: { name: '오금로51길', widthM: 5, sidewalk: false },
        side: 'west',
        distanceToBuildingM: 15,
        toEntranceM: 10,
        curbLengthM: 18,
        turnaround: false,
      },
      coordinates: { lat: 37.5, lng: 127.1 },
      units: [u('송파펌프', 'pump', 300), u('송파탱크', 'tanker', 320), u('송파100', 'rescue', 400)],
      kind: 'truck_staging',
    },
    base
  );
  assert.equal(a.keepsPassage, false);
  assert.equal(a.capacity, 2);
  assert.deepEqual(a.overflow, ['송파100']);
  assert.equal(a.trafficImpact, '높음');
  assert.ok(a.warnings.some((w) => /통로 3m/.test(w)));
  assert.ok(a.warnings.some((w) => /회차/.test(w)));
  assert.ok(a.pedestrianControl.includes('우회'));
  assert.notEqual(a.verdict, '적합');
});

test('넓은 길에서 폭을 확인하면 통로가 남아 조건이 좋아진다', () => {
  const mk = (widthM?: number) =>
    assessPlacement(
      {
        site: { road: { name: '오금로51길', widthM, sidewalk: true }, side: 'north', distanceToBuildingM: 20, toEntranceM: 20, curbLengthM: 30, turnaround: true },
        coordinates: { lat: 37.5, lng: 127.1 },
        units: [u('송파펌프', 'pump', 300)],
        kind: 'truck_staging',
      },
      base
    );
  assert.equal(mk(undefined).keepsPassage, false);
  assert.equal(mk(8).keepsPassage, true);
  assert.ok(mk(8).score > mk(undefined).score);
});

test('간선도로는 바깥 차로만 통제하고 나머지 차로 통행 유지', () => {
  const a = assessPlacement(
    {
      site: { road: { name: '봉은사로', lanesEachWay: 3, sidewalk: true }, side: 'north', distanceToBuildingM: 30, toEntranceM: 30, curbLengthM: 40, turnaround: true },
      coordinates: { lat: 37.5, lng: 127.1 },
      units: [u('삼성펌프', 'pump', 300)],
      kind: 'truck_staging',
    },
    base
  );
  assert.equal(a.lanesBlocked, 1);
  assert.match(a.trafficControl, /나머지 2개 차로 통행 유지/);
  assert.match(a.pedestrianControl, /보도는 그대로/);
});

test('붕괴 거리·배기측·바람 아래쪽 경고', () => {
  const a = assessPlacement(
    {
      site: { road: { name: '테헤란로', lanesEachWay: 5, sidewalk: true }, side: 'south', distanceToBuildingM: 5, toEntranceM: 10, curbLengthM: 40, turnaround: true },
      coordinates: { lat: 37.5, lng: 127.1 },
      units: [u('지휘차', 'command', 300)],
      kind: 'truck_staging',
      isCommandPost: true,
    },
    { ...base, windFromDeg: 0, exhaustSides: ['south'] }
  );
  assert.ok(isDownwind('south', 0));
  assert.ok(a.warnings.some((w) => /붕괴/.test(w)));
  assert.ok(a.warnings.some((w) => /배기측/.test(w)));
  assert.equal(a.verdict, '부적합');
});

test('소화전: 펌프차마다 가까운 빈 소화전을 도착 순서대로 배정', () => {
  const hydrants: HydrantPoint[] = [
    { id: 'H1', lat: 37.5001, lng: 127.1, kind: '지상식', usable: true },
    { id: 'H2', lat: 37.5003, lng: 127.1, kind: '지하식', usable: true },
    { id: 'H3', lat: 37.5, lng: 127.1001, kind: '지상식', usable: false },
  ];
  const site = { road: { name: '봉은사로', lanesEachWay: 3, sidewalk: true }, side: 'north' as const, distanceToBuildingM: 30, toEntranceM: 30, curbLengthM: 40, turnaround: true };
  const r = reviewPlacements(
    [
      { id: 'a', label: 'A', type: 'truck_staging', coordinates: { lat: 37.5, lng: 127.1 }, units: [u('삼성펌프', 'pump', 300)], site },
      { id: 'b', label: 'B', type: 'truck_staging', coordinates: { lat: 37.5, lng: 127.1 }, units: [u('영동펌프', 'pump', 600)], site },
    ],
    { ...base, hydrants }
  );
  assert.ok(!r.a.hydrants.some((h) => h.hydrantId === 'H3'), '사용 불가 소화전 제외');
  assert.equal(r.a.hydrants.find((h) => h.assignedTo === '삼성펌프')?.hydrantId, 'H1');
  assert.equal(r.b.hydrants.find((h) => h.assignedTo === '영동펌프')?.hydrantId, 'H2');
  assert.match(r.a.waterSupply, /11m/);
});

test('소화전 CSV: 머리글로 열을 찾고 EUC-KR도 읽는다', () => {
  const csv = '시설유형,시군구명,주소,위도,경도,상세위치,안전센터명,사용가능여부,데이터기준일자\n지상식,강남구,"삼성동 159, 앞",37.5130,127.0590,북문 앞,삼성119안전센터,Y,2025-12-31\n지하식,강남구,삼성동,37.5200,127.0700,,삼성119안전센터,N,2025-12-31\n,,,,,,,,\n';
  const p = parseHydrantCsv(csv);
  assert.equal(p.items.length, 2);
  assert.equal(p.items[0].kind, '지상식');
  assert.equal(p.items[0].usable, true);
  assert.equal(p.items[1].usable, false);
  assert.equal(p.basisDate, '2025-12-31');
  assert.equal(hydrantsNear(p.items, { lat: 37.513, lng: 127.059 }, 300).length, 1);
  const euc = new Uint8Array([0xc0, 0xa7, 0xb5, 0xb5, 0x2c, 0xb0, 0xe6, 0xb5, 0xb5]); // "위도,경도"
  assert.equal(decodeCsv(euc), '위도,경도');
});

test('코엑스: 서문 이면도로는 폭 미확인이라 조건부 이하, 넘치는 차량은 대기 위치 제안', () => {
  const s = applyPlacementReview(createCoexIncidentState());
  const west = s.scene.stagingCandidates.find((x) => x.id === 'stg-west')!;
  const north = s.scene.stagingCandidates.find((x) => x.id === 'stg-north')!;
  const south = s.scene.stagingCandidates.find((x) => x.id === 'stg-south')!;
  assert.equal(west.placement?.roadClass, '길');
  assert.equal(west.placement?.widthSource, 'road_class_min');
  assert.equal(west.placement?.keepsPassage, false);
  assert.ok(west.placement!.overflow.length >= 1);
  assert.ok(west.placement!.warnings.some((w) => /대기 위치 제안/.test(w)));
  assert.equal(north.placement?.roadClass, '로');
  assert.ok(north.placement!.score > west.placement!.score);
  assert.ok(south.placement!.warnings.some((w) => /배기측/.test(w)));
  assert.match(north.placement!.waterSupply, /소화전 자료 미연결/);
});
