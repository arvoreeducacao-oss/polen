import { drawnStroke, type VideoMark, type VideoMarkStroke } from "@polen/shared";
import { useRef, useState, type PointerEvent } from "react";

type Size = { width: number; height: number };
type Point = [number, number];

const touchSlack = 4;
const touchRing = 0.022;
const round = (value: number) => Math.round(value * 10) / 10;

export function strokePath(stroke: VideoMarkStroke, { width, height }: Size): string {
  const points = stroke.map(([x, y]): Point => [round(x * width), round(y * height)]);
  const [first, ...rest] = points;
  if (!first) return "";
  if (rest.length === 0) {
    const ring = round(Math.max(width, height) * touchRing);
    const [x, y] = first;
    return `M${round(x - ring)} ${y}a${ring} ${ring} 0 1 0 ${ring * 2} 0a${ring} ${ring} 0 1 0 ${-ring * 2} 0`;
  }
  const last = rest.at(-1) ?? first;
  const curves = rest.slice(0, -1).map(([x, y], index) => {
    const [nextX, nextY] = rest[index + 1] ?? last;
    return `Q${x} ${y} ${round((x + nextX) / 2)} ${round((y + nextY) / 2)}`;
  });
  return `M${first[0]} ${first[1]}${curves.join("")}L${last[0]} ${last[1]}`;
}

export function VideoInk({ mark, size }: { mark: VideoMark; size: Size }) {
  if (mark.length === 0) return null;
  const paths = mark.map((stroke) => strokePath(stroke, size));
  return (
    <svg
      className="video-ink"
      viewBox={`0 0 ${size.width} ${size.height}`}
      preserveAspectRatio="none"
      aria-hidden="true"
    >
      {paths.map((path, index) => (
        <path key={index} className="halo" d={path} />
      ))}
      {paths.map((path, index) => (
        <path key={index} d={path} />
      ))}
    </svg>
  );
}

export function DrawingSheet({
  mark,
  size,
  onStroke,
}: {
  mark: VideoMark;
  size: Size;
  onStroke: (stroke: VideoMarkStroke) => void;
}) {
  const points = useRef<Point[]>([]);
  const [drawing, setDrawing] = useState<VideoMarkStroke | null>(null);

  const add = (event: PointerEvent<HTMLDivElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    const moves = event.nativeEvent.getCoalescedEvents?.() ?? [];
    for (const { clientX, clientY } of moves.length > 0 ? moves : [event.nativeEvent]) {
      points.current.push([(clientX - box.left) / box.width, (clientY - box.top) / box.height]);
    }
    setDrawing(drawnStroke(points.current));
  };

  const finish = (event: PointerEvent<HTMLDivElement>) => {
    const drawn = points.current;
    points.current = [];
    setDrawing(null);
    const [first] = drawn;
    if (!first) return;
    const box = event.currentTarget.getBoundingClientRect();
    const still = drawn.every(
      ([x, y]) => Math.hypot((x - first[0]) * box.width, (y - first[1]) * box.height) < touchSlack,
    );
    onStroke(drawnStroke(still ? [first] : drawn));
  };

  return (
    <div
      className="video-sheet"
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        event.preventDefault();
        event.currentTarget.setPointerCapture(event.pointerId);
        points.current = [];
        add(event);
      }}
      onPointerMove={(event) => {
        if (points.current.length > 0) add(event);
      }}
      onPointerUp={finish}
      onPointerCancel={() => {
        points.current = [];
        setDrawing(null);
      }}
    >
      <VideoInk mark={drawing ? [...mark, drawing] : mark} size={size} />
    </div>
  );
}
