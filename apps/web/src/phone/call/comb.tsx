import { rastroGrain, rastroStroke, rastroTrail } from "@polen/shared/brand";

const rings = [1, 2, 3].map((ring) => {
  const cells: string[] = [];
  for (let row = -ring; row <= ring; row += 1)
    for (let column = -ring; column <= ring; column += 1)
      if (Math.max(Math.abs(row), Math.abs(column), Math.abs(row + column)) === ring)
        cells.push(`M${388 + 112 * column + 56 * row} ${297 + 97 * row}l46 26v52l-46 26-46-26v-52z`);
  return cells.join("");
});

export type CombPhase = "calling" | "speaking" | "listening" | "working" | "still";

export function Comb({ phase }: { phase: CombPhase }) {
  return (
    <svg className="ph-comb" data-phase={phase} viewBox="0 0 776 698" aria-hidden="true">
      {rings.map((ring) => (
        <path key={ring} className="ph-comb-ring" d={ring} />
      ))}
      <path className="ph-comb-heart" d="M388 288l54 31v60l-54 31-54-31v-60z" />
      <g transform="translate(350 311) scale(.76)">
        <path className="ph-comb-trail" d={rastroTrail} strokeWidth={rastroStroke} />
        <circle className="ph-comb-grain" cx={rastroGrain.cx} cy={rastroGrain.cy} r={rastroGrain.r} />
      </g>
    </svg>
  );
}
