import type { ReactNode } from "react";
import { driveStatuses } from "@polen/shared";
import { useI18n } from "../../lib/i18n.tsx";
import { statusName } from "../../screens/drive/status.tsx";
import { entryFilterLabel } from "../../screens/files/entry-view.tsx";
import { Sheet } from "../sheet.tsx";
import { feel } from "../touch.ts";
import type { PhoneFile } from "./files.ts";
import { editorsOf, filteredFiles, findCategories, hasFilter, type FindFilters } from "./find.ts";

type Option = { filters: FindFilters; label: string; on: boolean };

function Options({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div role="group" aria-label={title}>
      <p className="ph-page-group">{title}</p>
      <div className="ph-chips-all">{children}</div>
    </div>
  );
}

export function FilterSheet({
  files,
  filters,
  meId,
  onChange,
  onClose,
}: {
  files: readonly PhoneFile[];
  filters: FindFilters;
  meId: string | null;
  onChange: (filters: FindFilters) => void;
  onClose: () => void;
}) {
  const { t, plural } = useI18n();
  const count = (options: FindFilters) => filteredFiles(files, options, meId).length;
  const chip = ({ filters: next, label, on }: Option) => (
    <button
      key={label}
      type="button"
      className="ph-chip"
      aria-pressed={on}
      disabled={!on && count(next) === 0}
      onClick={() => {
        feel("pick");
        onChange(next);
      }}
    >
      {label}
    </button>
  );
  const choice = <Key extends keyof FindFilters>(key: Key, value: FindFilters[Key], label: string) => {
    const on = filters[key] === value;
    return chip({ filters: { ...filters, [key]: on ? null : value }, label, on });
  };
  return (
    <Sheet
      title={t("phoneScreens.drive.filter")}
      onClose={onClose}
      foot={(close) => (
        <div className="ph-pair">
          <button
            type="button"
            className="ph-bt wide"
            disabled={!hasFilter(filters)}
            onClick={() => {
              feel("pick");
              onChange({ category: null, status: null, person: null });
            }}
          >
            {t("phoneScreens.drive.filterClear")}
          </button>
          <button type="button" className="ph-bt go wide" onClick={close}>
            {plural("phoneScreens.drive.filterShow", count(filters))}
          </button>
        </div>
      )}
    >
      <Options title={t("files.filter.type")}>
        {findCategories.map((category) => choice("category", category, t(entryFilterLabel(category))))}
      </Options>
      <Options title={t("files.filter.status")}>
        {driveStatuses.map((status) => choice("status", status, t(statusName[status])))}
      </Options>
      <Options title={t("phoneScreens.drive.filterPerson")}>
        {chip({
          filters: { ...filters, person: null },
          label: t("files.person.any"),
          on: filters.person === null,
        })}
        {editorsOf(files, meId).map((person) =>
          choice("person", person.id, person.you ? t("drive.owner.you") : (person.name ?? t("drive.owner.someone"))),
        )}
      </Options>
    </Sheet>
  );
}
