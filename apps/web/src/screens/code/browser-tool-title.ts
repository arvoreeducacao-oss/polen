import { bridgeToolName, type BrowserAction, browserToolName, type ToolPart } from "@polen/shared";
import type { MessageKey } from "@polen/shared/i18n";

type Translate = (key: MessageKey, vars?: Record<string, string | number>) => string;

const verbs: Record<BrowserAction, MessageKey> = {
  open: "code.browser.step.open",
  read: "code.browser.step.read",
  click: "code.browser.step.click",
  type: "code.browser.step.type",
  select: "code.browser.step.select",
  press: "code.browser.step.press",
  back: "code.browser.step.back",
};

function shortUrl(text: string): string {
  try {
    const url = new URL(text);
    return `${url.host}${url.pathname === "/" ? "" : url.pathname}`;
  } catch {
    return text;
  }
}

export function isBrowserTool(part: ToolPart): boolean {
  return bridgeToolName(part.name) === browserToolName;
}

export function browserToolTitle(part: ToolPart, t: Translate): { verb: string; detail: string } | null {
  if (!isBrowserTool(part)) return null;
  const input = (part.input ?? {}) as Record<string, unknown>;
  const action = typeof input.action === "string" && input.action in verbs ? (input.action as BrowserAction) : null;
  if (!action) return { verb: t("code.browser.step.read"), detail: "" };
  const text = (name: string) => (typeof input[name] === "string" ? (input[name] as string) : "");
  const detail =
    action === "open"
      ? shortUrl(text("url"))
      : action === "press"
        ? text("key")
        : action === "select" && Array.isArray(input.options)
          ? input.options.filter((option) => typeof option === "string").join(", ") || text("label")
          : text("label");
  return { verb: t(verbs[action]), detail };
}
