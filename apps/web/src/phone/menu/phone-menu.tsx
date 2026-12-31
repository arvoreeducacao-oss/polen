import { useCallback, useEffect, useLayoutEffect, useRef, useState, type MouseEvent, type RefObject } from "react";
import { createPortal } from "react-dom";
import { useLocation } from "react-router";
import { prefersReducedMotion } from "../../components/motion.tsx";
import { useI18n } from "../../lib/i18n.tsx";
import { coverAppBar } from "../app-bar.ts";
import { useBackCloses } from "../back-guard.tsx";
import { barAt } from "../destinations.ts";
import { useFocusInside } from "../focus-inside.ts";
import { feel } from "../touch.ts";
import { MenuContent } from "./menu-content.tsx";
import { listenForDrags } from "./menu-drag.ts";
import { menuIsOpen, setMenuOpen, useMenuOpen } from "./menu-open.ts";
import { createMenuSlide, type MenuSlide } from "./menu-slide.ts";
import "./menu.css";

const quietMs = 900;

const close = () => setMenuOpen(false);

function closeOnLink(event: MouseEvent<HTMLElement>): void {
  if (event.metaKey || event.ctrlKey || event.shiftKey) return;
  if (event.target instanceof Element && event.target.closest("a")) close();
}

function useSlide(
  page: RefObject<HTMLElement | null>,
  under: RefObject<HTMLElement | null>,
  veil: RefObject<HTMLElement | null>,
  onGrab: () => void,
): void {
  const open = useMenuOpen();
  const slide = useRef<MenuSlide | null>(null);
  const barHere = barAt(useLocation()) !== null;
  const mayOpen = useRef(barHere);
  useEffect(() => {
    mayOpen.current = barHere;
  });
  useLayoutEffect(() => {
    if (page.current) page.current.inert = open;
  }, [page, open]);
  useEffect(() => {
    if (!page.current || !under.current || !veil.current) return;
    const parts = { page: page.current, under: under.current, veil: veil.current };
    let uncover: (() => void) | null = null;
    const made = createMenuSlide({
      ...parts,
      reduced: prefersReducedMotion,
      onRaised: (raised) => {
        uncover?.();
        uncover = raised ? coverAppBar() : null;
      },
    });
    slide.current = made;
    const forget = listenForDrags({
      ...parts,
      slide: made,
      isOpen: menuIsOpen,
      mayOpen: () => mayOpen.current,
      onGrab,
      onSettled: (next) => {
        if (next !== menuIsOpen()) feel("pick");
        setMenuOpen(next);
      },
    });
    window.addEventListener("resize", made.refit);
    return () => {
      window.removeEventListener("resize", made.refit);
      forget();
      close();
      made.stop();
      slide.current = null;
    };
  }, [page, under, veil, onGrab]);
  useEffect(() => slide.current?.settle(open), [open]);
}

export function PhoneMenu({ page }: { page: RefObject<HTMLElement | null> }) {
  const { t } = useI18n();
  const open = useMenuOpen();
  const [ready, setReady] = useState(false);
  const under = useRef<HTMLDivElement>(null);
  const veil = useRef<HTMLDivElement>(null);
  const onGrab = useCallback(() => {
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    setReady(true);
  }, []);
  useEffect(() => {
    const timer = window.setTimeout(() => setReady(true), quietMs);
    return () => window.clearTimeout(timer);
  }, []);
  useSlide(page, under, veil, onGrab);
  useBackCloses(open, close);
  useFocusInside(open, under, close);
  useEffect(() => {
    if (open) under.current?.querySelector("[data-ph-scroll]")?.scrollTo(0, 0);
  }, [open]);
  return (
    <>
      <div ref={veil} className="ph-page-veil" aria-hidden="true" />
      {createPortal(
        <div
          ref={under}
          className="ph-screen ph-under"
          role="dialog"
          aria-modal="true"
          aria-label={t("phoneScreens.menu.title")}
          tabIndex={-1}
          inert={!open}
        >
          <div className="ph-under-column" onClick={closeOnLink}>
            {ready || open ? <MenuContent /> : null}
          </div>
          <button type="button" className="ph-under-close" aria-label={t("phoneScreens.menu.close")} onClick={close} />
        </div>,
        document.body,
      )}
    </>
  );
}
