import test from 'node:test';
import assert from 'node:assert/strict';
import { createCoexIncidentState } from './coex-scenario.ts';
import { assessTactics, briefingText, compass16, signsFromText } from './fire-tactics.ts';
import type { IncidentState } from './incident-engine.ts';

const NOW = Date.parse('2026-11-30T05:00:00Z');

function coex(): IncidentState {
  return createCoexIncidentState();
}

/** 지상 2층 주택, 창문 있음, 구조대상자 없음 */
function house(patch: (s: IncidentState) => void = () => {}): IncidentState {
  const s = coex();
  s.building = { ...s.building!, name: '시험 주택', use: '단독주택', constructionType: '벽돌조', floorCount: 2 };
  const room = {
    id: 'r1',
    name: '2층 안방',
    floor: 2,
    bounds: { x: 0, z: 0, width: 4, depth: 4 },
    type: 'office' as const,
    connectedRoomIds: [],
    doors: [],
    windows: [{ id: 'w1', wall: 'south' as const, offset: 0, width: 1.2 }],
    sourceIds: [],
    materials: ['침구·매트리스', '목재 가구'],
  };
  s.scene = {
    ...s.scene,
    floors: [{ level: 2, name: '2층', use: '주거', heightMeters: 2.6, elevationMeters: 2.6, rooms: [room], sourceIds: [] }],
    stairs: [],
    fireZones: [
      {
        id: 'z1', floor: 2, roomId: 'r1', areaLabel: '2층 안방', position: [0, 3, 0], radiusMeters: 2,
        hasFlames: true, flameIntensity: 0.6, smokeDensity: 0.6, smokeColor: 'black',
        provenance: 'observation', reportedAt: new Date(NOW - 5 * 60000).toISOString(), buildingRevision: 1,
      },
    ],
    scenarioAssumptions: { fuelAssumptions: '', compartmentAssumptions: '', openingsAssumptions: '', ventilationAssumptions: '', suppressionAssumptions: '' },
  };
  s.facts = [];
  s.timeline = [];
  s.peopleSummary = { totalReported: 0, floorOnlyCounts: {}, preciseRoomCounts: {}, unknownLocationCount: 0, entries: [], notes: [] };
  s.weather = { ...s.weather, windDirectionFromDeg: 270, windSpeedKmh: 36, windGustKmh: 50, relativeHumidity: 25 };
  patch(s);
  return s;
}

test('방위: 0°=북, 338°=북북서, 270°=서', () => {
  assert.equal(compass16(0), '북');
  assert.equal(compass16(338), '북북서');
  assert.equal(compass16(270), '서');
  assert.equal(compass16(-90), '서');
});

test('코엑스: 지하 주방 화재 — 부분 밀폐·성장기·구조대상자 6명·공격 전략', () => {
  const a = assessTactics(coex(), undefined, NOW)!;
  assert.equal(a.enclosure.value, 'partial');
  assert.equal(a.stage.value, 'growth');
  assert.equal(a.victims.count, 6);
  assert.equal(a.victims.unknownLocation, 2);
  assert.equal(a.strategy.value, 'offensive');
  assert.match(a.cause.summary, /식용유.*덕트/);
  assert.equal(a.fuelLoad, '높음');
  assert.ok(a.toxicGases.includes('시안화수소(HCN)'));
});

test('코엑스: 진압 기법 — 구조 엄호·급기측 진입·문 통제·식용유 직사주수 금지·고발포 보류', () => {
  const a = assessTactics(coex(), undefined, NOW)!;
  const ids = a.tactics.map((t) => t.id);
  for (const id of ['rescue_cover', 'supply_side', 'door_control', 'direct_attack', 'k_class', 'gas_shut', 'duct', 'mist_not_foam']) {
    assert.ok(ids.includes(id), `${id} 없음`);
  }
  assert.ok(!ids.includes('high_expansion'), '구조대상자가 있으면 고발포 주입을 권하지 않는다');
  assert.equal(a.tactics[0].priority, 1);
  for (const t of a.tactics) assert.ok(t.basis.length > 0, `${t.id} 근거 없음`);
});

test('코엑스: 구조대 위험요인 — 보고된 연기 하강으로 플래시오버 높음, 백드래프트·FGI 포함', () => {
  const a = assessTactics(coex(), undefined, NOW)!;
  const fo = a.crewRisks.find((r) => r.id === 'flashover')!;
  assert.equal(fo.level, 'high');
  assert.ok(fo.observed.length > 0);
  assert.ok(a.crewRisks.some((r) => r.id === 'backdraft'));
  assert.ok(a.crewRisks.some((r) => r.id === 'fgi'));
  assert.ok(a.crewRisks.some((r) => r.id === 'gas'));
  for (const r of a.crewRisks) assert.ok(r.basis.every((b) => /^SOP \d{3}/.test(b)), `${r.id} 근거 형식`);
});

test('현장 징후 보고(맥동·휘파람)는 백드래프트를 높음으로 올리고 전략을 공격적 방어로 바꾼다', () => {
  const s = coex();
  const a = assessTactics(s, { signs: ['pulsing_smoke', 'whistling'], enclosure: 'sealed' }, NOW)!;
  const bd = a.crewRisks.find((r) => r.id === 'backdraft')!;
  assert.equal(bd.level, 'high');
  assert.equal(bd.observed.length, 2);
  assert.equal(a.enclosure.source, 'field');
  assert.equal(a.strategy.value, 'offensive_defense');
  assert.equal(a.crewRisks[0].level, 'high');
});

test('밀폐 + 불꽃 없는 검은 연기 → 훈소 판단, 상부 배연·하부 개방 금지', () => {
  const s = coex();
  s.scene.fireZones = s.scene.fireZones.map((z) => ({ ...z, hasFlames: false, flameIntensity: 0, smokeColor: 'black', smokeDensity: 0.9 }));
  const a = assessTactics(s, { signs: [], enclosure: 'sealed' }, NOW)!;
  assert.equal(a.stage.value, 'smoldering');
  assert.ok(a.tactics.some((t) => t.id === 'vertical_vent'));
  assert.equal(a.crewRisks.find((r) => r.id === 'backdraft')!.level, 'high');
});

test('지상 주택: 창문 있음 → 개방, 바람을 등진 서쪽 공격·풍하 동쪽 경계, 돌풍·건조 경고', () => {
  const a = assessTactics(house(), undefined, NOW)!;
  assert.equal(a.enclosure.value, 'open');
  assert.equal(a.victims.count, 0);
  assert.equal(a.strategy.value, 'offensive');
  const up = a.tactics.find((t) => t.id === 'upwind')!;
  assert.match(up.title, /서쪽/);
  assert.match(up.detail, /동쪽/);
  assert.ok(a.weather.notes.some((n) => /돌풍/.test(n)));
  assert.ok(a.weather.notes.some((n) => /건조/.test(n)));
  assert.ok(!a.tactics.some((t) => t.id === 'supply_side'), '지상 화재에는 지하 급기측 원칙을 붙이지 않는다');
});

test('균열음 보고 + 구조대상자 없음 → 방어 전략, 외부 확대 방지 1순위', () => {
  const a = assessTactics(house(), { signs: ['cracking'] }, NOW)!;
  assert.equal(a.crewRisks.find((r) => r.id === 'collapse')!.level, 'high');
  assert.equal(a.strategy.value, 'defensive');
  assert.equal(a.tactics[0].priority, 1);
  assert.ok(a.tactics.some((t) => t.id === 'exposure' && t.priority === 1));
});

test('리튬 배터리 → 감전 높음·전원 차단 후 주수 (SOP 238)', () => {
  const s = house((x) => {
    x.scene.floors[0].rooms[0].materials = ['ESS 리튬이온 배터리 랙'];
  });
  const a = assessTactics(s, undefined, NOW)!;
  assert.ok(a.fuels.some((f) => f.label === '리튬이온 배터리'));
  assert.equal(a.crewRisks.find((r) => r.id === 'electric')!.level, 'high');
  assert.ok(a.tactics.find((t) => t.id === 'power_off')!.basis.some((b) => b.startsWith('SOP 238')));
  assert.ok(a.toxicGases.includes('불화수소(HF)'));
});

test('보고 글에서 징후를 찾는다', () => {
  assert.deepEqual(signsFromText('중앙 통로 연기 하강'), ['smoke_lowering']);
  assert.ok(signsFromText('문틈에서 휘파람 소리, 손잡이가 뜨겁다').includes('whistling'));
  assert.ok(signsFromText('열화상 천장 380℃').includes('thermal_350'));
  assert.deepEqual(signsFromText('특이사항 없음'), []);
});

test('브리핑: 진압대 권고·구조대 위험요인·근거·주의 문구, 네이버웍스 한 메시지 분량', () => {
  const a = assessTactics(coex(), undefined, NOW)!;
  const t = briefingText(a);
  assert.match(t, /■ 진압대 권고/);
  assert.match(t, /■ 구조대 위험요인/);
  assert.match(t, /플래시오버/);
  assert.match(t, /SOP 210/);
  assert.match(t, /최종 결정은 현장지휘관/);
  assert.ok(t.length < 2000, `길이 ${t.length}`);
});

test('화재 정보가 없으면 분석하지 않는다', () => {
  const s = coex();
  s.scene.fireZones = [];
  assert.equal(assessTactics(s, undefined, NOW), null);
});
