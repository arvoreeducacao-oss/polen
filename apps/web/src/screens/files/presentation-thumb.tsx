import type { Deck } from "@polen/shared";
import { SlideCanvas } from "../slides/slide-canvas.tsx";

export default function PresentationThumb({ deck }: { deck: Deck }) {
  return (
    <div className="lib-thumb slide-real">
      <SlideCanvas deck={deck} index={0} className="lib-slide" />
    </div>
  );
}
