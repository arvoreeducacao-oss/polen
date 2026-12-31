import { ArrowDownIcon } from "@phosphor-icons/react";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { useI18n } from "../lib/i18n.tsx";
import { pullHeight, pullPath, readyAt, refreshShown } from "./pull.ts";
import { showToast } from "./toast.tsx";
import { feel } from "./touch.ts";

export function PullToRefresh() {
  const { t } = useI18n();
  const client = useQueryClient();
  const place = useRef<HTMLDivElement>(null);
  const [busy, setBusy] = useState(false);
  const failed = t("phoneScreens.refreshFailed");
  const words = useRef(failed);
  words.current = failed;

  useEffect(() => {
    const room = place.current;
    const scroller = room?.closest<HTMLElement>("[data-ph-scroll]");
    if (!room || !scroller) return;
    let from: { x: number; y: number } | null = null;
    let pulling = false;
    let working = false;
    let left = false;
    const rest = () => {
      from = null;
      pulling = false;
      room.style.height = "";
      delete room.dataset.pull;
    };
    const refresh = async () => {
      working = true;
      rest();
      room.dataset.pull = "busy";
      setBusy(true);
      const fresh = await refreshShown(client);
      if (left) return;
      working = false;
      rest();
      setBusy(false);
      if (!fresh) showToast({ text: words.current });
    };
    const start = (event: TouchEvent) => {
      const touch = event.touches[0];
      const writes = event.target instanceof Element && event.target.closest("input, textarea, [contenteditable]");
      from = null;
      if (working || !touch || event.touches.length > 1 || writes || scroller.scrollTop > 0) return;
      from = { x: touch.clientX, y: touch.clientY };
    };
    const move = (event: TouchEvent) => {
      const touch = event.touches[0];
      if (!from || !touch) return;
      if (event.touches.length > 1) return rest();
      if (!pulling) {
        const path = pullPath({ dx: touch.clientX - from.x, dy: touch.clientY - from.y, top: scroller.scrollTop });
        if (path === "still") return;
        if (path === "other" || !event.cancelable || document.querySelector(".ph-layer")) return rest();
        pulling = true;
        from = { x: touch.clientX, y: touch.clientY };
      }
      event.preventDefault();
      const height = pullHeight(touch.clientY - from.y);
      room.style.height = `${height}px`;
      room.dataset.pull = height >= readyAt ? "ready" : "pull";
    };
    const end = () => {
      if (working) return;
      if (room.dataset.pull !== "ready") return rest();
      feel("tap");
      void refresh();
    };
    const cancel = () => {
      if (!working) rest();
    };
    scroller.addEventListener("touchstart", start, { passive: true });
    scroller.addEventListener("touchmove", move, { passive: false });
    scroller.addEventListener("touchend", end);
    scroller.addEventListener("touchcancel", cancel);
    return () => {
      left = true;
      scroller.removeEventListener("touchstart", start);
      scroller.removeEventListener("touchmove", move);
      scroller.removeEventListener("touchend", end);
      scroller.removeEventListener("touchcancel", cancel);
    };
  }, [client]);

  return (
    <div ref={place} className="ph-pull">
      {busy ? (
        <span className="ph-spin" aria-hidden="true" />
      ) : (
        <ArrowDownIcon size={20} weight="bold" aria-hidden="true" />
      )}
      <span className="sr-only" role="status">
        {busy ? t("phoneScreens.refreshing") : ""}
      </span>
    </div>
  );
}
