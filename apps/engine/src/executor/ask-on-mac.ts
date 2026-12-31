import type { ExecutorAnswer, ExecutorQuestion, ExecutorQuestionText, ExecutorStepText } from "@polen/shared";
import { resolveLocale, translate, translatePlural, type Locale, type MessageKey } from "@polen/shared/i18n";
import type { ExecutorPrompt } from "./mac-handlers.ts";

export type { ExecutorQuestionText };

export const shownCommandLimit = 1000;
const shownNameLimit = 200;
const shownTitleLimit = 300;

const questionKeys: Record<
  Exclude<ExecutorQuestion["kind"], "history" | "cowork" | "browser" | "user_browser">,
  { title: MessageKey; detail: MessageKey }
> = {
  command: { title: "executor.ask.commandTitle", detail: "executor.ask.commandDetail" },
  terminal: { title: "executor.ask.terminalTitle", detail: "executor.ask.terminalDetail" },
  remove: { title: "executor.ask.removeTitle", detail: "executor.ask.removeDetail" },
};

const approvalKeyPrefixes = ["code.browser.approval.", "code.userBrowser.approval."];

const blank = /[\s\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu;

export function shownText(text: string, limit: number): { text: string; cut: number } {
  const characters = [...text.replace(blank, " ").trim()];
  if (characters.length <= limit) return { text: characters.join(""), cut: 0 };
  return { text: `${characters.slice(0, limit).join("")}…`, cut: characters.length - limit };
}

function shownLines(text: string, limit: number): { text: string; cut: number } {
  const lines = text
    .split(/\r\n|[\n\r\u2028\u2029]/)
    .map((line) => shownText(line, limit).text)
    .filter((line) => line.length > 0);
  const characters = [...lines.join("\n")];
  if (characters.length <= limit) return { text: characters.join(""), cut: 0 };
  return { text: `${characters.slice(0, limit).join("")}…`, cut: characters.length - limit };
}

function withCut(locale: Locale, detail: string, cut: number): string {
  return cut > 0 ? `${detail}\n\n${translatePlural(locale, "executor.ask.cut", cut)}` : detail;
}

export function thisMacMenuLabel(preferred: readonly string[]): string {
  return translate(resolveLocale(preferred), "executor.window.thisMac");
}

const setupKey = "code.userBrowser.approval.setup";

function setupText(locale: Locale, rawReason: string): ExecutorQuestionText {
  const shown = shownText(rawReason, shownNameLimit).text;
  const reason = shown ? translate(locale, "code.userBrowser.setup.for", { reason: shown }) : null;
  const points = [
    translate(locale, "code.userBrowser.setup.tabs"),
    translate(locale, "code.userBrowser.setup.asks"),
    translate(locale, "code.userBrowser.setup.secrets"),
  ];
  return {
    title: translate(locale, "code.userBrowser.setup.title"),
    detail: [reason, ...points].filter((line): line is string => Boolean(line)).join("\n\n"),
    code: null,
    reason,
    points,
    allow: translate(locale, "code.userBrowser.setup.allow"),
    always: null,
    deny: translate(locale, "code.userBrowser.setup.notNow"),
  };
}

export function extensionStepText(preferred: readonly string[]): ExecutorStepText {
  const locale = resolveLocale(preferred);
  return {
    title: translate(locale, "code.userBrowser.step.title"),
    subtitle: translate(locale, "code.userBrowser.step.subtitle"),
    steps: [
      { text: translate(locale, "code.userBrowser.step.on"), state: "done" },
      { text: translate(locale, "code.userBrowser.step.add"), state: "now" },
      { text: translate(locale, "code.userBrowser.step.waiting"), state: "waiting" },
    ],
    reopen: translate(locale, "code.userBrowser.step.reopen"),
    cancel: translate(locale, "code.userBrowser.step.cancel"),
  };
}

export function executorQuestionText(question: ExecutorQuestion, preferred: readonly string[]): ExecutorQuestionText {
  const locale = resolveLocale(preferred);
  const allow = translate(locale, "executor.ask.allow");
  const deny = translate(locale, "executor.ask.deny");
  if (question.kind === "history") {
    return {
      title: translate(locale, "executor.ask.historyTitle"),
      detail: translatePlural(locale, "executor.ask.historyDetail", question.conversations),
      code: null,
      reason: null,
      points: [],
      allow: translate(locale, "executor.ask.historyAllow"),
      always: null,
      deny,
    };
  }
  if (question.kind === "cowork") {
    return {
      title: translate(locale, "executor.ask.coworkTitle"),
      detail: translatePlural(locale, "executor.ask.coworkDetail", question.sessions),
      code: null,
      reason: null,
      points: [],
      allow: translate(locale, "executor.ask.historyAllow"),
      always: null,
      deny,
    };
  }
  if (question.kind === "user_browser" && question.message?.key === setupKey) {
    return setupText(locale, question.detail);
  }
  if (question.kind === "browser" || question.kind === "user_browser") {
    const key = question.message?.key ?? "";
    const title =
      question.message && approvalKeyPrefixes.some((prefix) => key.startsWith(prefix))
        ? translate(locale, key as MessageKey, question.message.params)
        : question.title;
    const detail = shownLines(question.detail, shownCommandLimit);
    const intro = translate(
      locale,
      question.kind === "user_browser" ? "executor.ask.userBrowserDetail" : "executor.ask.browserDetail",
    );
    const always = question.kind === "user_browser" && question.always;
    return {
      title: shownText(title, shownTitleLimit).text,
      detail: withCut(locale, `${intro}\n\n${detail.text}`, detail.cut),
      code: detail.text || null,
      reason: null,
      points: [],
      allow: always ? translate(locale, "approval.allowOnce") : allow,
      always: always ? translate(locale, "approval.allowAlwaysSite") : null,
      deny: always ? translate(locale, "approval.deny") : deny,
    };
  }
  const command = shownText(question.command ?? "", shownCommandLimit);
  const folder = shownText(question.folder, shownNameLimit).text;
  const vars = { folder, command: command.text, path: command.text };
  const keys = questionKeys[question.kind];
  return {
    title: translate(locale, keys.title, vars),
    detail: withCut(locale, translate(locale, keys.detail, vars), command.cut),
    code: question.kind === "remove" ? null : command.text || null,
    reason: null,
    points: [],
    allow,
    always: null,
    deny,
  };
}

export const deliberateAnswerMs = 1000;

export async function deliberateAnswer(
  show: () => Promise<ExecutorAnswer>,
  options: { now?: () => number; minimumMs?: number; attempts?: number } = {},
): Promise<ExecutorAnswer> {
  const now = options.now ?? Date.now;
  const minimumMs = options.minimumMs ?? deliberateAnswerMs;
  const attempts = options.attempts ?? 3;
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    const opened = now();
    const answer = await show();
    if (answer === "deny") return "deny";
    if (now() - opened >= minimumMs) return answer;
  }
  return "deny";
}

export const deniedBackoffMs = 30_000;

export function withDeniedBackoff(
  prompt: ExecutorPrompt,
  options: { now?: () => number; backoffMs?: number } = {},
): ExecutorPrompt {
  const now = options.now ?? Date.now;
  const backoffMs = options.backoffMs ?? deniedBackoffMs;
  const denied = new Map<string, number>();
  return async (question, signal) => {
    const at = now();
    for (const [key, deniedAt] of denied) if (at - deniedAt >= backoffMs) denied.delete(key);
    const key = JSON.stringify(question);
    if (denied.has(key)) return "deny";
    const answer = await prompt(question, signal);
    if (answer === "deny" && !signal?.aborted) denied.set(key, now());
    return answer;
  };
}
