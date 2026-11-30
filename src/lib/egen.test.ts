import test from 'node:test';
import assert from 'node:assert/strict';
import { parseXmlItems, egenError, toErBeds, toErFacility, stagesOf, formatHvidate } from './egen.ts';

const BEDS = `<?xml version="1.0" encoding="UTF-8"?><response><header><resultCode>00</resultCode><resultMsg>NORMAL SERVICE.</resultMsg></header><body><items>
<item><dutyName>삼성서울병원</dutyName><dutyTel3>02-3410-2060</dutyTel3><hpid>A1100010</hpid><hvec>-3</hvec><hvoc>5</hvoc><hvicc>2</hvicc><hvctayn>Y</hvctayn><hvmriayn>Y</hvmriayn><hvangioayn>N</hvangioayn><hvventiayn>Y</hvventiayn><hvidate>20261130121500</hvidate></item>
<item><dutyName><![CDATA[강남세브란스병원]]></dutyName><hpid>A1100017</hpid><hvec>4</hvec><hvctayn>Y</hvctayn></item>
</items></body></response>`;

const LOC = `<response><header><resultCode>00</resultCode></header><body><items>
<item><distance>2.31</distance><dutyAddr>서울특별시 강남구 일원로 81 (일원동, 삼성의료원)</dutyAddr><dutyDivName>종합병원</dutyDivName><dutyName>삼성서울병원</dutyName><dutyTel1>1599-3114</dutyTel1><hpid>A1100010</hpid><latitude>37.4881</latitude><longitude>127.0855</longitude></item>
</items></body></response>`;

test('응급실 가용병상 XML 해석', () => {
  const items = parseXmlItems(BEDS);
  assert.equal(items.length, 2);
  const b = toErBeds(items[0]);
  assert.equal(b.erBeds, -3);
  assert.equal(b.ct, true);
  assert.equal(b.angio, false);
  assert.equal(b.updatedAt, '11-30 12:15');
  assert.equal(toErBeds(items[1]).name, '강남세브란스병원');
  assert.equal(toErBeds(items[1]).mri, null);
});

test('응급의료기관 위치 XML 해석·시도/시군구', () => {
  const f = toErFacility(parseXmlItems(LOC)[0]);
  assert.equal(f.distanceKm, 2.31);
  assert.equal(f.lat, 37.4881);
  assert.deepEqual(stagesOf(f.address), ['서울특별시', '강남구']);
  assert.deepEqual(stagesOf('경기도 성남시 분당구 구미로 173'), ['경기도', '성남시']);
});

test('오류 응답 감지', () => {
  assert.equal(egenError(BEDS), null);
  assert.match(egenError('<OpenAPI_ServiceResponse><cmmMsgHeader><returnAuthMsg>SERVICE_KEY_IS_NOT_REGISTERED_ERROR</returnAuthMsg></cmmMsgHeader></OpenAPI_ServiceResponse>')!, /NOT_REGISTERED/);
  assert.equal(formatHvidate(undefined), undefined);
});
