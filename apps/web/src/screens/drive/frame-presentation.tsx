import { XIcon } from "@phosphor-icons/react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useI18n } from "../../lib/i18n.tsx";

const exitShownForMs = 2500;

export function FramePresentation({
  title,
  onExit,
  children,
}: {
  title: string;
  onExit: () => void;
  children: ReactNode;
}) {
  const { t } = useI18n();
  const ref = useRef<HTMLDivElement>(null);
  const exit = useRef(onExit);
  exit.current = onExit;
  const [tucked, setTucked] = useState(false);

  useEffect(() => {
    const timer = window.setTimeout(() => setTucked(true), exitShownForMs);
    return () => window.clearTimeout(timer);
  }, []);

  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    node.focus();
    let entered = false;
    void node.requestFullscreen?.().catch(() => undefined);
    const onFullscreenChange = () => {
      if (document.fullscreenElement === node) entered = true;
      else if (entered) exit.current();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !document.fullscreenElement) exit.current();
    };
    document.addEventListener("fullscreenchange", onFullscreenChange);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("fullscreenchange", onFullscreenChange);
      document.removeEventListener("keydown", onKeyDown);
      if (document.fullscreenElement === node) void document.exitFullscreen().catch(() => undefined);
    };
  }, []);

  return createPortal(
    <div className="drive-present" ref={ref} tabIndex={-1} role="dialog" aria-modal="true" aria-label={title}>
      {children}
      <button
        type="button"
        className={`drive-present-exit${tucked ? " tucked" : ""}`}
        aria-label={t("drive.present.exitHint")}
        title={t("drive.present.exitHint")}
        onClick={() => exit.current()}
      >
        <XIcon size={13} weight="bold" />
        <span>{t("drive.present.exit")}</span>
      </button>
    </div>,
    document.body,
  );
}
