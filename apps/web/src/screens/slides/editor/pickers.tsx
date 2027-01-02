import { ArrowsLeftRightIcon, CaretDownIcon, CaretUpIcon, CheckIcon } from "@phosphor-icons/react";
import { ArrowCounterClockwiseIcon, CopyIcon, LayoutIcon, PaletteIcon } from "../../../components/icons.tsx";
import {
  deckLayouts,
  deckThemes,
  deckTransitions,
  type DeckLayout,
  type DeckThemeName,
  type DeckTransition,
} from "@polen/shared";
import type { MessageKey } from "@polen/shared/i18n";
import type { ReactNode } from "react";
import { useI18n } from "../../../lib/i18n.tsx";
import { usePopover } from "../../work/shared/hooks.ts";
import { deckTheme } from "../themes.ts";

export const layoutNameKeys: Record<DeckLayout, MessageKey> = {
  title: "slides.layout.title",
  section: "slides.layout.section",
  bullets: "slides.layout.bullets",
  two_columns: "slides.layout.twoColumns",
  three_columns: "slides.layout.threeColumns",
  big_numbers: "slides.layout.bigNumbers",
  quote: "slides.layout.quote",
  image_text: "slides.layout.imageText",
  table: "slides.layout.table",
  chart: "slides.layout.chart",
  timeline: "slides.layout.timeline",
  closing: "slides.layout.closing",
  free: "slides.layout.free",
};

export const transitionNameKeys: Record<DeckTransition, MessageKey> = {
  none: "slides.transition.none",
  fade: "slides.transition.fade",
  push: "slides.transition.push",
  wipe: "slides.transition.wipe",
};

export const themeNameKeys: Record<DeckThemeName, MessageKey> = {
  moss: "slides.theme.moss",
  paper: "slides.theme.paper",
  ocean: "slides.theme.ocean",
  graphite: "slides.theme.graphite",
};

function Bar({ x, y, w, h = 3, strong = false }: { x: number; y: number; w: number; h?: number; strong?: boolean }) {
  return <rect x={x} y={y} width={w} height={h} rx={1.5} className={strong ? "g-strong" : "g-soft"} />;
}

export function LayoutGlyph({ layout }: { layout: DeckLayout }) {
  const parts: ReactNode[] = [];
  const heading = (width = 30) => parts.push(<Bar key="h" x={6} y={6} w={width} h={4} strong />);
  switch (layout) {
    case "title":
      parts.push(<Bar key="t" x={6} y={14} w={34} h={5} strong />, <Bar key="s" x={6} y={22} w={20} />);
      break;
    case "section":
      parts.push(
        <rect key="bg" x={0} y={0} width={64} height={36} className="g-fill" />,
        <Bar key="t" x={6} y={16} w={28} h={4} strong />,
      );
      break;
    case "closing":
      parts.push(<Bar key="t" x={20} y={14} w={24} h={4} strong />, <Bar key="s" x={24} y={21} w={16} />);
      break;
    case "bullets":
      heading();
      [14, 19, 24].forEach((y) => parts.push(<Bar key={y} x={6} y={y} w={40} />));
      break;
    case "two_columns":
      heading();
      [14, 19, 24].forEach((y) =>
        parts.push(<Bar key={`a${y}`} x={6} y={y} w={22} />, <Bar key={`b${y}`} x={34} y={y} w={22} />),
      );
      break;
    case "three_columns":
      heading();
      [6, 24, 42].forEach((x) =>
        parts.push(<rect key={x} x={x} y={14} width={16} height={16} rx={2} className="g-card" />),
      );
      break;
    case "big_numbers":
      heading();
      [6, 24, 42].forEach((x) =>
        parts.push(<rect key={x} x={x} y={15} width={14} height={6} rx={1.5} className="g-accent" />),
      );
      break;
    case "quote":
      parts.push(
        <Bar key="q1" x={10} y={12} w={42} />,
        <Bar key="q2" x={10} y={17} w={34} />,
        <Bar key="a" x={10} y={25} w={14} />,
      );
      break;
    case "image_text":
      parts.push(
        <rect key="i" x={36} y={5} width={23} height={26} rx={2} className="g-fill" />,
        <Bar key="h" x={6} y={8} w={22} h={4} strong />,
      );
      [16, 21].forEach((y) => parts.push(<Bar key={y} x={6} y={y} w={24} />));
      break;
    case "table":
      heading();
      [14, 19, 24, 29].forEach((y) =>
        parts.push(<rect key={y} x={6} y={y} width={52} height={1} className="g-strong" />),
      );
      break;
    case "chart":
      heading();
      parts.push(
        <rect key="a" x={8} y={16} width={10} height={14} className="g-accent" />,
        <rect key="b" x={22} y={20} width={10} height={10} className="g-accent soft" />,
        <rect key="c" x={36} y={24} width={10} height={6} className="g-accent softer" />,
      );
      break;
    case "timeline":
      heading();
      parts.push(<rect key="l" x={6} y={20} width={52} height={1} className="g-strong" />);
      [8, 30, 52].forEach((x) => parts.push(<circle key={x} cx={x} cy={20.5} r={2.2} className="g-accent" />));
      break;
    case "free":
      parts.push(
        <rect key="a" x={8} y={7} width={20} height={10} rx={2} className="g-card" />,
        <circle key="b" cx={46} cy={13} r={6} className="g-accent soft" />,
        <Bar key="c" x={14} y={25} w={36} />,
      );
      break;
  }
  return (
    <svg className="deck-layout-glyph" viewBox="0 0 64 36" aria-hidden="true">
      {parts}
    </svg>
  );
}

export function LayoutPicker({
  value,
  disabled,
  onPick,
  onReset,
}: {
  value: DeckLayout;
  disabled?: boolean;
  onPick: (layout: DeckLayout) => void;
  onReset?: () => void;
}) {
  const { t } = useI18n();
  const { open, setOpen, ref } = usePopover<HTMLDivElement>();
  return (
    <div className="pop-anchor" ref={ref}>
      <button
        className={`chip${open ? " on" : ""}`}
        aria-haspopup="listbox"
        aria-expanded={open}
        disabled={disabled}
        onClick={() => setOpen((current) => !current)}
      >
        <LayoutIcon size={14} />
        {t(layoutNameKeys[value])}
        {open ? <CaretUpIcon size={11} /> : <CaretDownIcon size={11} />}
      </button>
      {open ? (
        <div className="pop deck-layout-menu" style={{ left: 0, top: 36 }}>
          <div className="deck-menu-head">
            <span>{t("slides.editor.layouts")}</span>
            <span className="faint">{t("slides.editor.layoutsHelp")}</span>
          </div>
          <div className="deck-layout-grid" role="listbox" aria-label={t("slides.editor.layouts")}>
            {deckLayouts.map((layout) => (
              <button
                key={layout}
                role="option"
                aria-selected={layout === value}
                className={`deck-layout-option${layout === value ? " on" : ""}`}
                onClick={() => {
                  onPick(layout);
                  setOpen(false);
                }}
              >
                <LayoutGlyph layout={layout} />
                <span>{t(layoutNameKeys[layout])}</span>
              </button>
            ))}
          </div>
          {onReset ? (
            <button
              className="menu-row deck-layout-reset"
              onClick={() => {
                onReset();
                setOpen(false);
              }}
            >
              <ArrowCounterClockwiseIcon size={14} />
              <span>{t("slides.layout.reset")}</span>
              <span className="faint">{t("slides.layout.resetHelp")}</span>
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

export function ThemePicker({
  value,
  disabled,
  onPick,
}: {
  value: DeckThemeName;
  disabled?: boolean;
  onPick: (theme: DeckThemeName) => void;
}) {
  const { t } = useI18n();
  const { open, setOpen, ref } = usePopover<HTMLDivElement>();
  return (
    <div className="pop-anchor" ref={ref}>
      <button
        className={`chip${open ? " on" : ""}`}
        aria-haspopup="menu"
        aria-expanded={open}
        disabled={disabled}
        onClick={() => setOpen((current) => !current)}
      >
        <PaletteIcon size={14} />
        {t(themeNameKeys[value])}
        {open ? <CaretUpIcon size={11} /> : <CaretDownIcon size={11} />}
      </button>
      {open ? (
        <div className="pop artifact-menu deck-theme-menu" role="menu" style={{ left: 0, top: 36, width: 220 }}>
          {deckThemes.map((name) => {
            const theme = deckTheme(name);
            return (
              <button
                key={name}
                role="menuitemradio"
                aria-checked={name === value}
                className={`menu-row${name === value ? " on" : ""}`}
                onClick={() => {
                  onPick(name);
                  setOpen(false);
                }}
              >
                {name === value ? <CheckIcon size={14} className="menu-check" /> : null}
                <span className="deck-swatch" style={{ background: theme.background, borderColor: theme.line }}>
                  <span style={{ background: theme.accent }} />
                  <span style={{ background: theme.text }} />
                </span>
                {t(themeNameKeys[name])}
              </button>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}

function TransitionGlyph({ transition }: { transition: DeckTransition }) {
  const parts: ReactNode[] = [];
  switch (transition) {
    case "none":
      parts.push(<rect key="a" x={6} y={2} width={20} height={14} rx={2} className="g-soft" />);
      break;
    case "fade":
      parts.push(
        <rect key="a" x={2} y={2} width={20} height={14} rx={2} className="g-soft" />,
        <rect key="b" x={10} y={2} width={20} height={14} rx={2} className="g-accent soft" />,
      );
      break;
    case "push":
      parts.push(
        <rect key="a" x={-6} y={2} width={16} height={14} rx={2} className="g-soft" />,
        <rect key="b" x={12} y={2} width={20} height={14} rx={2} className="g-accent" />,
      );
      break;
    case "wipe":
      parts.push(
        <rect key="a" x={6} y={2} width={20} height={14} rx={2} className="g-soft" />,
        <rect key="b" x={6} y={2} width={11} height={14} rx={2} className="g-accent" />,
        <rect key="c" x={17} y={1} width={1.5} height={16} className="g-strong" />,
      );
      break;
  }
  return (
    <svg className="deck-layout-glyph deck-transition-glyph" viewBox="0 0 32 18" aria-hidden="true">
      {parts}
    </svg>
  );
}

export function TransitionPicker({
  value,
  allSame,
  disabled,
  onPick,
  onApplyAll,
}: {
  value: DeckTransition;
  allSame: boolean;
  disabled?: boolean;
  onPick: (transition: DeckTransition) => void;
  onApplyAll: () => void;
}) {
  const { t } = useI18n();
  const { open, setOpen, ref } = usePopover<HTMLDivElement>();
  return (
    <div className="pop-anchor" ref={ref}>
      <button
        className={`chip${open ? " on" : ""}`}
        aria-haspopup="menu"
        aria-expanded={open}
        disabled={disabled}
        onClick={() => setOpen((current) => !current)}
      >
        <ArrowsLeftRightIcon size={14} />
        {value === "none"
          ? t("slides.transition.label")
          : t("slides.transition.onSlide", { name: t(transitionNameKeys[value]) })}
        {open ? <CaretUpIcon size={11} /> : <CaretDownIcon size={11} />}
      </button>
      {open ? (
        <div
          className="pop artifact-menu deck-transition-menu"
          role="menu"
          aria-label={t("slides.transition.label")}
          style={{ left: 0, top: 36, width: 240 }}
        >
          <p className="deck-transition-help faint">{t("slides.transition.help")}</p>
          {deckTransitions.map((transition) => (
            <button
              key={transition}
              role="menuitemradio"
              aria-checked={transition === value}
              className={`menu-row${transition === value ? " on" : ""}`}
              onClick={() => {
                onPick(transition);
                setOpen(false);
              }}
            >
              {transition === value ? <CheckIcon size={14} className="menu-check" /> : null}
              <TransitionGlyph transition={transition} />
              {t(transitionNameKeys[transition])}
            </button>
          ))}
          <div className="divider deck-transition-divider" role="separator" />
          <button
            role="menuitem"
            className="menu-row"
            disabled={allSame}
            onClick={() => {
              onApplyAll();
              setOpen(false);
            }}
          >
            <CopyIcon size={14} className="menu-icon" />
            {t("slides.transition.applyAll")}
          </button>
        </div>
      ) : null}
    </div>
  );
}
