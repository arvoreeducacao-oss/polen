import { CaretLeftIcon } from "@phosphor-icons/react";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { useI18n } from "../lib/i18n.tsx";
import { useBackCloses } from "./back-guard.tsx";
import { feel } from "./touch.ts";

function SheetBack({ onBack }: { onBack: () => void }) {
  const { t } = useI18n();
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const first = button.current?.closest(".ph-sheet")?.querySelector<HTMLElement>("[data-first-focus]");
    (first ?? button.current)?.focus({ preventScroll: true });
  }, []);
  return (
    <button
      ref={button}
      type="button"
      className="ph-hit ph-sheet-back"
      aria-label={t("common.back")}
      onClick={() => {
        feel("tap");
        onBack();
      }}
    >
      <CaretLeftIcon size={20} weight="bold" aria-hidden="true" />
    </button>
  );
}

export function useSheetPages<Page extends string>(
  first: Page,
): { page: Page; open: (page: Page) => void; back: () => void; lead: ReactNode } {
  const [page, setPage] = useState<Page>(first);
  const back = useCallback(() => setPage(first), [first]);
  const inside = page !== first;
  useBackCloses(inside, back);
  return { page, open: setPage, back, lead: inside ? <SheetBack key={page} onBack={back} /> : undefined };
}
