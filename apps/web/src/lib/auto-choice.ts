import {
  autoKindKey,
  autoRuleKey,
  autoSkipKey,
  autoSourceKey,
  type AutoDecision,
  type KindReason,
} from "@polen/shared";
import type { MessageKey } from "@polen/shared/i18n";

type Translate = (key: MessageKey, vars?: Record<string, string | number>) => string;

export type AutoExplanation = {
  line: string;
  kind: string;
  title: string;
  reason: string;
  source: string;
  skipped: string | null;
};

function reasonText(reason: KindReason, t: Translate): string {
  switch (reason.by) {
    case "rule":
      return t(autoRuleKey(reason.rule));
    case "model":
      return reason.text;
  }
}

export function explainAuto(decision: AutoDecision, model: string, t: Translate): AutoExplanation {
  const kind = t(autoKindKey(decision.kind));
  const first = decision.skipped[0];
  return {
    line: t("auto.line", { model }),
    kind,
    title: t("auto.why", { model }),
    reason: reasonText(decision.reason, t),
    source: t(autoSourceKey(decision.source, decision.tier), { model, kind, setting: t("usage.jobsTitle") }),
    skipped: first ? t(autoSkipKey(first.reason), { model: first.label }) : null,
  };
}
