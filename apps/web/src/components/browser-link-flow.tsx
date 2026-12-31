import { useCallback, useEffect, useRef, useState } from "react";
import { userBrowserExtensionUrl, type ExecutorStepState } from "@polen/shared";
import type { MessageKey } from "@polen/shared/i18n";
import { browserFamily, linkThisBrowser, systemName, type LinkOutcome, type LinkPhase } from "../lib/browser-link.ts";
import { useI18n } from "../lib/i18n.tsx";
import { StepIcon } from "../screens/this-mac/question-layer.tsx";

export type LinkFlowState = { phase: LinkPhase | "idle"; failure: Exclude<LinkOutcome, "linked" | "cancelled"> | null };

export function openExtensionStore(): void {
  globalThis.open?.(userBrowserExtensionUrl, "_blank", "noopener");
}

export function useBrowserLinkFlow(onLinked: () => void) {
  const { t } = useI18n();
  const [state, setState] = useState<LinkFlowState>({ phase: "idle", failure: null });
  const running = useRef<AbortController | null>(null);
  const linked = useRef(onLinked);
  linked.current = onLinked;

  useEffect(() => () => running.current?.abort(), []);

  const start = useCallback(() => {
    running.current?.abort();
    const controller = new AbortController();
    running.current = controller;
    setState({ phase: "idle", failure: null });
    void linkThisBrowser({
      name: (browser) => {
        const system = systemName();
        const family = browserFamily(browser);
        return system ? t("code.userBrowser.link.name", { browser: family, system }) : family;
      },
      onPhase: (phase) => {
        if (!controller.signal.aborted) setState({ phase, failure: null });
      },
      openStore: openExtensionStore,
      signal: controller.signal,
    }).then((outcome) => {
      if (controller.signal.aborted || outcome === "cancelled") return;
      running.current = null;
      if (outcome === "linked") {
        setState({ phase: "idle", failure: null });
        linked.current();
        return;
      }
      setState({ phase: "idle", failure: outcome });
    });
  }, [t]);

  const cancel = useCallback(() => {
    running.current?.abort();
    running.current = null;
    setState({ phase: "idle", failure: null });
  }, []);

  return { state, start, cancel };
}

export const linkFailureText: Record<NonNullable<LinkFlowState["failure"]>, MessageKey> = {
  declined: "code.userBrowser.link.declined",
  full: "code.userBrowser.link.full",
  failed: "code.userBrowser.link.failed",
};

export function LinkSteps({ phase }: { phase: LinkPhase }) {
  const { t } = useI18n();
  const steps: { key: string; text: string; state: ExecutorStepState }[] =
    phase === "missing"
      ? [
          { key: "add", text: t("code.userBrowser.link.step.add"), state: "now" },
          { key: "confirm", text: t("code.userBrowser.link.step.confirmNext"), state: "waiting" },
          { key: "connect", text: t("code.userBrowser.link.step.connect"), state: "waiting" },
        ]
      : [
          { key: "found", text: t("code.userBrowser.link.step.found"), state: "done" },
          {
            key: "confirm",
            text: t("code.userBrowser.link.step.confirm"),
            state: phase === "confirm" ? "now" : "done",
          },
          { key: "connect", text: t("code.userBrowser.step.waiting"), state: "waiting" },
        ];
  return (
    <ol className="question-layer-steps" data-el="link-steps">
      {steps.map((step) => (
        <li key={step.key} className={`question-layer-step question-layer-step-${step.state}`}>
          <span className="question-layer-step-icon" aria-hidden="true">
            <StepIcon state={step.state} />
          </span>
          <span>{step.text}</span>
        </li>
      ))}
    </ol>
  );
}
