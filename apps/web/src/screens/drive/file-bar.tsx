import { DotsThreeIcon, type IconProps } from "@phosphor-icons/react";
import { BuildingsIcon, LockSimpleIcon, UsersIcon } from "../../components/icons.tsx";
import { useState, type ComponentType } from "react";
import type { DriveItem } from "@polen/shared";
import { MenuRow, PointerMenu, type MenuPoint } from "../../components/pointer-menu.tsx";
import { useI18n } from "../../lib/i18n.tsx";

export function OriginBadge({ origin }: { origin: "made" | "uploaded" }) {
  const { t } = useI18n();
  if (origin === "made") {
    return (
      <span className="file-chip made">
        <span className="file-chip-dot" aria-hidden="true" />
        {t("drive.item.madeChip")}
      </span>
    );
  }
  return <span className="file-chip">{t("files.why.uploaded")}</span>;
}

export function OriginChip({ item }: { item: DriveItem }) {
  if (item.kind === "file" && item.access.owner) return <OriginBadge origin="uploaded" />;
  return null;
}

export function AudienceChip({ item }: { item: DriveItem }) {
  const { t, plural } = useI18n();
  const readers = item.readers;
  if (!item.access.owner && !readers) return null;
  let Icon: ComponentType<IconProps> = LockSimpleIcon;
  let label = t("files.readers.onlyYou");
  if (readers?.company) {
    Icon = BuildingsIcon;
    label = t("files.readers.company");
  } else if (readers && readers.count > 0) {
    Icon = UsersIcon;
    label = plural("files.readers.more", readers.count);
  }
  return (
    <span className="file-who">
      <Icon size={16} weight="bold" aria-hidden="true" />
      {label}
    </span>
  );
}

export type MoreRow = {
  key: string;
  Icon: ComponentType<{ size?: number; className?: string }>;
  label: string;
  hint?: string;
  onClick: () => void;
};

const menuWidth = 232;

export function MoreMenu({ rows }: { rows: MoreRow[] }) {
  const { t } = useI18n();
  const [point, setPoint] = useState<MenuPoint | null>(null);
  if (rows.length === 0) return null;
  return (
    <>
      <button
        type="button"
        className={`ib${point ? " on" : ""}`}
        aria-label={t("drive.item.moreActions")}
        title={t("drive.item.moreActions")}
        aria-haspopup="menu"
        aria-expanded={point !== null}
        onClick={(event) => {
          const box = event.currentTarget.getBoundingClientRect();
          setPoint({ x: Math.max(8, box.right - menuWidth), y: box.bottom + 4 });
        }}
      >
        <DotsThreeIcon size={20} weight="bold" />
      </button>
      {point ? (
        <PointerMenu point={point} label={t("drive.item.moreActions")} side="bottom" onClose={() => setPoint(null)}>
          {rows.map((row) => (
            <MenuRow
              key={row.key}
              Icon={row.Icon}
              label={row.label}
              hint={row.hint}
              onClick={() => {
                setPoint(null);
                row.onClick();
              }}
            />
          ))}
        </PointerMenu>
      ) : null}
    </>
  );
}
