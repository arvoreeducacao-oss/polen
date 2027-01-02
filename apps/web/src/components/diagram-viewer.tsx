import { MinusIcon, PlusIcon } from "@phosphor-icons/react";
import { ArrowsInSimpleIcon, CornersInIcon, CornersOutIcon } from "./icons.tsx";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { useI18n } from "../lib/i18n.tsx";
import {
  diagramSize,
  readableWidthScale,
  steppedScale,
  wheelScale,
  wholeDiagramScale,
  zoomPercent,
  type DiagramSize,
} from "./diagram-zoom.ts";
import "./diagram-viewer.css";

type Opening = "readable-width" | "whole";
type Anchor = { fx: number; fy: number; x: number; y: number };
type Drag = { pointerId: number; x: number; y: number; left: number; top: number };

const stagePadding = 16;

function room(node: HTMLDivElement): { width: number; height: number } {
  const limit = Number.parseFloat(getComputedStyle(node).maxHeight);
  const height = Number.isFinite(limit) ? limit : node.clientHeight;
  return { width: node.clientWidth - stagePadding * 2, height: height - stagePadding * 2 };
}

function openingScale(size: DiagramSize, node: HTMLDivElement, opening: Opening): number {
  const space = room(node);
  return opening === "whole" ? wholeDiagramScale(size, space) : readableWidthScale(size, space.width);
}

export type DiagramZoom = ReturnType<typeof useDiagramZoom>;

export function useDiagramZoom(svg: string, opening: Opening) {
  const size = useMemo(() => diagramSize(svg), [svg]);
  const [viewport, setViewport] = useState<HTMLDivElement | null>(null);
  const sized = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(1);
  const [dragging, setDragging] = useState(false);
  const current = useRef(1);
  const touched = useRef(false);
  const anchor = useRef<Anchor | null>(null);
  const drag = useRef<Drag | null>(null);
  current.current = scale;

  useLayoutEffect(() => {
    if (!viewport || !size) return;
    touched.current = false;
    setScale(openingScale(size, viewport, opening));
    const observer = new ResizeObserver(() => {
      if (!touched.current) setScale(openingScale(size, viewport, opening));
    });
    observer.observe(viewport);
    return () => observer.disconnect();
  }, [viewport, size, opening]);

  useLayoutEffect(() => {
    const pending = anchor.current;
    const box = sized.current?.getBoundingClientRect();
    if (!pending || !box || !viewport) return;
    anchor.current = null;
    viewport.scrollLeft += box.left + pending.fx * box.width - pending.x;
    viewport.scrollTop += box.top + pending.fy * box.height - pending.y;
  }, [scale, viewport]);

  const zoomTo = useCallback(
    (next: number, point?: { x: number; y: number }) => {
      const box = sized.current?.getBoundingClientRect();
      const frame = viewport?.getBoundingClientRect();
      touched.current = true;
      if (box && frame && box.width > 0 && box.height > 0) {
        const at = point ?? { x: frame.left + frame.width / 2, y: frame.top + frame.height / 2 };
        anchor.current = { fx: (at.x - box.left) / box.width, fy: (at.y - box.top) / box.height, x: at.x, y: at.y };
      }
      setScale(next);
    },
    [viewport],
  );

  useEffect(() => {
    if (!viewport || !size) return;
    const onWheel = (event: WheelEvent) => {
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      zoomTo(wheelScale(current.current, event.deltaY), { x: event.clientX, y: event.clientY });
    };
    viewport.addEventListener("wheel", onWheel, { passive: false });
    return () => viewport.removeEventListener("wheel", onWheel);
  }, [viewport, size, zoomTo]);

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.pointerType !== "mouse" || event.button !== 0 || !viewport) return;
    drag.current = {
      pointerId: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      left: viewport.scrollLeft,
      top: viewport.scrollTop,
    };
    viewport.setPointerCapture(event.pointerId);
    setDragging(true);
  };
  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const start = drag.current;
    if (!start || start.pointerId !== event.pointerId || !viewport) return;
    viewport.scrollLeft = start.left - (event.clientX - start.x);
    viewport.scrollTop = start.top - (event.clientY - start.y);
  };
  const endDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (drag.current?.pointerId !== event.pointerId) return;
    drag.current = null;
    setDragging(false);
  };

  return {
    size,
    scale,
    dragging,
    viewportRef: setViewport,
    sized,
    zoomIn: () => zoomTo(steppedScale(current.current, 1)),
    zoomOut: () => zoomTo(steppedScale(current.current, -1)),
    fit: () => {
      if (!viewport || !size) return;
      touched.current = true;
      setScale(wholeDiagramScale(size, room(viewport)));
    },
    pointer: { onPointerDown, onPointerMove, onPointerUp: endDrag, onPointerCancel: endDrag },
  };
}

export function DiagramCanvas({
  svg,
  zoom,
  label,
  fill = false,
}: {
  svg: string;
  zoom: DiagramZoom;
  label: string;
  fill?: boolean;
}) {
  const box = zoom.size ? { width: zoom.size.width * zoom.scale, height: zoom.size.height * zoom.scale } : undefined;
  return (
    <div
      ref={zoom.viewportRef}
      className={`diagram-viewport${fill ? " fill" : ""}${zoom.size ? " zoomable" : ""}`}
      data-dragging={zoom.dragging || undefined}
      role="img"
      aria-label={label}
      {...(zoom.size ? zoom.pointer : {})}
    >
      <div className="diagram-stage">
        <div ref={zoom.sized} className="diagram-sized" style={box} dangerouslySetInnerHTML={{ __html: svg }} />
      </div>
    </div>
  );
}

export function DiagramZoomControls({
  zoom,
  fullscreen,
  onFullscreen,
}: {
  zoom: DiagramZoom;
  fullscreen: boolean;
  onFullscreen: () => void;
}) {
  const { t } = useI18n();
  const percent = zoomPercent(zoom.scale);
  return (
    <span className="diagram-controls">
      <span className="diagram-zoom" title={t("chat.diagramZoomLevel", { percent })}>
        <button
          className="ib"
          onClick={zoom.zoomOut}
          aria-label={t("chat.diagramZoomOut")}
          title={t("chat.diagramZoomOut")}
        >
          <MinusIcon size={13} />
        </button>
        <span className="diagram-percent" aria-live="polite">
          {percent}%
        </span>
        <button
          className="ib"
          onClick={zoom.zoomIn}
          aria-label={t("chat.diagramZoomIn")}
          title={t("chat.diagramZoomIn")}
        >
          <PlusIcon size={13} />
        </button>
      </span>
      <button
        className="ib diagram-tool"
        onClick={zoom.fit}
        aria-label={t("chat.diagramFit")}
        title={t("chat.diagramFit")}
      >
        <ArrowsInSimpleIcon size={14} />
      </button>
      <button
        className="ib diagram-tool"
        onClick={onFullscreen}
        aria-label={fullscreen ? t("chat.diagramExitFullscreen") : t("chat.diagramFullscreen")}
        title={fullscreen ? t("chat.diagramExitFullscreen") : t("chat.diagramFullscreen")}
      >
        {fullscreen ? <CornersInIcon size={14} /> : <CornersOutIcon size={14} />}
      </button>
    </span>
  );
}

export function DiagramFullscreen({
  svg,
  label,
  actions,
  onClose,
}: {
  svg: string;
  label: string;
  actions?: ReactNode;
  onClose: () => void;
}) {
  const zoom = useDiagramZoom(svg, "whole");
  const layer = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;

  useEffect(() => {
    const node = layer.current;
    if (!node) return;
    let entered = false;
    const onChange = () => {
      if (document.fullscreenElement === node) entered = true;
      else if (entered) close.current();
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") close.current();
    };
    document.addEventListener("fullscreenchange", onChange);
    document.addEventListener("keydown", onKey);
    node.querySelector<HTMLButtonElement>(".diagram-controls button")?.focus();
    if (document.fullscreenEnabled && typeof node.requestFullscreen === "function") {
      node.requestFullscreen().catch(() => undefined);
    }
    return () => {
      document.removeEventListener("fullscreenchange", onChange);
      document.removeEventListener("keydown", onKey);
      if (document.fullscreenElement === node) void document.exitFullscreen().catch(() => undefined);
    };
  }, []);

  return createPortal(
    <div ref={layer} className="diagram-fullscreen" role="dialog" aria-modal="true" aria-label={label}>
      <div className="diagram-fullscreen-bar">
        <span className="diagram-fullscreen-title">{label}</span>
        <span className="sp" />
        {actions}
        <DiagramZoomControls zoom={zoom} fullscreen onFullscreen={onClose} />
      </div>
      <div className="diagram-frame">
        <DiagramCanvas svg={svg} zoom={zoom} label={label} fill />
      </div>
    </div>,
    document.body,
  );
}

export function DiagramViewer({ svg, label, actions }: { svg: string; label: string; actions?: ReactNode }) {
  const zoom = useDiagramZoom(svg, "readable-width");
  const [full, setFull] = useState(false);
  return (
    <div className="diagram-frame diagram-panel">
      <DiagramCanvas svg={svg} zoom={zoom} label={label} fill />
      {zoom.size ? (
        <div className="diagram-floating">
          {actions}
          <DiagramZoomControls zoom={zoom} fullscreen={false} onFullscreen={() => setFull(true)} />
        </div>
      ) : null}
      {full ? <DiagramFullscreen svg={svg} label={label} actions={actions} onClose={() => setFull(false)} /> : null}
    </div>
  );
}
