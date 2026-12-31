import type { ToolPart } from "./chat.ts";
import type { MessageKey } from "./i18n/en.ts";
import { bridgeToolName } from "./bridge-tools.ts";

export type ServiceAction = "read" | "search" | "create" | "send" | "update" | "delete" | "use";
type Moment = "live" | "done" | "failed";
type Translate = (key: MessageKey, vars?: Record<string, string | number>) => string;
type StepPart = Pick<ToolPart, "name" | "label" | "input" | "output" | "status">;

const actionWords: Record<Exclude<ServiceAction, "use">, string[]> = {
  search: ["search", "find", "list", "query", "lookup", "browse"],
  read: ["read", "get", "fetch", "view", "retrieve", "download", "describe"],
  send: ["send", "post", "reply", "forward", "publish"],
  create: ["create", "insert", "draft"],
  update: ["update", "edit", "modify", "patch", "rename", "append", "move", "archive"],
  delete: ["delete", "trash"],
};

const things: Record<string, string> = {
  thread: "thread",
  conversation: "thread",
  message: "message",
  email: "message",
  mail: "message",
  draft: "draft",
  event: "event",
  calendar: "calendar",
  file: "file",
  attachment: "file",
  document: "document",
  doc: "document",
  page: "page",
  spreadsheet: "spreadsheet",
  sheet: "spreadsheet",
  channel: "channel",
  contact: "contact",
  task: "task",
  issue: "task",
  ticket: "task",
  comment: "comment",
};

const fillers = new Set(["a", "an", "the", "all", "my", "new", "in", "to", "by"]);

function wordsOf(tool: string): string[] {
  return tool
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

function splitName(name: string): { prefix: string; tool: string } | null {
  const plain = bridgeToolName(name).replace(/^mcp__/, "");
  const at = plain.indexOf("__");
  return at > 0 ? { prefix: plain.slice(0, at), tool: plain.slice(at + 2) } : null;
}

function actionOf(words: string[]): { action: ServiceAction; at: number } {
  for (const [at, word] of words.entries())
    for (const action of Object.keys(actionWords) as Exclude<ServiceAction, "use">[])
      if (actionWords[action].includes(word)) return { action, at };
  return { action: "use", at: -1 };
}

function thingKey(words: string[], action: ServiceAction, at: number): string | null {
  if (action === "use") return null;
  if (words[at] === "draft") return "draft";
  const word = words.slice(at + 1).find((item) => !fillers.has(item));
  if (!word) return null;
  if (things[word]) return things[word];
  const single = things[word.replace(/s$/, "")];
  return single ? `${single}s` : null;
}

function fields(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

function nameIn(address: unknown): string | null {
  if (typeof address !== "string") return null;
  const name = address
    .replace(/<[^>]*>/, "")
    .replace(/"/g, "")
    .trim();
  return (name || address.replace(/[<>]/g, "").trim()).slice(0, 120) || null;
}

function personInOutput(output: string | null): string | null {
  if (!output) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(output);
  } catch {
    return null;
  }
  const root = fields(parsed);
  const list = Array.isArray(root.messages) ? root.messages : fields(root.thread).messages;
  const messages = (Array.isArray(list) ? list : []).map(fields).filter((message) => Array.isArray(message.labelIds));
  const sent = (message: Record<string, unknown>) => (message.labelIds as unknown[]).includes("SENT");
  const received = messages.findLast((message) => !sent(message) && typeof message.sender === "string");
  if (received) return nameIn(received.sender);
  const recipients = messages.findLast(sent)?.toRecipients;
  return Array.isArray(recipients) ? nameIn(recipients[0]) : null;
}

function plainQuery(input: Record<string, unknown>): string | null {
  const query = typeof input.query === "string" ? input.query.trim() : "";
  return query && query.length <= 80 && !/[\w]:|[={}<>|]/.test(query) ? query : null;
}

function momentOf(status: ToolPart["status"]): Moment {
  return status === "running" ? "live" : status === "done" ? "done" : "failed";
}

export function serviceStep(
  part: StepPart,
  t: Translate,
  personOf: (id: string) => string | null = () => null,
): { verb: string; detail: string } | null {
  const name = splitName(part.name);
  if (!name) return null;
  const cut = part.label?.indexOf(" · ") ?? -1;
  const app =
    part.label && cut > 0
      ? part.label.slice(0, cut)
      : name.prefix.replace(/(^|_)([a-z])/g, (_match, gap: string, letter: string) => {
          return `${gap ? " " : ""}${letter.toUpperCase()}`;
        });
  const words = wordsOf(name.tool);
  const { action, at } = actionOf(words);
  const thing = thingKey(words, action, at);
  const moment = momentOf(part.status);
  const input = fields(part.input);
  const where = t("step.in", { app });
  const verb = (what: string) => t(`step.${action}.${moment}` as MessageKey, { what }).trim();
  const title = part.label && cut > 0 ? part.label.slice(cut + 3).trim() : "";
  if (!thing && title && wordsOf(title).join(" ") !== words.join(" ")) return null;
  if (action === "use") return { verb: verb(app), detail: "" };
  if (!thing) return { verb: verb(where), detail: action === "search" ? quoted(input, t) : "" };
  const talk = thing === "thread" && (action === "read" || action === "send");
  const person = talk
    ? (Object.values(input)
        .map((value) => (typeof value === "string" ? personOf(value) : null))
        .find(Boolean) ?? personInOutput(part.output))
    : null;
  const detail = person ? t("step.with", { name: person }) : action === "search" ? quoted(input, t) : "";
  return { verb: verb(t(`step.thing.${thing}` as MessageKey)), detail: detail || where };
}

function quoted(input: Record<string, unknown>, t: Translate): string {
  const query = plainQuery(input);
  return query ? t("step.for", { query }) : "";
}

export function serviceStepText(...args: Parameters<typeof serviceStep>): string | null {
  const step = serviceStep(...args);
  return step ? [step.verb, step.detail].filter(Boolean).join(" ") : null;
}
