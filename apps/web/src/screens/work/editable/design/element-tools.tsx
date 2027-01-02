import type { DesignFrame, HtmlDeckFrameLayer } from "@polen/shared";
import {
  CaretDownIcon,
  CursorClickIcon,
  CursorTextIcon,
  LinkBreakIcon,
  LinkSimpleIcon,
  ListBulletsIcon,
  ShapesIcon,
  SparkleIcon,
  SquareIcon,
  TextAlignLeftIcon,
  TextboxIcon,
  TextHIcon,
} from "@phosphor-icons/react";
import { PictureIcon } from "../../../../components/icons.tsx";
import { useLayoutEffect, useRef, useState } from "react";
import { useI18n } from "../../../../lib/i18n.tsx";
import type { CanvasSize } from "./canvas-math.ts";
import { usePopover } from "../../shared/hooks.ts";
import { DeviceIcon } from "./device-icon.tsx";
import {
  elementKind,
  elementKindLabel,
  elementToolbarPlace,
  layerPadding,
  type ElementKind,
  type ScreenRect,
  type SelectedElement,
} from "./selection.ts";

export function ElementIcon({ kind, size }: { kind: ElementKind; size: number }) {
  if (kind === "heading") return <TextHIcon size={size} />;
  if (kind === "text") return <TextAlignLeftIcon size={size} />;
  if (kind === "button") return <CursorClickIcon size={size} />;
  if (kind === "image") return <PictureIcon size={size} />;
  if (kind === "drawing") return <ShapesIcon size={size} />;
  if (kind === "field") return <TextboxIcon size={size} />;
  if (kind === "list") return <ListBulletsIcon size={size} />;
  return <SquareIcon size={size} />;
}

function LinkMenu({
  frames,
  current,
  link,
  onLink,
}: {
  frames: DesignFrame[];
  current: DesignFrame;
  link: string | null;
  onLink: (target: string | null) => void;
}) {
  const { t } = useI18n();
  const { open, setOpen, ref } = usePopover<HTMLDivElement>();
  const target = frames.find((frame) => frame.id === link) ?? null;
  return (
    <div className="pop-anchor" ref={ref}>
      <button
        className={`design-element-tool${target ? " linked" : ""}`}
        aria-haspopup="menu"
        aria-expanded={open}
        title={target ? t("design.linkedTo", { name: target.name }) : t("design.linkTo")}
        onClick={() => setOpen((value) => !value)}
      >
        <LinkSimpleIcon size={14} />
        <span className="design-element-link-name">{target ? target.name : t("design.linkTo")}</span>
        <CaretDownIcon size={11} />
      </button>
      {open ? (
        <div className="pop design-link-menu" role="menu">
          {frames
            .filter((frame) => frame.id !== current.id)
            .map((frame) => (
              <button
                key={frame.id}
                className={`menu-row${frame.id === link ? " on" : ""}`}
                role="menuitemradio"
                aria-checked={frame.id === link}
                onClick={() => {
                  onLink(frame.id);
                  setOpen(false);
                }}
              >
                <DeviceIcon device={frame.device} size={15} />
                <span className="menu-title">{frame.name}</span>
              </button>
            ))}
          {target ? (
            <button
              className="menu-row design-link-remove"
              role="menuitem"
              onClick={() => {
                onLink(null);
                setOpen(false);
              }}
            >
              <LinkBreakIcon size={15} />
              <span className="menu-title">{t("design.linkRemove")}</span>
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

export function ElementToolbar({
  element,
  frame,
  frames,
  readOnly,
  anchor,
  viewport,
  onEditText,
  onLink,
  onAsk,
}: {
  element: SelectedElement;
  frame: DesignFrame;
  frames: DesignFrame[];
  readOnly: boolean;
  anchor: ScreenRect;
  viewport: CanvasSize;
  onEditText: () => void;
  onLink: (target: string | null) => void;
  onAsk?: () => void;
}) {
  const { t } = useI18n();
  const node = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState<CanvasSize>({ width: 420, height: 38 });
  useLayoutEffect(() => {
    const current = node.current;
    if (!current) return;
    const measure = () => {
      const width = current.offsetWidth;
      const height = current.offsetHeight;
      setSize((value) => (value.width === width && value.height === height ? value : { width, height }));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(current);
    return () => observer.disconnect();
  }, []);
  const kind = elementKind(element.tag);
  const text = element.label.trim();
  const place = elementToolbarPlace(anchor, viewport, size);
  return (
    <div
      ref={node}
      className="design-element-toolbar"
      role="toolbar"
      aria-label={t(elementKindLabel[kind])}
      style={place}
    >
      <span className="design-element-label">
        {t(elementKindLabel[kind])}
        {text ? ` · ${text.slice(0, 60)}` : ""}
      </span>
      <span className="design-tool-sep" />
      {element.text && !readOnly ? (
        <button className="design-element-tool" onClick={onEditText}>
          <CursorTextIcon size={14} />
          {t("design.editText")}
        </button>
      ) : null}
      {readOnly || frames.length < 2 ? null : (
        <LinkMenu frames={frames} current={frame} link={element.link} onLink={onLink} />
      )}
      {onAsk ? (
        <button className="design-element-tool ask" onClick={onAsk}>
          <SparkleIcon size={14} />
          {t("design.askElement")}
        </button>
      ) : null}
    </div>
  );
}

export function LayerList({
  frame,
  layers,
  selectedPath,
  onPick,
}: {
  frame: DesignFrame;
  layers: HtmlDeckFrameLayer[] | null;
  selectedPath: string | null;
  onPick: (path: string) => void;
}) {
  const { t } = useI18n();
  return (
    <section className="design-layers" aria-label={t("design.layers", { name: frame.name })}>
      <div className="design-panel-head">
        <span>{t("design.layers", { name: frame.name })}</span>
      </div>
      {layers && layers.length === 0 ? <p className="design-layers-empty">{t("design.layersEmpty")}</p> : null}
      <ul className="design-layer-list">
        {(layers ?? []).map((layer) => (
          <li key={layer.path}>
            <button
              className={`design-layer-row${layer.path === selectedPath ? " on" : ""}`}
              style={{ paddingLeft: layerPadding(layer) }}
              aria-current={layer.path === selectedPath ? "true" : undefined}
              onClick={() => onPick(layer.path)}
            >
              <ElementIcon kind={elementKind(layer.tag)} size={14} />
              <span className="design-layer-name">{layer.label}</span>
              {layer.link ? <LinkSimpleIcon size={12} className="accent" aria-label={t("design.linkTo")} /> : null}
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
