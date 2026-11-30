import type { IncidentState, ProvenanceType } from './incident-engine.ts';

/**
 * Gemini 응답이 없을 때(키 없음·시간 초과·할당량) 쓰는 한국어 요약 답변.
 * 고정 문구 대신 현재 사고 상태(건물·화점·구조대상자·차량 배치·대응단계)로 만든다.
 */

const PROVENANCE_KO: Record<ProvenanceType, string> = {
  observation: '현장 확인',
  relayed: '신고자 진술',
  document: '도면·자료',
  visual_inference: 'AI 영상 추정',
  assumption: '가정',
};

function floorLabel(state: IncidentState, level: number): string {
  const named = state.scene.floors.find((f) => f.level === level)?.name;
  if (named) return named;
  return level < 0 ? `지하${Math.abs(level)}층` : `${level}층`;
}

function minutes(sec?: number): string {
  return typeof sec === 'number' ? `${Math.max(1, Math.round(sec / 60))}분` : '-';
}

export function buildLocalAskAiAnswer(state: IncidentState, question: string): string {
  const name = state.building?.name || '대상 건물';
  const p = state.peopleSummary;
  const lines: string[] = [];

  lines.push(`**상황 요약 — ${name}** (정보 수정 #${state.buildingRevision})`);
  if (state.responseLevel && state.responseLevel.level > 0) {
    lines.push(`- **${state.responseLevel.label}** 발령 중${state.responseLevel.basis ? ` · 근거: ${state.responseLevel.basis}` : ''}`);
  }

  const zones = state.scene.fireZones;
  if (zones.length) {
    for (const z of zones.slice(0, 3)) {
      const kind = z.hasFlames ? '화염+연기' : '연기만';
      lines.push(`- 화점: **${floorLabel(state, z.floor)} ${z.areaLabel}** — ${kind} (${PROVENANCE_KO[z.provenance] || z.provenance})${z.movementNote ? ` · ${z.movementNote}` : ''}`);
    }
  } else {
    lines.push('- 화점: 아직 확인된 위치 없음');
  }

  const located = Object.values(p.preciseRoomCounts)
    .map((r) => `${floorLabel(state, r.floor)} ${r.label} ${r.count}명`);
  const floorOnly = Object.entries(p.floorOnlyCounts)
    .map(([fl, c]) => `${floorLabel(state, Number(fl))}(위치 미상) ${c}명`);
  lines.push(
    `- 구조대상자: 총 **${p.totalReported}명**` +
      (located.length || floorOnly.length ? ` — ${[...located, ...floorOnly].join(', ')}` : '') +
      (p.unknownLocationCount ? ` · **위치 미상 ${p.unknownLocationCount}명**` : '')
  );

  const staging = state.scene.stagingCandidates.filter((s) => s.units?.length);
  if (staging.length) {
    lines.push('', '| 차량 배치 위치 | 차량 | 최단 도착 | 배치 검토 |', '| :--- | :--- | :--- | :--- |');
    for (const s of staging) {
      const units = s.units!;
      const fastest = units
        .map((u) => u.routeDurationSeconds)
        .filter((v): v is number => typeof v === 'number')
        .sort((a, b) => a - b)[0];
      const pl = s.placement;
      lines.push(`| ${s.label} | ${units.map((u) => u.callSign).join(', ')} | ${minutes(fastest)} | ${pl ? `${pl.verdict} · ${pl.warnings[0] ?? pl.trafficControl}` : '-'} |`);
    }
  }

  const checks = state.scene.stagingCandidates.flatMap((s) => s.outstandingChecks).slice(0, 3);
  if (checks.length) {
    lines.push('', '**확인 필요**');
    for (const c of checks) lines.push(`- ${c}`);
  }

  if (/배치|부서|소화전|골목|통제/.test(question)) {
    const bad = state.scene.stagingCandidates.filter((s) => s.placement && s.placement.verdict !== '적합');
    if (bad.length) {
      lines.push('', '**차량 배치 다시 볼 곳**');
      for (const s of bad) lines.push(`- ${s.label.split('—')[0].trim()}: ${s.placement!.verdict} — ${s.placement!.warnings.slice(0, 2).join(' / ')}`);
    }
  }

  if (/위치\s*미상|수색|탐색|못\s*찾|실종/.test(question) && p.unknownLocationCount) {
    lines.push(
      '',
      `**위치 미상 ${p.unknownLocationCount}명 수색 우선순위(참고)**`,
      '- 화점 층과 바로 위층, 연기가 흘러가는 방향(배기측)의 통로·계단실을 먼저 확인',
      '- 방재센터 CCTV·출입 기록과 신고자 마지막 목격 위치를 대조',
      '- 탐색 구역은 구조대에 나눠 배정하고 RIT 대기 확인 (SOP 202·100)',
    );
  }

  lines.push('', '_AI 연결이 안 되어 현재 기록된 정보만으로 정리한 답변입니다. 판단은 현장지휘관이 합니다._');
  return lines.join('\n');
}
