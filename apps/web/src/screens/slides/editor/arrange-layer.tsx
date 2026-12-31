import { useLayoutEffect, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from "react";
import { framesBounds, slideWidth, type Frame } from "../blueprint.ts";
import {
  frameFromPoints,
  handles,
  intersects,
  moveFrame,
  resizeFrame,
  roundFrame,
  snapMove,
  type Guide,
  type Handle,
  type SlideOwner,
} from "./geometry.ts";

type Point = { x: number; y: number };

type Drag =
  | { kind: "move"; start: Point; frames: Map<string, Frame>; others: Frame[]; moved: boolean }
  | { kind: "resize"; start: Point; id: string; frame: Frame; handle: Handle }
  | { kind: "marquee"; start: Point; additive: boolean; base: string[] };

const dragThreshold = 3;
const snapDistance = 6;

function place(frame: Frame): CSSProperties {
  return { left: frame.x, top: frame.y, width: frame.w, height: frame.h };
}

function ownerNodes(root: HTMLElement | null, id: string): HTMLElement[] {
  if (!root) return [];
  return [...root.querySelectorAll<HTMLElement>(`[data-owner="${CSS.escape(id)}"]`)];
}

export function ArrangeLayer({
  owners,
  selection,
  onSelect,
  onCommit,
}: {
  owners: SlideOwner[];
  selection: string[];
  onSelect: (ids: string[]) => void;
  onCommit: (frames: Map<string, Frame>) => void;
}) {
  const layer = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);
  const [scale, setScale] = useState(1);
  const [offset, setOffset] = useState<Point>({ x: 0, y: 0 });
  const [resized, setResized] = useState<{ id: string; frame: Frame } | null>(null);
  const [marquee, setMarquee] = useState<Frame | null>(null);
  const [guides, setGuides] = useState<Guide[]>([]);

  useLayoutEffect(() => {
    const node = layer.current;
    if (!node) return;
    const measure = () => {
      const width = node.getBoundingClientRect().width;
      if (width > 0) setScale(width / slideWidth);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  const slideRoot = () => layer.current?.parentElement ?? null;

  const capture = (pointerId: number) => {
    try {
      layer.current?.setPointerCapture(pointerId);
    } catch {
      return;
    }
  };

  const point = (event: { clientX: number; clientY: number }): Point => {
    const rect = layer.current?.getBoundingClientRect();
    if (!rect || rect.width === 0) return { x: 0, y: 0 };
    const factor = slideWidth / rect.width;
    return { x: (event.clientX - rect.left) * factor, y: (event.clientY - rect.top) * factor };
  };

  const translate = (ids: Iterable<string>, dx: number, dy: number) => {
    for (const id of ids) {
      for (const node of ownerNodes(slideRoot(), id)) node.style.translate = dx || dy ? `${dx}px ${dy}px` : "";
    }
  };

  const selected = new Set(selection);
  const byId = new Map(owners.map((owner) => [owner.id, owner]));
  const single = selection.length === 1 ? byId.get(selection[0] ?? "") : undefined;
  const handleSize = 9 / scale;
  const ring = 10 / scale;

  const startMove = (event: ReactPointerEvent<HTMLElement>, ids: string[]) => {
    const frames = new Map(ids.flatMap((id) => (byId.has(id) ? [[id, byId.get(id)!.frame] as const] : [])));
    drag.current = {
      kind: "move",
      start: point(event),
      frames,
      others: owners.filter((owner) => !frames.has(owner.id)).map((owner) => owner.frame),
      moved: false,
    };
    capture(event.pointerId);
  };

  const onOwnerDown = (event: ReactPointerEvent<HTMLElement>, id: string) => {
    if (event.button !== 0) return;
    event.stopPropagation();
    event.preventDefault();
    if (event.shiftKey) {
      const next = selected.has(id) ? selection.filter((item) => item !== id) : [...selection, id];
      onSelect(next);
      if (!next.includes(id)) return;
      startMove(event, next);
      return;
    }
    const next = selected.has(id) ? selection : [id];
    if (!selected.has(id)) onSelect(next);
    startMove(event, next);
  };

  const onHandleDown = (event: ReactPointerEvent<HTMLElement>, handle: Handle) => {
    if (!single || event.button !== 0) return;
    event.stopPropagation();
    event.preventDefault();
    drag.current = { kind: "resize", start: point(event), id: single.id, frame: single.frame, handle };
    capture(event.pointerId);
  };

  const onBackgroundDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || event.target !== layer.current) return;
    if (!event.shiftKey) onSelect([]);
    drag.current = {
      kind: "marquee",
      start: point(event),
      additive: event.shiftKey,
      base: event.shiftKey ? selection : [],
    };
    capture(event.pointerId);
  };

  const onMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const current = drag.current;
    if (!current) return;
    const at = point(event);
    const dx = at.x - current.start.x;
    const dy = at.y - current.start.y;
    if (current.kind === "move") {
      if (!current.moved && Math.hypot(dx, dy) * scale < dragThreshold) return;
      current.moved = true;
      const box = moveFrame(framesBounds([...current.frames.values()]), dx, dy);
      const snap = event.altKey ? { dx: 0, dy: 0, guides: [] } : snapMove(box, current.others, snapDistance / scale);
      const total = { x: Math.round(dx + snap.dx), y: Math.round(dy + snap.dy) };
      translate(current.frames.keys(), total.x, total.y);
      setOffset(total);
      setGuides(snap.guides);
    } else if (current.kind === "resize") {
      setResized({ id: current.id, frame: resizeFrame(current.frame, current.handle, dx, dy, event.shiftKey) });
    } else {
      const box = frameFromPoints(current.start, at);
      setMarquee(box);
      const hits = owners.filter((owner) => intersects(owner.frame, box)).map((owner) => owner.id);
      onSelect([...new Set([...current.base, ...hits])]);
    }
  };

  const onUp = () => {
    const current = drag.current;
    drag.current = null;
    if (!current) return;
    if (current.kind === "move") {
      translate(current.frames.keys(), 0, 0);
      if (current.moved && (offset.x !== 0 || offset.y !== 0)) {
        onCommit(
          new Map([...current.frames].map(([id, frame]) => [id, roundFrame(moveFrame(frame, offset.x, offset.y))])),
        );
      }
      setOffset({ x: 0, y: 0 });
      setGuides([]);
    } else if (current.kind === "resize") {
      if (resized) onCommit(new Map([[resized.id, resized.frame]]));
      setResized(null);
    } else {
      setMarquee(null);
    }
  };

  return (
    <div
      ref={layer}
      className="deck-arrange"
      style={{ ["--px" as string]: `${1 / scale}px` }}
      onPointerDown={onBackgroundDown}
      onPointerMove={onMove}
      onPointerUp={onUp}
      onPointerCancel={onUp}
    >
      {owners.map((owner) => {
        const open = selected.has(owner.id) && selection.length === 1 && owner.editableInside;
        return (
          <div
            key={owner.id}
            className={`deck-hit${open ? " open" : ""}`}
            data-hit={owner.id}
            style={place(owner.frame)}
            onPointerDown={open ? undefined : (event) => onOwnerDown(event, owner.id)}
          />
        );
      })}
      {selection.map((id) => {
        const owner = byId.get(id);
        if (!owner) return null;
        const frame = resized?.id === id ? resized.frame : moveFrame(owner.frame, offset.x, offset.y);
        return (
          <div key={id} className="deck-selection" data-selected={id} style={place(frame)}>
            {owner.editableInside && selection.length === 1
              ? (["top", "right", "bottom", "left"] as const).map((side) => (
                  <span
                    key={side}
                    className={`deck-ring ${side}`}
                    style={{ ["--ring" as string]: `${ring}px` }}
                    onPointerDown={(event) => onOwnerDown(event, id)}
                  />
                ))
              : null}
          </div>
        );
      })}
      {single
        ? handles.map((handle) => {
            const frame = resized?.frame ?? moveFrame(single.frame, offset.x, offset.y);
            const x = handle.includes("w") ? frame.x : handle.includes("e") ? frame.x + frame.w : frame.x + frame.w / 2;
            const y = handle.includes("n") ? frame.y : handle.includes("s") ? frame.y + frame.h : frame.y + frame.h / 2;
            return (
              <span
                key={handle}
                className={`deck-handle ${handle}`}
                data-handle={handle}
                style={{ left: x - handleSize / 2, top: y - handleSize / 2, width: handleSize, height: handleSize }}
                onPointerDown={(event) => onHandleDown(event, handle)}
              />
            );
          })
        : null}
      {selection.length > 1 ? (
        <div
          className="deck-selection group"
          style={place(
            moveFrame(
              framesBounds(selection.flatMap((id) => (byId.get(id) ? [byId.get(id)!.frame] : []))),
              offset.x,
              offset.y,
            ),
          )}
        />
      ) : null}
      {guides.map((guide, index) =>
        guide.axis === "x" ? (
          <span
            key={index}
            className="deck-guide x"
            style={{
              left: guide.at,
              top: guide.from,
              height: guide.to - guide.from,
              ["--line" as string]: `${1 / scale}px`,
            }}
          />
        ) : (
          <span
            key={index}
            className="deck-guide y"
            style={{
              top: guide.at,
              left: guide.from,
              width: guide.to - guide.from,
              ["--line" as string]: `${1 / scale}px`,
            }}
          />
        ),
      )}
      {marquee ? <div className="deck-marquee" style={place(marquee)} /> : null}
    </div>
  );
}
