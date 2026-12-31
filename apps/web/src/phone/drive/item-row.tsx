import { CaretRightIcon, DotsThreeIcon } from "@phosphor-icons/react";
import type { ReactNode } from "react";
import { Link } from "react-router";
import { useI18n } from "../../lib/i18n.tsx";
import { Highlighted } from "../../screens/search/search-result.tsx";
import { heldRowOf, type HeldRow } from "../item-menu.tsx";
import { useRowTouch } from "../row-touch.ts";
import { feel } from "../touch.ts";
import { PickMark } from "./tiles.tsx";

export type RowPick = { on: boolean; toggle: (() => void) | null };

const noWords: readonly string[] = [];

export type ItemRowText = {
  tile: ReactNode;
  title: string;
  kind?: string;
  line: string | null;
  found?: string | null;
  words?: readonly string[];
  marks?: ReactNode;
};

export function ItemText({ tile, title, kind, line, found, words = noWords, marks }: ItemRowText) {
  return (
    <>
      {tile}
      <span className="ph-grow">
        <span className="ph-file-title">
          <span className="ph-item-title ph-cut">
            <Highlighted text={title} words={words} />
          </span>
          {marks}
        </span>
        {kind ? <span className="sr-only">{kind}</span> : null}
        {found ? (
          <span className="ph-item-line ph-cut">
            <Highlighted text={found} words={words} />
          </span>
        ) : null}
        {line ? (
          <span className="ph-item-line ph-cut">
            <Highlighted text={line} words={words} />
          </span>
        ) : null}
      </span>
    </>
  );
}

export function ItemRow({
  to,
  pick,
  onMore,
  onHold,
  ...text
}: ItemRowText & {
  to: string;
  pick?: RowPick | null;
  onMore?: () => void;
  onHold?: (row: HeldRow) => void;
}) {
  const { t } = useI18n();
  const touch = useRowTouch(!pick && onHold ? { onHold: (row) => onHold(heldRowOf(row)) } : {});
  if (pick) {
    const { on, toggle } = pick;
    return (
      <li className="ph-led ph-file-row ph-file-row-picking" {...touch}>
        <button
          type="button"
          role="checkbox"
          aria-checked={on}
          disabled={!toggle}
          className="ph-item"
          onClick={() => {
            feel("pick");
            toggle?.();
          }}
        >
          <PickMark on={on} />
          <ItemText {...text} line={toggle ? text.line : t("phoneScreens.drive.notInDrive")} />
        </button>
      </li>
    );
  }
  return (
    <li className="ph-led ph-file-row" {...touch}>
      <Link className="ph-item" to={to} draggable={false} onClick={() => feel("tap")}>
        <ItemText {...text} />
        {onMore ? null : <CaretRightIcon size={16} weight="bold" className="ph-faint" aria-hidden="true" />}
      </Link>
      {onMore ? (
        <button
          type="button"
          className="ph-hit ph-file-more"
          aria-label={t("drive.more", { title: text.title })}
          aria-haspopup="dialog"
          onClick={() => {
            feel("tap");
            onMore();
          }}
        >
          <DotsThreeIcon size={22} weight="bold" aria-hidden="true" />
        </button>
      ) : null}
    </li>
  );
}
