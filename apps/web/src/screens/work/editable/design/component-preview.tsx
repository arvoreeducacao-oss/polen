import type { DesignFrame, HtmlDeckFrameEvent } from "@polen/shared";
import { CubeIcon, XIcon } from "@phosphor-icons/react";
import { AppsIcon } from "../../../../components/icons.tsx";
import { useEffect, useMemo, useRef, useState } from "react";
import { useI18n } from "../../../../lib/i18n.tsx";
import { DeckFrame, useDeckAssets, type DeckFrameHandle, type DeckFrameView } from "../../../deck/deck-frame.tsx";
import {
  componentPreviewFrame,
  componentPreviewPath,
  designTokens,
  fittedPreview,
  type PreviewFit,
  type ComponentRow,
} from "./component-panel.ts";
import { frameDeck } from "./frames.ts";
import { inspectFacts } from "./inspect.ts";
import { InspectFactsView } from "./inspect-panel.tsx";

const previewView: DeckFrameView = {
  index: 0,
  step: 0,
  play: false,
  mode: "slide",
  editable: true,
  badges: false,
  transition: null,
  layers: true,
};
const stageWidth = 240;
const maxMeasureRetries = 20;
const measureRetryDelay = 150;

type Measured = Extract<HtmlDeckFrameEvent, { type: "polen:deck:select" }>;

function isColor(value: string): boolean {
  return typeof CSS !== "undefined" && CSS.supports("color", value);
}

export function ComponentsTab({
  rows,
  css,
  openId,
  onOpen,
}: {
  rows: readonly ComponentRow[];
  css: string;
  openId: string | null;
  onOpen: (id: string) => void;
}) {
  const { t, plural } = useI18n();
  const tokens = useMemo(() => designTokens(css), [css]);
  return (
    <>
      <div className="design-panel-head">
        <span>{t("design.components.inDesign")}</span>
        <span className="design-panel-count">{rows.length}</span>
      </div>
      {rows.length === 0 ? <p className="design-layers-empty">{t("design.components.empty")}</p> : null}
      <ul className="design-frame-list">
        {rows.map((row) => (
          <li key={row.component.id}>
            <button
              type="button"
              className={`design-frame-row design-component-row${row.component.id === openId ? " on" : ""}`}
              aria-current={row.component.id === openId ? "true" : undefined}
              onClick={() => onOpen(row.component.id)}
            >
              <CubeIcon size={15} aria-hidden="true" />
              <span className="design-frame-row-name">{row.component.name}</span>
              <span className="design-component-usage">{plural("design.components.frames", row.frames.length)}</span>
            </button>
          </li>
        ))}
      </ul>
      <div className="design-panel-head design-tokens-head">
        <span>{t("design.components.tokens")}</span>
        <span className="design-panel-count">{tokens.length}</span>
      </div>
      {tokens.length === 0 ? <p className="design-layers-empty">{t("design.components.tokensEmpty")}</p> : null}
      <ul className="design-token-list">
        {tokens.map((token) => (
          <li key={token.name} title={token.value}>
            <span className="design-inspect-token">
              {isColor(token.value) ? (
                <span className="design-inspect-swatch" style={{ background: token.value }} aria-hidden="true" />
              ) : null}
              {token.name}
            </span>
            {isColor(token.value) ? null : <span className="design-token-value">{token.value}</span>}
          </li>
        ))}
      </ul>
    </>
  );
}

export function ComponentPreview({
  row,
  frames,
  css,
  onClose,
}: {
  row: ComponentRow;
  frames: readonly DesignFrame[];
  css: string;
  onClose: () => void;
}) {
  const { t, plural } = useI18n();
  const handle = useRef<DeckFrameHandle | null>(null);
  const [measured, setMeasured] = useState<Measured | null>(null);
  const [fit, setFit] = useState<PreviewFit | undefined>(undefined);
  const { component } = row;
  const frame = useMemo(
    () => componentPreviewFrame(component, frames, row.frames, fit),
    [component, frames, row.frames, fit],
  );
  const html = frame.html;
  const deck = useMemo(() => frameDeck(css, { html }), [css, html]);
  const assets = useDeckAssets(deck);
  const size = useMemo(() => ({ width: frame.width, height: frame.height }), [frame.width, frame.height]);
  useEffect(() => {
    setMeasured(null);
    setFit(undefined);
  }, [component.id, component.html]);
  const retries = useRef(0);
  const retry = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(retry.current), []);
  const onEvent = (event: HtmlDeckFrameEvent) => {
    if (event.type === "polen:deck:layers") {
      retries.current = 0;
      handle.current?.pick(componentPreviewPath);
      return;
    }
    if (event.type === "polen:deck:select" && event.path === componentPreviewPath) {
      handle.current?.clear();
      if (event.rect.w === 0 || event.rect.h === 0) {
        if (retries.current < maxMeasureRetries) {
          retries.current += 1;
          window.clearTimeout(retry.current);
          retry.current = window.setTimeout(() => handle.current?.pick(componentPreviewPath), measureRetryDelay);
        }
        return;
      }
      setMeasured(event);
      const next = fittedPreview(event.rect);
      if (next.width !== fit?.width || next.height !== fit?.height) setFit(next);
    }
  };
  const facts = measured?.inspect ? inspectFacts(measured, frame, measured.inspect) : null;
  const scale = stageWidth / frame.width;
  const count = row.frames.length;
  return (
    <aside className="design-inspect" aria-label={component.name}>
      <div className="design-inspect-tabs design-component-head">
        <CubeIcon size={15} className="design-component-icon" aria-hidden="true" />
        <b>{component.name}</b>
        <span className="sp" />
        <button type="button" className="ib" aria-label={t("design.components.close")} onClick={onClose}>
          <XIcon size={15} />
        </button>
      </div>
      <div className="design-component-stage">
        <div className="design-component-frame" style={{ width: stageWidth, height: Math.round(frame.height * scale) }}>
          <div
            className="design-component-scaled"
            style={{ width: frame.width, height: frame.height, transform: `scale(${scale})` }}
          >
            <DeckFrame
              deck={deck}
              view={previewView}
              assets={assets}
              title={component.name}
              size={size}
              className="design-frame-view"
              onEvent={onEvent}
              handle={handle}
            />
          </div>
          <div className="design-frame-shield" aria-hidden="true" />
        </div>
      </div>
      <p className="design-component-where">
        <AppsIcon size={15} aria-hidden="true" />
        <span>{count === 0 ? t("design.components.unused") : plural("design.components.highlighted", count)}</span>
      </p>
      <div className="design-inspect-body">{facts ? <InspectFactsView facts={facts} full={false} /> : null}</div>
    </aside>
  );
}
