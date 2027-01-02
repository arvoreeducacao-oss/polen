import {
  ArrowRightIcon,
  CaretDownIcon,
  ChartBarIcon,
  CircleIcon,
  LineSegmentIcon,
  RectangleIcon,
  ShapesIcon,
  SquareIcon,
  TableIcon,
  TextTIcon,
  TriangleIcon,
} from "@phosphor-icons/react";
import { PictureIcon } from "../../../components/icons.tsx";
import { deckShapeTypes, type DeckShapeType } from "@polen/shared";
import type { MessageKey } from "@polen/shared/i18n";
import type { ReactNode } from "react";
import { useI18n } from "../../../lib/i18n.tsx";
import { usePopover } from "../../work/shared/hooks.ts";

export type InsertKind = "text" | "image" | "table" | "chart" | { shape: DeckShapeType };

const shapeNames: Record<DeckShapeType, MessageKey> = {
  rect: "slides.shape.rect",
  rounded: "slides.shape.rounded",
  ellipse: "slides.shape.ellipse",
  triangle: "slides.shape.triangle",
  arrow: "slides.shape.arrow",
  line: "slides.shape.line",
};

const shapeIcons: Record<DeckShapeType, ReactNode> = {
  rect: <SquareIcon size={16} />,
  rounded: <RectangleIcon size={16} />,
  ellipse: <CircleIcon size={16} />,
  triangle: <TriangleIcon size={16} />,
  arrow: <ArrowRightIcon size={16} />,
  line: <LineSegmentIcon size={16} />,
};

function InsertButton({
  icon,
  label,
  compact,
  disabled,
  onClick,
}: {
  icon: ReactNode;
  label: string;
  compact: boolean;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      className={compact ? "ib" : "deck-insert"}
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={onClick}
    >
      {icon}
      {compact ? null : <span>{label}</span>}
    </button>
  );
}

export function InsertBar({
  compact,
  canPickImage,
  onInsert,
}: {
  compact: boolean;
  canPickImage: boolean;
  onInsert: (kind: InsertKind) => void;
}) {
  const { t } = useI18n();
  const shapes = usePopover<HTMLDivElement>();
  return (
    <div className="deck-insert-bar" role="group" aria-label={t("slides.insert.label")}>
      <InsertButton
        icon={<TextTIcon size={16} />}
        label={t("slides.insert.text")}
        compact={compact}
        onClick={() => onInsert("text")}
      />
      <InsertButton
        icon={<PictureIcon size={16} />}
        label={t("slides.insert.image")}
        compact={compact}
        disabled={!canPickImage}
        onClick={() => onInsert("image")}
      />
      <div className="pop-anchor" ref={shapes.ref}>
        <button
          className={compact ? `ib${shapes.open ? " on" : ""}` : `deck-insert${shapes.open ? " on" : ""}`}
          aria-haspopup="menu"
          aria-expanded={shapes.open}
          aria-label={t("slides.insert.shape")}
          title={t("slides.insert.shape")}
          onClick={() => shapes.setOpen((current) => !current)}
        >
          <ShapesIcon size={16} />
          {compact ? null : (
            <>
              <span>{t("slides.insert.shape")}</span>
              <CaretDownIcon size={11} />
            </>
          )}
        </button>
        {shapes.open ? (
          <div className="pop artifact-menu deck-shape-menu" role="menu" style={{ left: 0, top: 36, width: 220 }}>
            {deckShapeTypes.map((shape) => (
              <button
                key={shape}
                role="menuitem"
                className="menu-row"
                onClick={() => {
                  shapes.setOpen(false);
                  onInsert({ shape });
                }}
              >
                {shapeIcons[shape]}
                {t(shapeNames[shape])}
              </button>
            ))}
          </div>
        ) : null}
      </div>
      <InsertButton
        icon={<TableIcon size={16} />}
        label={t("slides.insert.table")}
        compact={compact}
        onClick={() => onInsert("table")}
      />
      <InsertButton
        icon={<ChartBarIcon size={16} />}
        label={t("slides.insert.chart")}
        compact={compact}
        onClick={() => onInsert("chart")}
      />
    </div>
  );
}
