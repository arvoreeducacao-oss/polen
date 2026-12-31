import { useEffect, useRef } from "react";
import { useI18n } from "../../lib/i18n.tsx";
import { Segments } from "../segments.tsx";
import type { SheetTab } from "./use-chosen.ts";

export function SheetTabs({
  tabs,
  active,
  onPick,
}: {
  tabs: readonly SheetTab[];
  active: string;
  onPick: (id: string) => void;
}) {
  const { t } = useI18n();
  const row = useRef<HTMLDivElement>(null);
  useEffect(() => {
    row.current?.querySelector('[aria-checked="true"]')?.scrollIntoView({ block: "nearest", inline: "center" });
  }, [active]);
  return (
    <div className="ph-sheet-tabs" ref={row}>
      <Segments
        label={t("phoneScreens.sheets.tabs")}
        options={tabs.map(({ id, name }) => ({ value: id, label: name }))}
        value={active}
        onPick={onPick}
      />
    </div>
  );
}
