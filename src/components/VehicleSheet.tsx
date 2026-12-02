import { VehicleArt, VEHICLE_KIND_LABEL, type VehicleArtKind } from './VehicleArt';

/** 차량 그림 확인용 화면 (/vehicles) */
export function VehicleSheet() {
  const kinds = Object.keys(VEHICLE_KIND_LABEL) as VehicleArtKind[];
  return (
    <div className="theme-119 min-h-screen bg-white p-6 text-zinc-100">
      <h1 className="mb-4 text-lg font-bold">FireSight 차량 그림</h1>
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
        {kinds.map((k) => (
          <div key={k} className="flex flex-col items-center gap-1 rounded-md border border-zinc-800 p-3">
            <VehicleArt kind={k} width={180} />
            <span className="text-sm font-semibold">{VEHICLE_KIND_LABEL[k]}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
