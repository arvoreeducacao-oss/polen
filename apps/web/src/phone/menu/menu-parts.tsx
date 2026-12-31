import type { ReactNode } from "react";
import { Link } from "react-router";
import { useI18n } from "../../lib/i18n.tsx";
import { heldRowOf, type HeldRow } from "../item-menu.tsx";
import { useRowTouch } from "../row-touch.ts";
import { feel } from "../touch.ts";

export function MenuGroup({
  id,
  title,
  count,
  children,
}: {
  id: string;
  title: string;
  count?: number;
  children: ReactNode;
}) {
  return (
    <section aria-labelledby={`ph-menu-${id}`}>
      <h3 id={`ph-menu-${id}`} className="ph-under-head">
        {title}
        {count ? <span className="num">{count}</span> : null}
      </h3>
      {children}
    </section>
  );
}

export function MenuRowText({ lead, title, end }: { lead?: ReactNode; title: string; end?: ReactNode }) {
  return (
    <>
      {lead}
      <span className="ph-grow ph-cut">{title}</span>
      {end}
    </>
  );
}

export function MenuRow({
  to,
  strong = false,
  onHold,
  name,
  ...text
}: {
  to: string;
  strong?: boolean;
  onHold?: (row: HeldRow) => void;
  name?: string;
  lead?: ReactNode;
  title: string;
  end?: ReactNode;
}) {
  const touch = useRowTouch({ onHold: onHold && ((row) => onHold(heldRowOf(row))) });
  return (
    <li {...touch}>
      <Link
        className={strong ? "ph-under-row strong" : "ph-under-row"}
        to={to}
        draggable={false}
        aria-label={name}
        onClick={() => feel("tap")}
      >
        <MenuRowText {...text} />
      </Link>
    </li>
  );
}

export function SeeAll({ onOpen }: { onOpen: () => void }) {
  const { t } = useI18n();
  return (
    <button
      type="button"
      className="ph-under-row quiet"
      onClick={() => {
        feel("tap");
        onOpen();
      }}
    >
      {t("phoneScreens.seeAll")}
    </button>
  );
}
