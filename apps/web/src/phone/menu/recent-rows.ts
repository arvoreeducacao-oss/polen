const row = 44;
const head = 32;
const fewest = 2;

export function recentRows({ room, groups, rows }: { room: number; groups: number; rows: number }): number {
  return Math.max(fewest, Math.floor((room - groups * head - rows * row) / row));
}
