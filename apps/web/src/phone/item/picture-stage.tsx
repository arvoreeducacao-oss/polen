import { useRef, useState, type ReactNode } from "react";
import type { Size } from "../zoom-view.ts";
import { usePictureTouch } from "./use-picture-touch.ts";
import type { PictureEnd, PictureStep } from "./picture-view.ts";
import "./picture.css";

const alone: Readonly<Record<PictureStep, boolean>> = { before: false, after: false };

export function PictureStage({
  src,
  name,
  steps = alone,
  beside,
  onEnd,
}: {
  src: string | null;
  name: string;
  steps?: Readonly<Record<PictureStep, boolean>>;
  beside?: ReactNode;
  onEnd: (end: Exclude<PictureEnd, "stay">) => void;
}) {
  const area = useRef<HTMLDivElement>(null);
  const [natural, setNatural] = useState<Size | null>(null);
  const { size, view, slid, held, touch } = usePictureTouch({ area, natural, steps, onEnd });
  return (
    <div ref={area} className="ph-picture" data-held={held} {...touch}>
      <div className="ph-picture-strip" style={{ transform: `translate3d(${slid.x}px, ${slid.y}px, 0)` }}>
        {src ? (
          <img
            src={src}
            alt={name}
            draggable={false}
            data-ready={view !== null}
            style={
              size && view
                ? {
                    width: size.width,
                    height: size.height,
                    transform: `translate3d(${view.x}px, ${view.y}px, 0) scale(${view.scale})`,
                  }
                : undefined
            }
            onLoad={({ currentTarget }) =>
              setNatural({
                width: currentTarget.naturalWidth || currentTarget.clientWidth || 300,
                height: currentTarget.naturalHeight || currentTarget.clientHeight || 300,
              })
            }
          />
        ) : null}
        {beside}
      </div>
    </div>
  );
}
