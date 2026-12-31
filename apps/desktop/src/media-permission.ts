import { resolveLocale, translate } from "@polen/shared/i18n";
import { originOf } from "./window-rules.ts";

export type MediaDecision = { action: "allow" } | { action: "deny" } | { action: "ask"; origin: string };

export function mediaDecision(input: {
  requestingUrl: string;
  mediaTypes: readonly string[];
  localOrigin: string;
  companyOrigin: string | null;
  allowedOrigins: ReadonlySet<string>;
}): MediaDecision {
  const requester = originOf(input.requestingUrl);
  const onlyAudio = input.mediaTypes.length > 0 && input.mediaTypes.every((type) => type === "audio");
  if (!requester || !onlyAudio) return { action: "deny" };
  if (requester === originOf(input.localOrigin)) return { action: "allow" };
  if (!input.companyOrigin || requester !== originOf(input.companyOrigin)) return { action: "deny" };
  if (input.allowedOrigins.has(requester)) return { action: "allow" };
  return { action: "ask", origin: requester };
}

export type MicrophoneQuestionText = { title: string; detail: string; allow: string; deny: string };

export function microphoneQuestionText(origin: string, preferred: readonly string[]): MicrophoneQuestionText {
  const locale = resolveLocale(preferred);
  const address = new URL(origin).host;
  return {
    title: translate(locale, "executor.window.microphoneTitle", { address }),
    detail: translate(locale, "executor.window.microphoneDetail"),
    allow: translate(locale, "executor.ask.allow"),
    deny: translate(locale, "executor.ask.deny"),
  };
}
