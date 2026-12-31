export type DiagramSize = { width: number; height: number };

export const readableScale = 0.7;
export const minScale = 0.1;
export const maxScale = 4;
export const zoomStep = 1.25;

export function diagramSize(svg: string): DiagramSize | null {
  const box = /viewBox="\s*[-\d.e]+[\s,]+[-\d.e]+[\s,]+([\d.e]+)[\s,]+([\d.e]+)\s*"/.exec(svg);
  const width = Number(box?.[1]);
  const height = Number(box?.[2]);
  return Number.isFinite(width) && Number.isFinite(height) && width > 0 && height > 0 ? { width, height } : null;
}

export function clampScale(scale: number): number {
  return Math.min(maxScale, Math.max(minScale, scale));
}

export function readableWidthScale(size: DiagramSize, room: number): number {
  if (room <= 0) return 1;
  return Math.min(1, Math.max(readableScale, room / size.width));
}

export function wholeDiagramScale(size: DiagramSize, room: { width: number; height: number }): number {
  if (room.width <= 0 || room.height <= 0) return 1;
  return clampScale(Math.min(1, room.width / size.width, room.height / size.height));
}

export function steppedScale(scale: number, direction: 1 | -1): number {
  return clampScale(direction > 0 ? scale * zoomStep : scale / zoomStep);
}

export function wheelScale(scale: number, deltaY: number): number {
  return clampScale(scale * Math.exp(-Math.max(-50, Math.min(50, deltaY)) / 200));
}

export function zoomPercent(scale: number): number {
  return Math.round(scale * 100);
}

const boardKinds = /^(flowchart|graph|stateDiagram(-v2)?|sequenceDiagram)\b/;

export function boardCanDraw(source: string): boolean {
  const lines = source.replace(/^\s*---\n[\s\S]*?\n---\s*\n/, "").split("\n");
  const first = lines.map((line) => line.trim()).find((line) => line !== "" && !line.startsWith("%%"));
  return first !== undefined && boardKinds.test(first);
}

export function diagramTitle(source: string): string | null {
  const front = /^\s*---\n([\s\S]*?)\n---/.exec(source)?.[1];
  const title = front ? /^title:\s*(.+)$/m.exec(front)?.[1] : undefined;
  const cleaned = title
    ?.trim()
    .replace(/^["']|["']$/g, "")
    .trim();
  return cleaned ? cleaned.slice(0, 120) : null;
}
