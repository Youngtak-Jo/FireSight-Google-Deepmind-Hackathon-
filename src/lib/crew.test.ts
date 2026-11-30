import test from 'node:test';
import assert from 'node:assert/strict';
import { crewFor, crewCount, crewShort, hasInvestigationCar, investigatorsOf, commandCallSign, investigationCallSign, COMMAND_CAR_SEATS } from './crew.ts';
import { ALL_COEX_UNITS } from './coex-dispatch.ts';

test('지휘차 운전대원이 현장영상 담당을 겸한다', () => {
  const seats = crewFor({ kind: 'command', station: '강남소방서 (테헤란로 629)' });
  const driver = seats.find((s) => s.role.startsWith('운전대원'))!;
  assert.match(driver.role, /현장영상 담당 겸임/);
  assert.ok(driver.duties.some((d) => /현장영상 촬영·송출/.test(d)));
  assert.equal(driver.confirmed, true);
});

test('지휘차(조사관 없음): 현장대응단장·운전대원·통신 담당·안전담당 4명', () => {
  const cmd = crewFor({ kind: 'command', station: '강남소방서' });
  assert.equal(crewCount(cmd), 4);
  assert.deepEqual(
    cmd.map((s) => s.role.split(' ')[0]),
    ['현장대응단장', '운전대원', '통신', '안전담당']
  );
  assert.ok(cmd.every((s) => s.confirmed));
});

test('화재조사관 3명인 강남소방서는 화재조사차가 따로 출동하고 지휘차에는 동승하지 않는다', () => {
  assert.equal(investigatorsOf('강남소방서 (테헤란로 629)'), 3);
  assert.equal(hasInvestigationCar('강남소방서 (테헤란로 629)'), true);
  const cmd = crewFor({ kind: 'command', station: '강남소방서 (테헤란로 629)' });
  assert.ok(!cmd.some((s) => s.role.includes('화재조사관')));
  const inv = crewFor({ kind: 'investigation', station: '강남소방서' });
  assert.equal(crewCount(inv), 3);
  const coex = ALL_COEX_UNITS.filter((u) => u.kind === 'investigation');
  assert.equal(coex.length, 1);
  assert.equal(coex[0].dispatchPhase, 'initial');
});

test('지휘차 호출명은 소방서 이름 + 10, 코엑스 지휘차는 강남10', () => {
  assert.equal(commandCallSign('강남소방서 (테헤란로 629)'), '강남10');
  assert.equal(commandCallSign('송파소방서'), '송파10');
  const cmd = ALL_COEX_UNITS.filter((u) => u.kind === 'command');
  assert.deepEqual(cmd.map((u) => u.callSign), ['강남10']);
});

test('화재조사차 호출명은 소방서 이름 + 15, 코엑스 화재조사차는 강남15', () => {
  assert.equal(investigationCallSign('강남소방서 (테헤란로 629)'), '강남15');
  assert.deepEqual(ALL_COEX_UNITS.filter((u) => u.kind === 'investigation').map((u) => u.callSign), ['강남15']);
});

test('지휘차 6인승: 조사관 2명까지는 동승(6명), 3명이면 자리가 모자라 화재조사차', () => {
  assert.equal(COMMAND_CAR_SEATS, 6);
  assert.ok(crewCount(crewFor({ kind: 'command', station: '강남소방서' })) <= COMMAND_CAR_SEATS);
});

test('화재조사관 2명인 소방서는 지휘차에 조사관 2명 동승 (화재조사차 없음)', async () => {
  const mod = await import('./crew.ts');
  mod.STATION_FIRE_INVESTIGATORS['시험소방서'] = 2;
  const cmd = crewFor({ kind: 'command', station: '시험소방서' });
  assert.equal(cmd.find((s) => s.role.includes('화재조사관'))!.count, 2);
  assert.equal(crewCount(cmd), 6);
  assert.equal(hasInvestigationCar('시험소방서'), false);
  delete mod.STATION_FIRE_INVESTIGATORS['시험소방서'];
});

test('조사관 수를 모르는 소방서는 추정하지 않는다', () => {
  assert.equal(investigatorsOf('송파소방서'), undefined);
  assert.ok(!crewFor({ kind: 'command', station: '송파소방서' }).some((s) => s.role.includes('화재조사관')));
});

test('출동 편성표용 짧은 표기', () => {
  assert.equal(crewShort({ kind: 'pump', station: '' }), '팀장·운전·진압2 (4명)');
  assert.equal(crewShort({ kind: 'command', station: '강남소방서' }), '대응단장·운전·영상·통신·안전 (4명)');
  assert.equal(crewShort({ kind: 'investigation', station: '강남소방서' }), '화재조사관3 (3명)');
});
