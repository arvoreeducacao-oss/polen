import { useEffect, useState } from "react";
import type { getDocumentProxy } from "unpdf";
import type { Size } from "../zoom-view.ts";

type PdfDocument = Awaited<ReturnType<typeof getDocumentProxy>>;

export type OpenPdf = { document: PdfDocument; pages: number; first: Size };
export type PdfPage = { picture: string; size: Size; text: string };
export type PdfState = { state: "opening" } | { state: "open"; pdf: OpenPdf } | { state: "failed" };

export const heaviestPdf = 40 * 1024 * 1024;
export const mostPages = 1000;
const sharpest = 1800;

export function pageDots(width: number, ratio: number): number {
  return Math.min(sharpest, Math.round(width * Math.min(3, Math.max(1, ratio))));
}

export function pageAt(tops: readonly number[], line: number): number {
  let shown = 1;
  tops.forEach((top, index) => {
    if (top <= line) shown = index + 1;
  });
  return shown;
}

async function openPdf(blob: Blob): Promise<OpenPdf> {
  const { getDocumentProxy } = await import("unpdf");
  const document = await getDocumentProxy(new Uint8Array(await blob.arrayBuffer()));
  const { width, height } = (await document.getPage(1)).getViewport({ scale: 1 });
  return { document, pages: document.numPages, first: { width, height } };
}

export async function drawPage(pdf: OpenPdf, number: number, dots: number): Promise<PdfPage> {
  const { renderPageAsImage } = await import("unpdf");
  const page = await pdf.document.getPage(number);
  const { width, height } = page.getViewport({ scale: 1 });
  const picture = await renderPageAsImage(pdf.document, number, {
    width: dots,
    format: "jpeg",
    quality: 0.9,
    toDataURL: true,
  });
  const words = await page.getTextContent().catch(() => null);
  const text = (words?.items ?? []).map((item) => ("str" in item ? item.str : "")).join(" ");
  return { picture, size: { width, height }, text: text.replace(/\s+/g, " ").trim() };
}

export function useOpenPdf(blob: Blob | undefined): PdfState {
  const [shown, setShown] = useState<PdfState>({ state: "opening" });
  useEffect(() => {
    if (!blob) return;
    let left = false;
    let opened: OpenPdf | null = null;
    setShown({ state: "opening" });
    openPdf(blob).then(
      (pdf) => {
        opened = pdf;
        if (left) void pdf.document.loadingTask.destroy();
        else setShown({ state: "open", pdf });
      },
      () => {
        if (!left) setShown({ state: "failed" });
      },
    );
    return () => {
      left = true;
      void opened?.document.loadingTask.destroy();
    };
  }, [blob]);
  return shown;
}
