import test from 'node:test';
import assert from 'node:assert/strict';
import { createCoexIncidentState } from './coex-scenario.ts';
import { assessVictimSearch, victimSearchLines } from './victim-search.ts';
import { normalizeAnalysis } from './scene-video.ts';
import type { IncidentState, SceneRoom } from './incident-engine.ts';

const coex = () => createCoexIncidentState();
const nowOf = (s: IncidentState, min = 4) => Date.parse(s.scene.fireZones[0].reportedAt) + min * 60000;

function room(id: string, x: number, z: number, w: number, d: number, type: SceneRoom['type'], links: string[], name = id): SceneRoom {
  return { id, name, floor: -1, bounds: { x, z, width: w, depth: d }, type, connectedRoomIds: links, doors: [], windows: [], sourceIds: [] };
}

/** 동서 통로 끝 T자 갈림길: 북쪽(왼쪽)·남쪽(오른쪽) 막다른 방이 대칭 */
function tJunction(): IncidentState {
  const s = coex();
  s.scene.floors = [
    {
      level: -1,
      name: '지하1층',
      use: '시험',
      heightMeters: 4,
      elevationMeters: -4,
      sourceIds: [],
      rooms: [
        room('west', -20, 0, 10, 4, 'corridor', ['mid']),
        room('mid', -5, 0, 20, 4, 'corridor', ['west', 'junction']),
        room('junction', 10, 0, 6, 6, 'corridor', ['mid', 'north', 'south']),
        room('north', 10, -10, 6, 10, 'office', ['junction']),
        room('south', 10, 10, 6, 10, 'office', ['junction']),
      ],
    },
  ];
  s.scene.stairs = [];
  s.scene.fireZones = [{ ...s.scene.fireZones[0], roomId: 'west', floor: -1, hasFlames: true, flameIntensity: 0.6, smokeDensity: 0.3 }];
  s.peopleSummary = { totalReported: 1, floorOnlyCounts: {}, preciseRoomCounts: {}, unknownLocationCount: 0, notes: [], entries: [{ id: 'p', label: '성인 1명', count: 1, floor: -1, roomId: 'mid', provenance: 'caller_report' as never, buildingRevision: 1 }] };
  s.videoFeeds = [];
  s.clipReviews = [];
  return s;
}

test('코엑스: 신고 6명 → 식당 홀·중앙 통로가 상위, 확률 합 1, 위치 미상 화장실 일행은 추정 화장실에', () => {
  const s = coex();
  const v = assessVictimSearch(s, { now: nowOf(s) })!;
  assert.equal(v.totalReported, 6);
  const top2 = v.zones.slice(0, 2).map((z) => z.roomId).sort();
  assert.deepEqual(top2, ['b1-concourse', 'b1-dining']);
  const sum = v.zones.reduce((x, z) => x + z.probability, 0);
  assert.ok(Math.abs(sum - 1) < 0.02, `합 ${sum}`);
  const wc = v.zones.find((z) => z.virtual)!;
  assert.match(wc.name, /화장실 \(도면 미확인/);
  assert.ok(wc.probability > 0.02);
  assert.ok(v.stillInsideExpected > 0 && v.stillInsideExpected <= 6);
});

test('같은 입력이면 같은 결과 (고정 난수)', () => {
  const s = coex();
  const a = assessVictimSearch(s, { now: nowOf(s) })!;
  const b = assessVictimSearch(s, { now: nowOf(s) })!;
  assert.deepEqual(a.zones.map((z) => [z.roomId, z.probability]), b.zones.map((z) => [z.roomId, z.probability]));
});

test('무전 문구: 선착 구조대(삼성100) 호출, 상위 3구역, 검색 완료 보고 요청', () => {
  const s = coex();
  const v = assessVictimSearch(s, { now: nowOf(s) })!;
  assert.match(v.radio, /^삼성100, 삼성100, 여기 현장지휘대\. 구조대상자 우선 검색 구역 ①/);
  assert.match(v.radio, /③/);
  assert.match(v.radio, /검색 완료 구역은 무전 보고 바람\.$/);
  assert.ok(!/SOP/.test(v.radio), '무전에는 조항 번호를 넣지 않는다');
  assert.ok(v.basis.some((b) => b.startsWith('SOP 202')));
  assert.ok(victimSearchLines(v)[0].startsWith('구조대상자 6명'));
});

test('거동 불가 신고자는 신고 위치에 그대로', () => {
  const s = coex();
  s.peopleSummary = { ...s.peopleSummary, totalReported: 1, entries: [{ ...s.peopleSummary.entries[0], label: '휠체어 이용자 1명', count: 1, mobilityOrInjury: '거동 불가' }] };
  const v = assessVictimSearch(s, { now: nowOf(s) })!;
  assert.equal(v.zones[0].roomId, 'b1-dining');
  assert.ok(v.zones[0].probability > 0.99);
  assert.equal(v.zones[0].reasons[0].instinct, 'immobile');
  assert.equal(v.selfEvacuatedShare, 0);
});

test('좌회본능: 대칭 T자 갈림길에서 진행 방향 왼쪽(북쪽)에 더 많이 남는다', () => {
  const s = tJunction();
  const v = assessVictimSearch(s, { now: nowOf(s, 3), agentsPerPerson: 3000 })!;
  const p = (id: string) => v.zones.find((z) => z.roomId === id)?.probability ?? 0;
  assert.ok(p('north') > p('south') * 1.15, `북 ${p('north')} 남 ${p('south')}`);
  assert.ok(v.zones.find((z) => z.roomId === 'north')!.reasons.some((r) => r.instinct === 'left' || r.instinct === 'avoid'));
});

test('아동은 연기 찬 막다른 곳에 숨어 성인보다 더 많이 남는다', () => {
  const run = (label: string) => {
    const s = tJunction();
    s.scene.fireZones = [{ ...s.scene.fireZones[0], roomId: 'junction', smokeDensity: 0.6, hasFlames: false }, { ...s.scene.fireZones[0], id: 'z2', roomId: 'north', smokeDensity: 0.5, hasFlames: false }];
    s.scene.fireZones.push({ ...s.scene.fireZones[0], id: 'z3', roomId: 'west', hasFlames: true, smokeDensity: 0.4, flameIntensity: 0.6 });
    s.peopleSummary.entries = [{ ...s.peopleSummary.entries[0], roomId: 'north', label }];
    const v = assessVictimSearch(s, { now: nowOf(s, 3), agentsPerPerson: 2000 })!;
    return v.zones.find((z) => z.roomId === 'north');
  };
  const child = run('아동 1명');
  const adult = run('성인 1명');
  assert.ok((child?.probability ?? 0) > (adult?.probability ?? 0), `아동 ${child?.probability} 성인 ${adult?.probability}`);
  assert.ok(child!.reasons.some((r) => r.instinct === 'shelter'));
});

test('현장 영상에서 사람을 본 구역은 근거로 표시되고 검색 1순위', () => {
  const s = coex();
  s.videoFeeds = [
    {
      id: 'demo-phone-1',
      unit: '강남10',
      role: 'scene_video',
      floor: -1,
      locationLabel: '지하1층 북측 진입계단 아래',
      registeredAt: '',
      frameCount: 3,
      analysis: normalizeAnalysis({ summary: '', confidence: 0.8, victimsVisible: 1, victimNote: '중앙 통로 바닥', visibility: 'reduced' }, new Date().toISOString(), 'demo'),
    },
  ];
  const v = assessVictimSearch(s, { now: nowOf(s) })!;
  const z = v.zones.find((x) => x.roomId === 'b1-concourse')!;
  assert.match(z.evidence ?? '', /영상·강남10: 1명 목격/);
  assert.equal(v.searchOrder[0].roomId, 'b1-concourse');
  assert.match(v.searchOrder[0].text, /영상 확인/);
});

test('신고된 구조대상자가 없으면 계산하지 않는다', () => {
  const s = coex();
  s.peopleSummary = { ...s.peopleSummary, totalReported: 0, entries: [] };
  assert.equal(assessVictimSearch(s), null);
});
