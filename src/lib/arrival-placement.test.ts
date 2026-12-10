import test from 'node:test';
import assert from 'node:assert/strict';
import { buildArrivalGuide, STAGING_AREA_ID, type ArrivalRecord } from './arrival-placement.ts';
import { createGuryongIncidentState } from './guryong-scenario.ts';
import { createCoexIncidentState } from './coex-scenario.ts';
import { siteContextFromState } from './placement-review.ts';
import type { IncidentState } from './incident-engine.ts';

function guide(state: IncidentState, arrivals: Record<string, ArrivalRecord> = {}) {
  const st = { ...state, weather: { ...state.weather, windDirectionFromDeg: 315 } };
  return buildArrivalGuide({ stagingCandidates: st.scene.stagingCandidates, ctx: siteContextFromState(st), arrivals });
}
const at = (sec: number) => new Date(Date.UTC(2026, 11, 6, 9, 0, sec)).toISOString();

test('선착대는 도착 예정 1번 차량, 나머지는 후착대', () => {
  const g = guide(createGuryongIncidentState());
  assert.equal(g.items[0].tag, '선착대');
  assert.equal(g.firstDue, '개포펌프');
  assert.equal(g.firstDueArrived, false);
  assert.ok(g.items.slice(1).every((i) => i.tag === '후착대'));
});

test('선착 펌프차는 마을 입구에서 공격, 정면은 구조대 자리로 비운다 (SOP 213 2.2)', () => {
  const g = guide(createGuryongIncidentState());
  const first = g.items[0];
  assert.equal(first.duty, 'attack');
  assert.equal(first.slotId, 'stg-gr-entry');
  assert.match(first.position, /정면.*비움/);
  const rescue = g.items.find((i) => i.callSign === '삼성100')!;
  assert.equal(rescue.slotId, 'stg-gr-entry');
  assert.match(rescue.position, /비워 둔 진입구 정면/);
});

test('구급차만 임시응급의료소 자리를 쓴다', () => {
  const g = guide(createGuryongIncidentState());
  for (const i of g.items) {
    if (i.slotId === 'stg-gr-med') assert.equal(i.kind, 'ambulance', `${i.callSign}가 의료소 자리`);
    if (i.kind === 'ambulance') assert.equal(i.slotId, 'stg-gr-med');
  }
});

test('폭 4m 막다른 마을길로는 펌프차를 보내지 않는다 (회전 진입 불가)', () => {
  const g = guide(createGuryongIncidentState());
  const east = g.items.filter((i) => i.slotId === 'stg-gr-east');
  assert.ok(east.every((i) => i.kind !== 'pump' && i.kind !== 'tanker' && i.kind !== 'rescue'));
  const yd = g.items.find((i) => i.callSign === '영동펌프')!;
  assert.ok(yd.changedFromPlan);
  assert.ok(yd.cautions.some((c) => /지령 위치/.test(c)));
});

test('같은 자리에 이어 세우는 차는 새로 도로를 막지 않는다 (시민 통행)', () => {
  const g = guide(createGuryongIncidentState());
  const bySlot = new Map<string, number>();
  for (const i of g.items) {
    if (!i.slotId) continue;
    const n = (bySlot.get(i.slotId) ?? 0) + 1;
    bySlot.set(i.slotId, n);
    assert.equal(i.newClosure, n === 1, `${i.callSign} ${i.slotId} ${n}번째`);
  }
  // 큰길(양재대로)은 바깥 차로만 — 나머지 차로 통행 유지
  const cmd = g.slots.find((s) => s.slotId === 'stg-gr-command')!;
  assert.match(cmd.trafficControl, /나머지 \d개 차로 통행 유지/);
});

test('먼저 도착한 차가 선착대가 되고, 그 자리를 고정한 뒤 후착대 안내를 다시 계산한다', () => {
  const state = createGuryongIncidentState();
  const g = guide(state, {
    수서펌프: { callSign: '수서펌프', status: 'arrived', arrivedAt: at(0), slotId: 'stg-gr-entry' },
  });
  assert.equal(g.firstDue, '수서펌프');
  assert.equal(g.firstDueArrived, true);
  assert.equal(g.items[0].duty, 'attack');
  assert.equal(g.items[0].status, 'arrived');
  const gaepo = g.items.find((i) => i.callSign === '개포펌프')!;
  assert.equal(gaepo.tag, '후착대');
  assert.notEqual(gaepo.duty, 'attack');
  assert.equal(g.nextUp, g.items[1].callSign);
});

test('안내와 다른 자리에 세우면 그 자리로 고정하고 표시한다', () => {
  const g = guide(createGuryongIncidentState(), {
    개포펌프: { callSign: '개포펌프', status: 'placed', arrivedAt: at(0), placedAt: at(30), slotId: 'stg-gr-west', offPlan: true },
  });
  const first = g.items[0];
  assert.equal(first.slotId, 'stg-gr-west');
  assert.equal(first.status, 'placed');
  assert.ok(first.cautions.some((c) => /안내와 다른 자리/.test(c)));
});

test('무전 문안: 호출명·지휘관·임무가 들어가고 "이상"으로 끝난다', () => {
  const g = guide(createGuryongIncidentState());
  const r = g.items[0].radio;
  assert.match(r, /^개포펌프, 강남10\./);
  assert.match(r, /임무 화점 진압/);
  assert.match(r, /이상\.$/);
  const self = g.items.find((i) => i.callSign === '강남10')!;
  assert.match(self.radio, /^\[강남10 자체 배치\]/);
});

test('코엑스: 화재조사차는 자원대기소, RIT 펌프차는 지휘소 옆', () => {
  const g = guide(createCoexIncidentState());
  const inv = g.items.find((i) => i.callSign === '강남15')!;
  assert.equal(inv.slotId, STAGING_AREA_ID);
  assert.match(inv.slotLabel, /자원대기소/);
  const rit = g.items.find((i) => i.callSign === '세곡펌프')!;
  assert.equal(rit.duty, 'rit');
  assert.equal(rit.slotId, 'stg-command');
  // 배기측(남측)에는 선착 공격 차량을 보내지 않는다
  const attack = g.items.find((i) => i.duty === 'attack')!;
  assert.notEqual(attack.slotId, 'stg-south');
});

test('도로 정보가 없는 자리도 안내는 하되 확인 필요로 표시한다', () => {
  const state = createGuryongIncidentState();
  const stripped = state.scene.stagingCandidates.map((s) => ({ ...s, site: undefined }));
  const g = buildArrivalGuide({
    stagingCandidates: stripped,
    ctx: siteContextFromState(state),
    arrivals: {},
  });
  assert.equal(g.missingRoadInfo, true);
  assert.ok(g.items.every((i) => i.slotId));
  assert.ok(g.items[0].cautions.some((c) => /도로 정보 없음/.test(c)));
});
