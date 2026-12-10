import type { IncidentState } from './incident-engine.ts';
import { buildArrivalGuide } from './arrival-placement.ts';
import {
  reviewPlacements,
  type PedestrianLevel,
  type ReviewTarget,
  type SiteContext,
  type Side,
} from './vehicle-placement.ts';

/** 현재 사고 상태(날씨·화점·소화전)로 검토 조건을 만든다 */
export function siteContextFromState(state: IncidentState, pedestrianLevel: PedestrianLevel | null = null): SiteContext {
  const exhaust = new Set<Side>();
  for (const s of state.scene.stagingCandidates) {
    if (s.site && /배기측/.test(`${s.label} ${s.risks.join(' ')}`)) exhaust.add(s.site.side);
  }
  return {
    buildingHeightM: state.scene.dimensions?.height ?? 10,
    fireAboveGround: state.scene.fireZones.some((z) => z.hasFlames && z.floor >= 1),
    windFromDeg: state.weather.windDirectionFromDeg,
    exhaustSides: [...exhaust],
    pedestrianLevel,
    hydrants: state.hydrants?.status === 'ok' ? state.hydrants.items : [],
  };
}

/** 배치 위치마다 검토 결과(placement)를 붙인 새 상태를 돌려준다 */
export function applyPlacementReview(state: IncidentState, pedestrianLevel: PedestrianLevel | null = null): IncidentState {
  const targets: ReviewTarget[] = state.scene.stagingCandidates.map((s) => ({
    id: s.id,
    label: s.label,
    type: s.type,
    coordinates: s.coordinates,
    units: s.units,
    site: s.site,
  }));
  if (!targets.some((t) => t.site)) return state;
  const review = reviewPlacements(targets, siteContextFromState(state, pedestrianLevel));
  return {
    ...state,
    scene: {
      ...state.scene,
      stagingCandidates: state.scene.stagingCandidates.map((s) =>
        review[s.id] ? { ...s, placement: review[s.id] } : s
      ),
    },
  };
}

/** 도착 순서 기준 차량 배치 안내 (선착대·후착대)를 다시 계산한다 */
export function applyArrivalGuide(state: IncidentState, pedestrianLevel: PedestrianLevel | null = null): IncidentState {
  const hasUnits = state.scene.stagingCandidates.some((s) => (s.units ?? []).length > 0);
  if (!hasUnits) return state.arrivalGuide ? { ...state, arrivalGuide: null } : state;
  const commander = state.scene.stagingCandidates.flatMap((s) => s.units ?? []).find((u) => u.kind === 'command')?.callSign;
  return {
    ...state,
    arrivalGuide: buildArrivalGuide({
      stagingCandidates: state.scene.stagingCandidates,
      ctx: siteContextFromState(state, pedestrianLevel),
      arrivals: state.arrivals,
      commanderCallSign: commander,
    }),
  };
}
