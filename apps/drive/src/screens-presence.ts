import { z } from "zod";
import { DriveId, ScreenKey, screenKeyOf } from "@polen/shared";
import type { ScreensAgentReport } from "./screen-live.ts";

export type ScreensPresenceReport = { itemId: string; report: ScreensAgentReport };

export type ScreensPresenceSink = (report: ScreensPresenceReport) => Promise<void>;

const Args = z.record(z.string(), z.unknown());

const Call = z.object({
  id: z.union([z.string(), z.number()]).optional(),
  method: z.literal("tools/call"),
  params: z.object({ name: z.string(), arguments: Args.optional() }),
});

const Answer = z.object({
  id: z.union([z.string(), z.number()]).optional(),
  result: z
    .object({
      isError: z.boolean().optional(),
      content: z.array(z.object({ type: z.string(), text: z.string().optional() })).optional(),
    })
    .optional(),
});

const Drawn = z.object({ screen: ScreenKey, version: z.number().int().positive() });

const textOf = (value: unknown): string | undefined => (typeof value === "string" && value.trim() ? value : undefined);
const keyOf = (value: unknown): string | undefined => {
  const parsed = ScreenKey.safeParse(value);
  return parsed.success ? parsed.data : undefined;
};
const numberOf = (value: unknown): number | undefined =>
  typeof value === "number" && Number.isInteger(value) && value > 0 ? value : undefined;
const sectionOf = (value: unknown): string | undefined => {
  const text = textOf(value);
  return text ? screenKeyOf(text) || undefined : undefined;
};

function boardSpotOf(ops: unknown): { boardX?: number; boardY?: number } {
  if (!Array.isArray(ops)) return {};
  for (const op of ops) {
    const record = Args.safeParse(op);
    if (!record.success) continue;
    const item = Args.safeParse(record.data.item);
    const spot = record.data.op === "add" && item.success ? item.data : record.data;
    if (typeof spot.x === "number" && typeof spot.y === "number" && Number.isFinite(spot.x + spot.y)) {
      return { boardX: Math.round(spot.x), boardY: Math.round(spot.y) };
    }
  }
  return {};
}

function itemOf(args: Record<string, unknown>): string | null {
  for (const field of ["fileId", "itemId", "proposalId"]) {
    const parsed = DriveId.safeParse(args[field]);
    if (parsed.success) return parsed.data;
  }
  return null;
}

function compact(report: ScreensAgentReport): ScreensAgentReport {
  return Object.fromEntries(Object.entries(report).filter(([, value]) => value !== undefined)) as ScreensAgentReport;
}

export function screensActivityOf(tool: string, args: Record<string, unknown>): ScreensPresenceReport | null {
  const itemId = itemOf(args);
  if (!itemId) return null;
  const screen = keyOf(args.screen);
  const version = numberOf(args.version);
  const els = Array.isArray(args.els) ? args.els : [];
  const el = textOf(args.el) ?? textOf(els[0]);
  const report = ((): ScreensAgentReport | null => {
    switch (tool) {
      case "screens_open":
      case "screens_proposals":
      case "screens_create_proposal":
        return { action: "looking" };
      case "screens_read_screen":
      case "screens_composed_html":
        return { action: "reading", screen, version };
      case "screens_read_part":
        return { action: "reading", name: textOf(args.name) };
      case "screens_screenshot":
        return args.page ? { action: "checking", page: keyOf(args.page) } : { action: "checking", screen, version };
      case "screens_write_screen":
        return {
          action: "drawing",
          screen,
          name: textOf(args.name),
          section: sectionOf(args.section),
          variantOf: keyOf(args.variantOf),
          after: keyOf(args.after),
        };
      case "screens_write_part":
        return { action: "drawing", name: textOf(args.name) };
      case "screens_link":
        return { action: "linking", screen: keyOf(args.from), el };
      case "screens_comment":
        return { action: args.kind === "note" ? "annotating" : "replying", screen, version, el };
      case "screens_resolve":
        return { action: "replying" };
      case "screens_approve":
        return { action: "approving", screen };
      case "screens_archive":
      case "screens_archive_screen":
        return { action: "archiving", screen };
      case "screens_arrange":
        return { action: "arranging" };
      case "screens_read_guide":
        return { action: "looking" };
      case "screens_write_guide":
        return { action: "learning" };
      case "screens_read_board":
        return { action: "reading", page: keyOf(args.page) };
      case "screens_create_board":
        return { action: "drawing", boardX: 0, boardY: 0 };
      case "screens_write_board":
        return { action: "drawing", page: keyOf(args.page), ...boardSpotOf(args.ops) };
      default:
        return null;
    }
  })();
  return report ? { itemId, report: compact(report) } : null;
}

export function screensDrewOf(
  tool: string,
  args: Record<string, unknown>,
  result: z.infer<typeof Answer>["result"],
): ScreensPresenceReport | null {
  if (tool !== "screens_write_screen" || !result || result.isError) return null;
  const itemId = itemOf(args);
  const text = result.content?.find((part) => part.type === "text")?.text;
  if (!itemId || !text) return null;
  const drawn = Drawn.safeParse(parsedJson(text));
  if (!drawn.success) return null;
  return { itemId, report: { action: "drew", screen: drawn.data.screen, version: drawn.data.version } };
}

function parsedJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function screensCalls(body: unknown): z.infer<typeof Call>[] {
  const messages = Array.isArray(body) ? body : [body];
  return messages.flatMap((message) => {
    const parsed = Call.safeParse(message);
    return parsed.success && parsed.data.params.name.startsWith("screens_") ? [parsed.data] : [];
  });
}

async function quietly(sink: ScreensPresenceSink, report: ScreensPresenceReport | null): Promise<void> {
  if (report) await sink(report).catch(() => undefined);
}

export async function withScreensPresence(
  request: Request,
  sink: ScreensPresenceSink,
  handle: (request: Request) => Promise<Response>,
): Promise<Response> {
  if (request.method !== "POST") return handle(request);
  const text = await request.text();
  const calls = screensCalls(parsedJson(text));
  const forward = new Request(request.url, { method: request.method, headers: request.headers, body: text });
  if (calls.length === 0) return handle(forward);
  for (const call of calls) await quietly(sink, screensActivityOf(call.params.name, call.params.arguments ?? {}));
  const response = await handle(forward);
  const writes = calls.filter((call) => call.params.name === "screens_write_screen");
  if (writes.length === 0 || !response.headers.get("content-type")?.includes("application/json")) return response;
  const answered: unknown = await response
    .clone()
    .json()
    .catch(() => null);
  const answers = (Array.isArray(answered) ? answered : [answered]).flatMap((entry) => {
    const parsed = Answer.safeParse(entry);
    return parsed.success ? [parsed.data] : [];
  });
  for (const call of writes) {
    const answer = answers.find((entry) => entry.id === call.id) ?? (answers.length === 1 ? answers[0] : undefined);
    await quietly(sink, screensDrewOf(call.params.name, call.params.arguments ?? {}, answer?.result));
  }
  return response;
}
