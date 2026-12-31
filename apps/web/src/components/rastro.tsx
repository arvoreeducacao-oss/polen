import { rastroGrain, rastroStroke, rastroTrail } from "@polen/shared/brand";

export function Rastro({ size }: { size: number }) {
  return (
    <svg className="rastro" width={size} height={size} viewBox="0 0 100 100" aria-hidden="true">
      <path className="rastro-trail" d={rastroTrail} strokeWidth={rastroStroke} pathLength={1} />
      <circle className="rastro-grain" cx={rastroGrain.cx} cy={rastroGrain.cy} r={rastroGrain.r} />
    </svg>
  );
}

export function RastroSeal({ size = 30, radius = 9 }: { size?: number; radius?: number }) {
  return (
    <span className="seal" style={{ width: size, height: size, borderRadius: radius }} aria-hidden="true">
      <Rastro size={Math.round(size * 0.733)} />
    </span>
  );
}
