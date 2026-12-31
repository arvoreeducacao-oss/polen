import { useEffect, useRef } from "react";
import { useLocation } from "react-router";
import { agentVoicePath } from "@polen/shared";
import { useI18n } from "../../lib/i18n.tsx";
import { showToast } from "../toast.tsx";
import { feel } from "../touch.ts";
import { forgetCall, shownIn, type CallNow } from "./agent-call.ts";
import { FloatingCallStrip } from "./call-strip.tsx";
import { useCallNow, useOpenCall } from "./use-call.ts";

type Felt = { talking: string | null; card: string | null; problem: boolean };

export function feltIn(now: CallNow): Felt {
  if (now.kind === "over") return { talking: null, card: null, problem: now.problem !== null };
  if (now.kind !== "live" || now.view.startedAt === undefined) return { talking: null, card: null, problem: false };
  return { talking: now.view.id, card: shownIn(now.view).cards.at(-1)?.id ?? null, problem: false };
}

function useCallTouch(now: CallNow): void {
  const last = useRef<Felt | null>(null);
  useEffect(() => {
    const before = last.current;
    const felt = feltIn(now);
    last.current = felt;
    if (!before) return;
    if (felt.problem && !before.problem) feel("wrong");
    else if (felt.talking && felt.talking !== before.talking) feel("done");
    else if (felt.card && felt.card !== before.card) feel("pick");
  }, [now]);
}

export function CallHost() {
  const { t } = useI18n();
  const now = useCallNow();
  const { pathname } = useLocation();
  const open = useOpenCall();
  const away = pathname !== agentVoicePath;
  useCallTouch(now);
  useEffect(() => {
    if (!away || now.kind !== "over") return;
    forgetCall();
    if (now.problem)
      showToast({
        text: t(now.problem === "dropped" ? "phoneScreens.call.dropped" : "phoneScreens.call.failed"),
        action: { label: t("phoneScreens.call.again"), run: open },
      });
  }, [away, now, open, t]);
  return <FloatingCallStrip />;
}
