import { XIcon } from "@phosphor-icons/react";
import { LightbulbIcon } from "./icons.tsx";
import { useState, type ReactNode } from "react";
import { Link } from "react-router";
import type { MessageHint, TurnHintCode } from "@polen/shared";
import { useI18n } from "../lib/i18n.tsx";
import { Collapse } from "./motion.tsx";
import "./turn-hints.css";

export type TurnHintActions = {
  onDismissHint?: (code: TurnHintCode) => void;
  onAsk?: (text: string) => void;
};

type Translate = ReturnType<typeof useI18n>["t"];

function linkTo(to: string, label: string): ReactNode {
  return (
    <Link className="btn g sm" to={to}>
      {label}
    </Link>
  );
}

function hintContent(
  hint: MessageHint,
  t: Translate,
  onAsk: ((text: string) => void) | undefined,
): { text: string; action: ReactNode } {
  switch (hint.code) {
    case "use_connector":
      return {
        text: t("turnHints.useConnector", { connector: hint.connector, site: hint.site, uses: hint.uses }),
        action: null,
      };
    case "approval_wait":
      return {
        text: t("turnHints.approvalWait", { minutes: hint.minutes }),
        action: linkTo("/settings/devices", t("turnHints.approvalWait.action")),
      };
    case "tool_failing": {
      const text = t(`turnHints.toolFailing.${hint.fix}`, { tool: hint.tool, failures: hint.failures });
      if (hint.fix === "connector") {
        return {
          text,
          action: linkTo("/settings/connectors", t("chat.openSettings", { page: t("settings.connectors") })),
        };
      }
      if (hint.fix === "other" || !onAsk) return { text, action: null };
      const question = t(`turnHints.ask.${hint.fix}`);
      return {
        text,
        action: (
          <button type="button" className="btn g sm" onClick={() => onAsk(question)}>
            {t("turnHints.ask")}
          </button>
        ),
      };
    }
  }
}

function HintContent({ hint, onAsk }: { hint: MessageHint; onAsk: ((text: string) => void) | undefined }) {
  const { t } = useI18n();
  const { text, action } = hintContent(hint, t, onAsk);
  return (
    <div className="turn-hint-body">
      <p className="turn-hint-text">{text}</p>
      {action}
    </div>
  );
}

export function TurnHints({ hints, onDismissHint, onAsk }: { hints: readonly MessageHint[] } & TurnHintActions) {
  const { t } = useI18n();
  const [dismissed, setDismissed] = useState<ReadonlySet<TurnHintCode>>(() => new Set());
  if (!hints.some((hint) => !hint.dismissed)) return null;
  return (
    <div className="turn-hints" role="group" aria-label={t("turnHints.label")}>
      {hints.map((hint) => {
        const open = !hint.dismissed && !dismissed.has(hint.code);
        return (
          <Collapse key={hint.code} open={open}>
            <div className="turn-hint" data-code={hint.code}>
              <LightbulbIcon className="turn-hint-icon" size={16} aria-hidden="true" />
              <HintContent hint={hint} onAsk={onAsk} />
              {onDismissHint ? (
                <button
                  type="button"
                  className="ib turn-hint-dismiss"
                  aria-label={t("turnHints.dismiss")}
                  title={t("turnHints.dismiss")}
                  onClick={() => {
                    setDismissed((current) => new Set(current).add(hint.code));
                    onDismissHint(hint.code);
                  }}
                >
                  <XIcon size={14} />
                </button>
              ) : null}
            </div>
          </Collapse>
        );
      })}
    </div>
  );
}
