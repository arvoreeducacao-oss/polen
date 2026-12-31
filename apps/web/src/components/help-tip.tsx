import { QuestionIcon } from "@phosphor-icons/react";
import { useEffect, useId, useRef, type ReactNode } from "react";
import { placeHelp } from "./help-place.ts";

export function HelpTip({ label, children }: { label: string; children: ReactNode }) {
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const element = panel.current;
    const button = trigger.current;
    if (!element || !button) return;
    const dismiss = (event: Event) => {
      if (event.target instanceof Node && element.contains(event.target)) return;
      element.hidePopover();
    };
    const stopFollowing = () => {
      window.removeEventListener("resize", dismiss);
      document.removeEventListener("scroll", dismiss, true);
    };
    const onToggle = () => {
      if (!element.matches(":popover-open")) {
        delete element.dataset.placed;
        stopFollowing();
        return;
      }
      const spot = placeHelp(
        button.getBoundingClientRect(),
        { width: element.offsetWidth, height: element.offsetHeight },
        { width: window.innerWidth, height: window.innerHeight },
      );
      element.style.left = `${spot.left}px`;
      element.style.top = `${spot.top}px`;
      element.dataset.side = spot.side;
      element.dataset.placed = "";
      window.addEventListener("resize", dismiss);
      document.addEventListener("scroll", dismiss, true);
    };
    element.addEventListener("toggle", onToggle);
    return () => {
      element.removeEventListener("toggle", onToggle);
      stopFollowing();
    };
  }, []);

  return (
    <>
      <button ref={trigger} type="button" className="help-tip" aria-label={label} popoverTarget={id}>
        <QuestionIcon size={15} />
      </button>
      <div ref={panel} id={id} popover="auto" className="help-pop" role="note" aria-label={label}>
        {children}
      </div>
    </>
  );
}
