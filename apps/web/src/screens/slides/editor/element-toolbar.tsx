import {
  AlignBottomSimpleIcon,
  AlignCenterHorizontalSimpleIcon,
  AlignCenterVerticalSimpleIcon,
  AlignLeftSimpleIcon,
  AlignRightSimpleIcon,
  AlignTopSimpleIcon,
  ArrowDownIcon,
  ArrowUpIcon,
  EqualsIcon,
  MinusIcon,
  PlusIcon,
  StackMinusIcon,
  StackPlusIcon,
  TextAaIcon,
  TextAlignCenterIcon,
  TextAlignLeftIcon,
  TextAlignRightIcon,
  TextBIcon,
} from "@phosphor-icons/react";
import {
  ColumnsIcon,
  CopyIcon,
  PaintBucketIcon,
  PictureIcon,
  RowsIcon,
  SparkleIcon,
  TrashIcon,
} from "../../../components/icons.tsx";
import type { DeckAlignEdge, DeckElement, DeckElementPatch } from "@polen/shared";
import type { MessageKey } from "@polen/shared/i18n";
import type { CSSProperties, ReactNode } from "react";
import { useI18n } from "../../../lib/i18n.tsx";
import { shortcutText } from "../../../lib/keyboard.ts";
import { usePopover } from "../../work/shared/hooks.ts";
import { deckColor, type DeckTheme } from "../themes.ts";

export type LayerOrder = "front" | "forward" | "backward" | "back";

const alignItems: { edge: DeckAlignEdge; label: MessageKey; icon: ReactNode }[] = [
  { edge: "left", label: "slides.arrange.left", icon: <AlignLeftSimpleIcon size={16} /> },
  { edge: "center", label: "slides.arrange.center", icon: <AlignCenterHorizontalSimpleIcon size={16} /> },
  { edge: "right", label: "slides.arrange.right", icon: <AlignRightSimpleIcon size={16} /> },
  { edge: "top", label: "slides.arrange.top", icon: <AlignTopSimpleIcon size={16} /> },
  { edge: "middle", label: "slides.arrange.middle", icon: <AlignCenterVerticalSimpleIcon size={16} /> },
  { edge: "bottom", label: "slides.arrange.bottom", icon: <AlignBottomSimpleIcon size={16} /> },
];

const orderItems: { order: LayerOrder; label: MessageKey; keys: string; icon: ReactNode }[] = [
  { order: "front", label: "slides.arrange.front", keys: "Mod+Shift+]", icon: <StackPlusIcon size={16} /> },
  { order: "forward", label: "slides.arrange.forward", keys: "Mod+]", icon: <ArrowUpIcon size={16} /> },
  { order: "backward", label: "slides.arrange.backward", keys: "Mod+[", icon: <ArrowDownIcon size={16} /> },
  { order: "back", label: "slides.arrange.back", keys: "Mod+Shift+[", icon: <StackMinusIcon size={16} /> },
];

export const elementColors = [
  "text",
  "muted",
  "accent",
  "accentSoft",
  "onAccent",
  "surface",
  "background",
  "line",
  "none",
] as const;

const colorNames: Record<(typeof elementColors)[number], MessageKey> = {
  text: "slides.style.color.text",
  muted: "slides.style.color.muted",
  accent: "slides.style.color.accent",
  accentSoft: "slides.style.color.accentSoft",
  onAccent: "slides.style.color.onAccent",
  surface: "slides.style.color.surface",
  background: "slides.style.color.background",
  line: "slides.style.color.line",
  none: "slides.style.color.none",
};

const textAligns = ["left", "center", "right"] as const;

function ColorMenu({
  label,
  icon,
  value,
  theme,
  allowNone,
  onPick,
}: {
  label: string;
  icon: ReactNode;
  value: string;
  theme: DeckTheme;
  allowNone: boolean;
  onPick: (color: string) => void;
}) {
  const { t } = useI18n();
  const menu = usePopover<HTMLDivElement>();
  return (
    <div className="pop-anchor" ref={menu.ref}>
      <button
        className={`deck-tool${menu.open ? " on" : ""}`}
        aria-label={label}
        title={label}
        aria-haspopup="menu"
        aria-expanded={menu.open}
        onClick={() => menu.setOpen((current) => !current)}
      >
        {icon}
        <span className="deck-tool-swatch" style={{ background: deckColor(theme, value) }} />
      </button>
      {menu.open ? (
        <div className="pop artifact-menu deck-color-menu" role="menu" style={{ left: 0, top: 36, width: 200 }}>
          {elementColors
            .filter((color) => allowNone || color !== "none")
            .map((color) => (
              <button
                key={color}
                role="menuitemradio"
                aria-checked={color === value}
                className={`menu-row${color === value ? " on" : ""}`}
                onClick={() => {
                  menu.setOpen(false);
                  onPick(color);
                }}
              >
                <span
                  className={`deck-tool-swatch big${color === "none" ? " none" : ""}`}
                  style={{ background: deckColor(theme, color), borderColor: theme.line }}
                />
                {t(colorNames[color])}
              </button>
            ))}
        </div>
      ) : null}
    </div>
  );
}

function AlignMenu({
  count,
  onAlign,
  onDistribute,
  onSameSize,
  onOrder,
}: {
  count: number;
  onAlign: (edge: DeckAlignEdge) => void;
  onDistribute: (axis: "x" | "y") => void;
  onSameSize: () => void;
  onOrder: (order: LayerOrder) => void;
}) {
  const { t } = useI18n();
  const menu = usePopover<HTMLDivElement>();
  const close = (run: () => void) => () => {
    menu.setOpen(false);
    run();
  };
  return (
    <div className="pop-anchor" ref={menu.ref}>
      <button
        className={`deck-tool${menu.open ? " on" : ""}`}
        aria-label={t("slides.arrange.align")}
        title={t("slides.arrange.align")}
        aria-haspopup="menu"
        aria-expanded={menu.open}
        onClick={() => menu.setOpen((current) => !current)}
      >
        <AlignTopSimpleIcon size={16} />
      </button>
      {menu.open ? (
        <div
          className="pop artifact-menu deck-align-menu"
          role="menu"
          style={{ left: 0, top: 36, minWidth: 250, width: "max-content" }}
        >
          <div className="deck-menu-label">{t("slides.arrange.alignHeading")}</div>
          <div className="deck-align-row">
            {alignItems.map((item) => (
              <button
                key={item.edge}
                role="menuitem"
                className="deck-tool"
                aria-label={t(item.label)}
                title={t(item.label)}
                onClick={close(() => onAlign(item.edge))}
              >
                {item.icon}
              </button>
            ))}
          </div>
          {count > 2 ? (
            <>
              <button role="menuitem" className="menu-row" onClick={close(() => onDistribute("x"))}>
                <ColumnsIcon size={16} />
                {t("slides.arrange.distributeX")}
              </button>
              <button role="menuitem" className="menu-row" onClick={close(() => onDistribute("y"))}>
                <RowsIcon size={16} />
                {t("slides.arrange.distributeY")}
              </button>
            </>
          ) : null}
          {count > 1 ? (
            <button role="menuitem" className="menu-row" onClick={close(onSameSize)}>
              <EqualsIcon size={16} />
              {t("slides.arrange.sameSize")}
            </button>
          ) : null}
          <div className="deck-menu-label">{t("slides.arrange.orderHeading")}</div>
          {orderItems.map((item) => (
            <button key={item.order} role="menuitem" className="menu-row" onClick={close(() => onOrder(item.order))}>
              {item.icon}
              {t(item.label)}
              <kbd className="deck-kbd">{shortcutText(item.keys)}</kbd>
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

export function ElementToolbar({
  style,
  count,
  element,
  canDelete,
  theme,
  extra,
  onOrder,
  onAlign,
  onDistribute,
  onSameSize,
  onDuplicate,
  onDelete,
  onAsk,
  onStyle,
}: {
  style: CSSProperties;
  count: number;
  element: DeckElement | null;
  canDelete: boolean;
  theme: DeckTheme;
  extra?: ReactNode;
  onOrder: (order: LayerOrder) => void;
  onAlign: (edge: DeckAlignEdge) => void;
  onDistribute: (axis: "x" | "y") => void;
  onSameSize: () => void;
  onDuplicate: () => void;
  onDelete: () => void;
  onAsk?: () => void;
  onStyle: (patch: DeckElementPatch) => void;
}) {
  const { t } = useI18n();
  const kept = element?.keptAs ?? null;
  const styled = element && !kept && (element.kind === "text" || element.kind === "shape") ? element : null;
  const nextAlign = styled ? textAligns[(textAligns.indexOf(styled.align) + 1) % textAligns.length] : "left";
  const alignIcon =
    styled?.align === "center" ? (
      <TextAlignCenterIcon size={16} />
    ) : styled?.align === "right" ? (
      <TextAlignRightIcon size={16} />
    ) : (
      <TextAlignLeftIcon size={16} />
    );
  return (
    <div
      className="deck-element-toolbar"
      role="toolbar"
      aria-label={t("slides.arrange.toolbar")}
      style={style}
      onPointerDown={(event) => event.stopPropagation()}
    >
      {count > 1 ? <span className="deck-tool-count">{t("slides.arrange.selected", { count })}</span> : null}
      {kept ? (
        <>
          <span className="deck-tool-badge" data-kept={kept}>
            <PictureIcon size={13} />
            {t(kept === "picture" ? "slides.import.picture" : "slides.import.placeholder")}
          </span>
          <span className="deck-tool-sep" />
        </>
      ) : null}
      {styled ? (
        <>
          <button
            className="deck-tool"
            aria-label={t("slides.style.smaller")}
            title={t("slides.style.smaller")}
            onClick={() => onStyle({ size: Math.max(8, Math.round(styled.size / 1.15)) })}
          >
            <MinusIcon size={14} />
          </button>
          <span className="deck-tool-value" aria-hidden="true">
            {Math.round(styled.size)}
          </span>
          <button
            className="deck-tool"
            aria-label={t("slides.style.bigger")}
            title={t("slides.style.bigger")}
            onClick={() => onStyle({ size: Math.min(200, Math.round(styled.size * 1.15)) })}
          >
            <PlusIcon size={14} />
          </button>
          <button
            className={`deck-tool${styled.bold ? " on" : ""}`}
            aria-label={t("slides.style.bold")}
            aria-pressed={styled.bold}
            title={t("slides.style.bold")}
            onClick={() => onStyle({ bold: !styled.bold })}
          >
            <TextBIcon size={16} />
          </button>
          <button
            className="deck-tool"
            aria-label={t("slides.style.alignText")}
            title={t("slides.style.alignText")}
            onClick={() => onStyle({ align: nextAlign })}
          >
            {alignIcon}
          </button>
          <ColorMenu
            label={t("slides.style.textColor")}
            icon={<TextAaIcon size={16} />}
            value={styled.color}
            theme={theme}
            allowNone={false}
            onPick={(color) => onStyle({ color })}
          />
          {styled.kind === "shape" ? (
            <ColorMenu
              label={t("slides.style.fill")}
              icon={<PaintBucketIcon size={16} />}
              value={styled.fill}
              theme={theme}
              allowNone
              onPick={(fill) => onStyle({ fill })}
            />
          ) : null}
          <span className="deck-tool-sep" />
        </>
      ) : null}
      {extra ? (
        <>
          {extra}
          <span className="deck-tool-sep" />
        </>
      ) : null}
      <button
        className="deck-tool"
        aria-label={t("slides.arrange.front")}
        title={t("slides.arrange.front")}
        onClick={() => onOrder("front")}
      >
        <StackPlusIcon size={16} />
      </button>
      <button
        className="deck-tool"
        aria-label={t("slides.arrange.back")}
        title={t("slides.arrange.back")}
        onClick={() => onOrder("back")}
      >
        <StackMinusIcon size={16} />
      </button>
      <AlignMenu
        count={count}
        onAlign={onAlign}
        onDistribute={onDistribute}
        onSameSize={onSameSize}
        onOrder={onOrder}
      />
      {canDelete ? (
        <>
          <span className="deck-tool-sep" />
          <button
            className="deck-tool"
            aria-label={t("slides.arrange.duplicate")}
            title={t("slides.arrange.duplicate")}
            onClick={onDuplicate}
          >
            <CopyIcon size={16} />
          </button>
          <button
            className="deck-tool"
            aria-label={t("slides.arrange.delete")}
            title={t("slides.arrange.delete")}
            onClick={onDelete}
          >
            <TrashIcon size={16} />
          </button>
        </>
      ) : null}
      {onAsk ? (
        <>
          <span className="deck-tool-sep" />
          <button className="deck-tool ask" onClick={onAsk}>
            <SparkleIcon size={14} />
            {t(kept ? "slides.import.rebuild" : "slides.arrange.ask")}
          </button>
        </>
      ) : null}
    </div>
  );
}
