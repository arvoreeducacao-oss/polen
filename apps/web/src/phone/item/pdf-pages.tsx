import { useCallback, useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import { XIcon } from "@phosphor-icons/react";
import { useI18n } from "../../lib/i18n.tsx";
import { useBackCloses } from "../back-guard.tsx";
import { useFocusInside } from "../focus-inside.ts";
import { RoomButton } from "../room.tsx";
import { feel } from "../touch.ts";
import { drawPage, mostPages, pageAt, pageDots, useOpenPdf, type OpenPdf, type PdfPage } from "./pdf-file.ts";
import { PictureStage } from "./picture-stage.tsx";
import "./pdf.css";

const countMs = 2000;
const closerDots = 2600;

type Watch = (element: Element, onNear: (near: boolean) => void) => () => void;

function useNearPages(scroll: RefObject<HTMLElement | null>): Watch {
  const [pages] = useState(() => new Map<Element, (near: boolean) => void>());
  const observer = useRef<IntersectionObserver | null>(null);
  useEffect(
    () => () => {
      observer.current?.disconnect();
      observer.current = null;
    },
    [],
  );
  return useCallback(
    (element, onNear) => {
      observer.current ??= new IntersectionObserver(
        (entries) => entries.forEach(({ target, isIntersecting }) => pages.get(target)?.(isIntersecting)),
        { root: scroll.current, rootMargin: "200% 0px" },
      );
      const watching = observer.current;
      pages.set(element, onNear);
      watching.observe(element);
      return () => {
        pages.delete(element);
        watching.unobserve(element);
      };
    },
    [pages, scroll],
  );
}

function Page({
  pdf,
  number,
  watch,
  onOpen,
}: {
  pdf: OpenPdf;
  number: number;
  watch: Watch;
  onOpen: (page: { number: number; picture: string }) => void;
}) {
  const { t } = useI18n();
  const root = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState(number === 1);
  const [page, setPage] = useState<PdfPage | "failed" | null>(null);
  const [size, setSize] = useState(pdf.first);
  useEffect(() => {
    return root.current ? watch(root.current, setNear) : undefined;
  }, [watch]);
  useEffect(() => {
    if (!near) return;
    let left = false;
    drawPage(pdf, number, pageDots(root.current?.clientWidth || window.innerWidth, window.devicePixelRatio)).then(
      (drawn) => {
        if (left) return;
        setSize(drawn.size);
        setPage(drawn);
      },
      () => {
        if (!left) setPage("failed");
      },
    );
    return () => {
      left = true;
      setPage(null);
    };
  }, [near, pdf, number]);
  const drawn = page === "failed" ? null : page;
  const place = t("phoneScreens.item.pdfPage", { current: number, total: pdf.pages });
  return (
    <div
      ref={root}
      className="ph-pdf-page"
      style={{ aspectRatio: `${size.width} / ${size.height}` }}
      data-page={number}
    >
      {drawn ? (
        <>
          <button
            type="button"
            aria-label={t("phoneScreens.item.pdfCloser", { page: place })}
            onClick={() => {
              feel("tap");
              onOpen({ number, picture: drawn.picture });
            }}
          >
            <img src={drawn.picture} alt="" draggable={false} />
          </button>
          {drawn.text ? <p className="sr-only">{drawn.text}</p> : null}
        </>
      ) : page === "failed" ? (
        <p className="ph-pdf-failed" role="alert">
          {t("phoneScreens.item.pdfPageFailed", { page: number })}
        </p>
      ) : null}
    </div>
  );
}

function CloserPage({
  pdf,
  page,
  name,
  onClose,
}: {
  pdf: OpenPdf;
  page: { number: number; picture: string };
  name: string;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const layer = useRef<HTMLDivElement>(null);
  const [picture, setPicture] = useState(page.picture);
  useEffect(() => {
    let left = false;
    drawPage(pdf, page.number, closerDots).then(
      (drawn) => {
        if (!left) setPicture(drawn.picture);
      },
      () => undefined,
    );
    return () => {
      left = true;
    };
  }, [pdf, page.number]);
  useBackCloses(true, onClose);
  useFocusInside(true, layer, onClose);
  return createPortal(
    <div ref={layer} className="ph-layer ph-pdf-closer" role="dialog" aria-modal="true" aria-label={name} tabIndex={-1}>
      <PictureStage src={picture} name={name} onEnd={onClose} />
      <RoomButton
        label={t("common.close")}
        onClick={() => {
          feel("tap");
          onClose();
        }}
      >
        <XIcon size={20} weight="bold" aria-hidden="true" />
      </RoomButton>
    </div>,
    document.body,
  );
}

export function PdfPages({ blob, name, fallback }: { blob: Blob | undefined; name: string; fallback: ReactNode }) {
  const { t } = useI18n();
  const opened = useOpenPdf(blob);
  const scroll = useRef<HTMLDivElement>(null);
  const timer = useRef(0);
  const [shown, setShown] = useState<number | null>(null);
  const [closer, setCloser] = useState<{ number: number; picture: string } | null>(null);
  const close = useCallback(() => setCloser(null), []);
  const watch = useNearPages(scroll);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  if (opened.state === "failed" || (opened.state === "open" && opened.pdf.pages > mostPages)) return fallback;
  const count = () => {
    const root = scroll.current;
    if (!root) return;
    const middle = root.getBoundingClientRect().top + root.clientHeight / 2;
    const tops = [...root.querySelectorAll<HTMLElement>("[data-page]")].map((page) => page.getBoundingClientRect().top);
    setShown(pageAt(tops, middle));
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setShown(null), countMs);
  };
  const pdf = opened.state === "open" ? opened.pdf : null;
  const place = (number: number) => (pdf ? t("phoneScreens.item.pdfPage", { current: number, total: pdf.pages }) : "");
  return (
    <>
      <div ref={scroll} className="ph-pdf" onScroll={count} aria-busy={pdf === null}>
        {pdf ? (
          Array.from({ length: pdf.pages }, (_, index) => (
            <Page key={index} pdf={pdf} number={index + 1} watch={watch} onOpen={setCloser} />
          ))
        ) : (
          <>
            <p className="sr-only" role="status">
              {t("common.loading")}
            </p>
            <span className="skeleton ph-pdf-page ph-pdf-waiting" aria-hidden="true" />
          </>
        )}
      </div>
      {pdf && pdf.pages > 1 ? (
        <span className="ph-pdf-count ph-glass" data-visible={shown !== null} aria-hidden="true">
          {place(shown ?? 1)}
        </span>
      ) : null}
      {pdf && closer ? (
        <CloserPage pdf={pdf} page={closer} name={`${name} · ${place(closer.number)}`} onClose={close} />
      ) : null}
    </>
  );
}
