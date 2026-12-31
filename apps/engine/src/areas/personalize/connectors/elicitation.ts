import { z } from "zod";
import type { ApprovalChoice } from "@polen/shared";
import type { ElicitRequest, ElicitResult } from "@modelcontextprotocol/sdk/types.js";

export type ConfirmRequest = { message: string };
export type Choose = (
  request: ConfirmRequest & { choices: ApprovalChoice[] },
  signal: AbortSignal,
) => Promise<string | null>;
export type Confirm = ((request: ConfirmRequest, signal: AbortSignal) => Promise<boolean>) & { choose?: Choose };
export const allowedByItsCaller: Confirm = async () => true;
type Active = { confirm: Confirm; done: AbortController };

type FormParams = Extract<ElicitRequest["params"], { requestedSchema: unknown }>;
type Field = FormParams["requestedSchema"]["properties"][string];

function confirmationValue(field: Field): string | number | boolean | undefined {
  if ("default" in field && field.default !== undefined && !Array.isArray(field.default)) return field.default;
  if (field.type === "boolean") return true;
  return undefined;
}

export function confirmationContent(params: FormParams): ElicitResult["content"] | null {
  const { properties, required = [] } = params.requestedSchema;
  const content: Record<string, string | number | boolean> = {};
  for (const [name, field] of Object.entries(properties)) {
    const value = confirmationValue(field);
    if (value !== undefined) content[name] = value;
    else if (required.includes(name)) return null;
  }
  return content;
}

const maxMessage = 2000;
const maxChoices = 8;

const ChoiceForm = z.object({
  message: z.string(),
  requestedSchema: z.object({
    properties: z.record(z.string(), z.unknown()),
    required: z.array(z.string()).optional(),
  }),
});
const ChoiceField = z.object({
  enum: z.array(z.string().min(1).max(200)).optional(),
  enumNames: z.array(z.string()).optional(),
  oneOf: z.array(z.object({ const: z.string().min(1).max(200), title: z.string().optional() })).optional(),
});

function refuses(value: string): boolean {
  return /^deny/i.test(value);
}

function once(value: string): boolean {
  return /(^|_)once$/i.test(value);
}

export function onceChoice(choices: readonly ApprovalChoice[]): string | null {
  return choices.find((choice) => once(choice.value))?.value ?? null;
}

export function choicesOf(
  params: unknown,
): { field: string; message: string; choices: [ApprovalChoice, ...ApprovalChoice[]] } | null {
  const form = ChoiceForm.safeParse(params);
  if (!form.success) return null;
  const names = Object.keys(form.data.requestedSchema.properties);
  const field = names[0];
  if (field === undefined || names.length !== 1) return null;
  const parsed = ChoiceField.safeParse(form.data.requestedSchema.properties[field]);
  if (!parsed.success) return null;
  const offered =
    parsed.data.enum?.map((value, index) => ({ value, label: parsed.data.enumNames?.[index] })) ??
    parsed.data.oneOf?.map((option) => ({ value: option.const, label: option.title })) ??
    [];
  const [first, ...rest] = offered
    .filter((option) => !refuses(option.value))
    .map((option) => ({ value: option.value, label: (option.label?.trim() || option.value).slice(0, 200) }))
    .sort((a, b) => Number(once(b.value)) - Number(once(a.value)))
    .slice(0, maxChoices);
  return first ? { field, message: form.data.message.slice(0, maxMessage), choices: [first, ...rest] } : null;
}

async function chosenAnswer(params: unknown, choose: Choose, signal: AbortSignal): Promise<ElicitResult | null> {
  const asked = choicesOf(params);
  if (!asked) return null;
  const choice = await choose({ message: asked.message, choices: asked.choices }, signal);
  return choice === null ? { action: "decline" } : { action: "accept", content: { [asked.field]: choice } };
}

const askingProtocol = "2026-07-28";

export function asksInResults(url: string | null): boolean {
  if (!url) return false;
  try {
    const { hostname, pathname } = new URL(url);
    return hostname.endsWith(".googleapis.com") && pathname.startsWith("/mcp");
  } catch {
    return false;
  }
}

export const askingMeta = {
  "io.modelcontextprotocol/protocolVersion": askingProtocol,
  "io.modelcontextprotocol/clientInfo": { name: "polen", version: "0.1.0" },
  "io.modelcontextprotocol/clientCapabilities": { elicitation: { form: {} } },
};

const AskingCall = z.object({
  method: z.literal("tools/call"),
  params: z.object({
    name: z.string(),
    _meta: z.looseObject({ "io.modelcontextprotocol/protocolVersion": z.literal(askingProtocol) }),
  }),
});

export function askingHeaders(body: unknown): Record<string, string> | null {
  if (typeof body !== "string" || !body.includes(askingProtocol)) return null;
  try {
    const call = AskingCall.safeParse(JSON.parse(body));
    if (!call.success) return null;
    return { "mcp-protocol-version": askingProtocol, "mcp-method": "tools/call", "mcp-name": call.data.params.name };
  } catch {
    return null;
  }
}

const InputRequired = z.object({
  resultType: z.literal("input_required"),
  requestState: z.string().optional(),
  inputRequests: z.record(z.string(), z.object({ method: z.string(), params: z.unknown() })),
});

const maxRounds = 3;

export async function callAnswering<T extends Record<string, unknown>>(
  send: (extra: Record<string, unknown>) => Promise<T>,
  choose: Choose,
  signal: AbortSignal,
): Promise<T | Record<string, unknown>> {
  let extra: Record<string, unknown> = {};
  for (let round = 0; round <= maxRounds; round += 1) {
    const result = await send({ ...extra, _meta: askingMeta });
    const asked = InputRequired.safeParse(result);
    if (!asked.success) return result;
    if (round === maxRounds) break;
    const inputResponses: Record<string, ElicitResult> = {};
    for (const [name, input] of Object.entries(asked.data.inputRequests)) {
      const answer = input.method === "elicitation/create" ? await chosenAnswer(input.params, choose, signal) : null;
      inputResponses[name] = answer ?? { action: "decline" };
    }
    signal.throwIfAborted();
    extra = {
      inputResponses,
      ...(asked.data.requestState === undefined ? {} : { requestState: asked.data.requestState }),
    };
  }
  return {
    isError: true,
    content: [{ type: "text", text: "The service kept asking for the person's authorization. Nothing was done." }],
  };
}

export class PendingConfirms {
  private readonly byConnector = new Map<string, Set<Active>>();

  async during<T>(connectorId: string, confirm: Confirm | undefined, run: () => Promise<T>): Promise<T> {
    if (!confirm) return run();
    const entry: Active = { confirm, done: new AbortController() };
    const active = this.byConnector.get(connectorId) ?? new Set<Active>();
    active.add(entry);
    this.byConnector.set(connectorId, active);
    try {
      return await run();
    } finally {
      entry.done.abort();
      active.delete(entry);
      if (active.size === 0) this.byConnector.delete(connectorId);
    }
  }

  async answer(connectorId: string, request: ElicitRequest): Promise<ElicitResult> {
    const params = request.params;
    if (!("requestedSchema" in params)) return { action: "decline" };
    const active = this.byConnector.get(connectorId);
    if (!active || active.size !== 1) return { action: "decline" };
    const [entry] = [...active];
    if (!entry) return { action: "decline" };
    const content = confirmationContent(params);
    if (!content) {
      const choose = entry.confirm.choose;
      return (choose && (await chosenAnswer(params, choose, entry.done.signal))) ?? { action: "decline" };
    }
    const allowed = await entry.confirm({ message: params.message.slice(0, maxMessage) }, entry.done.signal);
    return allowed ? { action: "accept", content } : { action: "decline" };
  }
}
