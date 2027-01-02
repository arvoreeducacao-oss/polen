import type { DesignComponent, DesignFrame, HtmlDeckFrameLayer } from "@polen/shared";
import { CaretRightIcon, CheckIcon, XIcon } from "@phosphor-icons/react";
import { CopyIcon, CubeIcon } from "../../../../components/icons.tsx";
import { useState } from "react";
import { useI18n } from "../../../../lib/i18n.tsx";
import { useCopy } from "../../shared/hooks.ts";
import { cssText, inspectFacts, selectionTrail, type InspectFacts } from "./inspect.ts";
import type { SelectedElement } from "./selection.ts";

type InspectTab = "inspect" | "code";

function CopyButton({ text }: { text: string }) {
  const { t } = useI18n();
  const { copied, copy } = useCopy();
  return (
    <button type="button" className="btn sm design-inspect-copy" onClick={() => copy(text)}>
      {copied ? <CheckIcon size={13} /> : <CopyIcon size={13} />}
      {copied ? t("common.copied") : t("common.copy")}
    </button>
  );
}

export function InspectFactsView({ facts, full = true }: { facts: InspectFacts; full?: boolean }) {
  const { t } = useI18n();
  return (
    <>
      <section className="design-inspect-group">
        <h4>{t("design.inspect.measures")}</h4>
        <dl className="design-inspect-facts">
          <dt>{t("design.inspect.size")}</dt>
          <dd>{facts.size}</dd>
          <dt>{t("design.inspect.padding")}</dt>
          <dd>{facts.padding}</dd>
          <dt>{t("design.inspect.radius")}</dt>
          <dd>{facts.radius}</dd>
          <dt>{t("design.inspect.border")}</dt>
          <dd>{facts.border ?? t("design.inspect.none")}</dd>
          {full ? (
            <>
              <dt>{t("design.inspect.toTop")}</dt>
              <dd>{facts.toTop}</dd>
              <dt>{t("design.inspect.toEdge")}</dt>
              <dd>{facts.toEdge}</dd>
            </>
          ) : null}
        </dl>
      </section>
      {facts.font ? (
        <section className="design-inspect-group">
          <h4>{t("design.inspect.text")}</h4>
          <dl className="design-inspect-facts">
            <dt>{t("design.inspect.font")}</dt>
            <dd>{facts.font}</dd>
            <dt>{t("design.inspect.textSize")}</dt>
            <dd>{facts.textSize}</dd>
          </dl>
        </section>
      ) : null}
      {facts.tokens.length > 0 ? (
        <section className="design-inspect-group">
          <h4>{t("design.inspect.tokens")}</h4>
          <ul className="design-inspect-tokens">
            {facts.tokens.map((token) => (
              <li key={`${token.role}:${token.name}`}>
                <span className="design-inspect-token">
                  <span className="design-inspect-swatch" style={{ background: token.color }} aria-hidden="true" />
                  {token.name}
                </span>
                {t(`design.inspect.role.${token.role}`)}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {full && facts.css.length > 0 ? (
        <section className="design-inspect-group">
          <h4>
            {t("design.inspect.css")}
            <CopyButton text={cssText(facts.css)} />
          </h4>
          <pre className="design-inspect-code">{cssText(facts.css)}</pre>
        </section>
      ) : null}
    </>
  );
}

function CopyNote({
  component,
  slot,
  onOpen,
}: {
  component: DesignComponent;
  slot: string | null;
  onOpen: () => void;
}) {
  const { t } = useI18n();
  return (
    <section className="design-copy-note">
      <p className="design-copy-note-head">
        <CubeIcon size={15} aria-hidden="true" />
        <span>{t("design.inspect.copyOf", { name: component.name })}</span>
      </p>
      <p>{slot ? t("design.inspect.copySlot") : t("design.inspect.copyFixed")}</p>
      <button type="button" className="design-copy-note-open" onClick={onOpen}>
        {t("design.inspect.openComponent")}
      </button>
    </section>
  );
}

export function InspectPanel({
  frame,
  element,
  layers,
  components,
  onPick,
  onOpenComponent,
  onClose,
}: {
  frame: DesignFrame;
  element: SelectedElement;
  layers: readonly HtmlDeckFrameLayer[] | null;
  components: readonly DesignComponent[];
  onPick: (path: string) => void;
  onOpenComponent: (id: string) => void;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const [tab, setTab] = useState<InspectTab>("inspect");
  const trail = selectionTrail(element.path, element.label.trim().slice(0, 60) || element.tag, layers ?? []);
  const inspect = element.inspect;
  const facts = inspect ? inspectFacts(element, frame, inspect) : null;
  const copy = element.copy;
  const copied = copy ? components.find((component) => component.id === copy.component) : undefined;
  return (
    <aside className="design-inspect" aria-label={t("design.inspect.title")}>
      <div className="design-inspect-tabs" role="tablist">
        {(["inspect", "code"] as const).map((value) => (
          <button
            key={value}
            type="button"
            role="tab"
            aria-selected={tab === value}
            className={`design-inspect-tab${tab === value ? " on" : ""}`}
            onClick={() => setTab(value)}
          >
            {t(value === "inspect" ? "design.inspect.title" : "design.inspect.code")}
          </button>
        ))}
        <span className="sp" />
        <button type="button" className="ib" aria-label={t("design.inspect.close")} onClick={onClose}>
          <XIcon size={15} />
        </button>
      </div>
      <div className="design-inspect-body">
        <nav className="design-inspect-trail" aria-label={t("design.inspect.trail")}>
          <span>{frame.name}</span>
          {trail.map((step, index) => (
            <span key={step.path} className="design-inspect-step">
              <CaretRightIcon size={10} aria-hidden="true" />
              {index === trail.length - 1 ? (
                <b aria-current="true">{step.label}</b>
              ) : (
                <button type="button" onClick={() => onPick(step.path)}>
                  {step.label}
                </button>
              )}
            </span>
          ))}
        </nav>
        {copy && copied ? (
          <CopyNote component={copied} slot={copy.slot} onOpen={() => onOpenComponent(copied.id)} />
        ) : null}
        {tab === "inspect" ? (
          facts ? (
            <InspectFactsView facts={facts} />
          ) : (
            <p className="design-inspect-empty">{t("design.inspect.unavailable")}</p>
          )
        ) : inspect ? (
          <section className="design-inspect-group">
            <h4>
              {t("design.inspect.html")}
              <CopyButton text={inspect.html} />
            </h4>
            <pre className="design-inspect-code">{inspect.html}</pre>
          </section>
        ) : (
          <p className="design-inspect-empty">{t("design.inspect.unavailable")}</p>
        )}
      </div>
    </aside>
  );
}
