import type { Univer } from "@univerjs/core";
import { IRenderManagerService, Spreadsheet, type Canvas, type UniverRenderingContext } from "@univerjs/engine-render";
import { isWholePixels, wholePixelCopy, type PixelCopy } from "./pixel-copy.ts";

const patched = Symbol.for("polen.sheet-cells-on-whole-pixels");

type CopyCells = (canvas: Canvas, context: UniverRenderingContext, ...copy: Partial<PixelCopy>) => void;

type ScrollView = { diffX: number; diffY: number };
type ScrollPaint = { cacheCanvas: Canvas; scaleX: number; scaleY: number };
type PaintScroll = (view: ScrollView, paint: ScrollPaint, ...rest: unknown[]) => Canvas;
type PaintAll = (view: ScrollView, paint: ScrollPaint) => void;

type CellPainter = {
  _applyCache?: CopyCells;
  paintNewAreaForScrolling?: PaintScroll;
  refreshCacheCanvas?: PaintAll;
  [patched]?: true;
};

export function copyCellsOnWholePixels(): void {
  const prototype = Spreadsheet.prototype as unknown as CellPainter;
  const { _applyCache: copyCells, paintNewAreaForScrolling: paintScroll, refreshCacheCanvas: paintAll } = prototype;
  if (prototype[patched] || !copyCells || !paintScroll || !paintAll) return;
  prototype[patched] = true;
  prototype._applyCache = function (canvas, context, ...copy) {
    const { length } = copy;
    copyCells.call(
      this,
      canvas,
      context,
      ...(length === 8 ? wholePixelCopy(copy as PixelCopy, canvas.getPixelRatio()) : copy),
    );
  };
  prototype.paintNewAreaForScrolling = function (view, paint, ...rest) {
    if (isWholePixels(view.diffX * paint.scaleX) && isWholePixels(view.diffY * paint.scaleY)) {
      return paintScroll.call(this, view, paint, ...rest);
    }
    paintAll.call(this, view, paint);
    return paint.cacheCanvas;
  };
}

export function followScreenResolution(univer: Univer): () => void {
  let query: MediaQueryList | null = null;
  const watch = () => {
    query?.removeEventListener("change", changed);
    query = window.matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`);
    query.addEventListener("change", changed);
  };
  const redraw = () => {
    const injector = univer.__getInjector();
    if (!injector.has(IRenderManagerService)) return;
    const ratio = Math.max(1, window.devicePixelRatio);
    for (const { engine } of injector.get(IRenderManagerService).getRenderAll().values()) {
      if (engine.getCanvas().getPixelRatio() !== ratio) engine.dprChange();
    }
  };
  function changed() {
    watch();
    redraw();
  }
  watch();
  window.addEventListener("resize", redraw);
  return () => {
    query?.removeEventListener("change", changed);
    window.removeEventListener("resize", redraw);
  };
}
