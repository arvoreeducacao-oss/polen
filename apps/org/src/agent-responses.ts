import { Hono, type Context } from "hono";
import { bodyLimit } from "hono/body-limit";
import { streamSSE, type SSEStreamingApi } from "hono/streaming";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import { z } from "zod";
import type { Sql } from "@polen/service";
import {
  AgentIdempotencyKey,
  agentApiKeyPattern,
  agentIdempotencyHeader,
  attachmentKind,
  maxAgentApiThreadKeyChars,
  maxAgentInputFileBytes,
  maxAgentInputFiles,
  maxAgentInputTotalBytes,
  maxAgentResponsesBodyBytes,
  maxSlackRequestChars,
  type TurnFile,
} from "@polen/shared";
import { agentComputerSpec } from "./agent-computers.ts";
import {
  apiResponseRow,
  cancelApiMessage,
  cancelledCode,
  enqueueApiMessage,
  findIdempotentMessage,
  agentOutputFile,
  messageOutputFiles,
  type ApiResponseRow,
  type ApiThread,
  type InputFile,
} from "./agent-direct.ts";
import { authenticateAgentApiKey, type AuthenticatedKey } from "./agent-places.ts";
import type { AgentTurns } from "./agent-turns.ts";
import { agentAvailability, agentById, agentPrincipal, type AgentRow } from "./agents.ts";
import { OrgFailure } from "./directory.ts";

export type AgentResponsesDeps = {
  sql: Sql;
  turns?: AgentTurns;
  fileFetch?: typeof fetch;
  onMessage?: () => void;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  waitMs?: number;
};

type ResponsesEnv = { Variables: { key: AuthenticatedKey } };

const fileDownloadTimeoutMs = 30_000;
const filesOnlyText = "The caller sent files with no text.";
const maxInputItems = 100;
const maxMetadataEntries = 16;
const readsPerMinute = 240;
const readWindowMs = 60_000;
const defaultWaitMs = 85_000;
const waitPollMs = 500;
const streamKeepAliveMs = 15_000;
const responseIdPattern = /^resp_([A-Za-z0-9_-]{8,64})$/;

function errorTypeOf(status: number): string {
  if (status === 404) return "not_found";
  if (status === 429) return "too_many_requests";
  if (status >= 500) return "server_error";
  return "invalid_request";
}

export class ResponsesFailure extends Error {
  readonly status: ContentfulStatusCode;
  readonly type: string;
  readonly param: string | null;
  readonly code: string | null;

  constructor(
    status: ContentfulStatusCode,
    message: string,
    options: { type?: string; param?: string | null; code?: string | null } = {},
  ) {
    super(message);
    this.status = status;
    this.type = options.type ?? errorTypeOf(status);
    this.param = options.param ?? null;
    this.code = options.code ?? null;
  }
}

function failureBody(failure: ResponsesFailure) {
  return { error: { message: failure.message, type: failure.type, param: failure.param, code: failure.code } };
}

const TextPart = z.object({ type: z.enum(["input_text", "output_text"]), text: z.string() });
const ImagePart = z.object({
  type: z.literal("input_image"),
  image_url: z.string().nullish(),
  file_id: z.string().nullish(),
  detail: z.enum(["low", "high", "auto"]).nullish(),
});
const FilePart = z.object({
  type: z.literal("input_file"),
  filename: z.string().max(200).nullish(),
  file_data: z.string().nullish(),
  file_url: z.string().nullish(),
  file_id: z.string().nullish(),
});
const VideoPart = z.object({ type: z.literal("input_video"), video_url: z.string() });
const MediaPart = z.discriminatedUnion("type", [ImagePart, FilePart, VideoPart]);
type MediaPart = z.infer<typeof MediaPart>;

const InputMessage = z.object({
  type: z.literal("message").optional(),
  role: z.enum(["user", "assistant", "system", "developer"]),
  content: z.union([
    z.string(),
    z
      .array(z.union([TextPart, MediaPart]))
      .min(1)
      .max(maxInputItems),
  ]),
});
type InputMessage = z.infer<typeof InputMessage>;

const ConversationKey = z.string().trim().min(1).max(maxAgentApiThreadKeyChars);

export const CreateResponseBody = z.object({
  model: z.string().max(200).nullish(),
  input: z.union([z.string(), z.array(InputMessage).min(1).max(maxInputItems)]),
  instructions: z.string().nullish(),
  previous_response_id: z.string().max(100).nullish(),
  conversation: z.union([ConversationKey, z.object({ id: ConversationKey })]).nullish(),
  metadata: z.record(z.string().min(1).max(64), z.string().max(512)).nullish(),
  background: z.boolean().nullish(),
  stream: z.boolean().nullish(),
  tools: z.array(z.unknown()).nullish(),
});
export type CreateResponseBody = z.infer<typeof CreateResponseBody>;

export function responseIdOf(messageId: string): string {
  return `resp_${messageId}`;
}

export function messageIdOfResponse(responseId: string): string | null {
  return responseIdPattern.exec(responseId)?.[1] ?? null;
}

function contentText(content: InputMessage["content"]): string {
  if (typeof content === "string") return content.trim();
  return content
    .flatMap((part) => ("text" in part ? [part.text] : []))
    .join("\n")
    .trim();
}

export function mediaPartsOf(input: CreateResponseBody["input"]): MediaPart[] {
  if (typeof input === "string") return [];
  return input.flatMap((item) => {
    if (typeof item.content === "string") return [];
    const media = item.content.flatMap((part) => ("text" in part ? [] : [part]));
    if (media.length > 0 && item.role !== "user") {
      throw new ResponsesFailure(400, "Only user messages may carry images, files or videos.", {
        param: "input",
        code: "unsupported_value",
      });
    }
    return media;
  });
}

export function turnTextOf(
  input: CreateResponseBody["input"],
  instructions: string | null | undefined,
  hasFiles = false,
): string {
  const guidance: string[] = [];
  const history: string[] = [];
  let message: string;
  if (typeof input === "string") {
    message = input.trim();
  } else {
    const last = input[input.length - 1];
    if (!last || last.role !== "user") {
      throw new ResponsesFailure(400, "The last input item must be a user message.", { param: "input" });
    }
    message = contentText(last.content);
    for (const item of input.slice(0, -1)) {
      const text = contentText(item.content);
      if (!text) continue;
      if (item.role === "system" || item.role === "developer") guidance.push(text);
      else history.push(`${item.role === "user" ? "User" : "Assistant"}: ${text}`);
    }
  }
  if (instructions?.trim()) guidance.unshift(instructions.trim());
  if (!message && !hasFiles) throw new ResponsesFailure(400, "The input has no text.", { param: "input" });
  const parts = [message || filesOnlyText];
  if (history.length > 0) parts.push(`Earlier in this conversation, oldest first:\n${history.join("\n")}`);
  if (guidance.length > 0) parts.push(`Instructions from the caller:\n${guidance.join("\n")}`);
  const text = parts.join("\n\n");
  if (text.length > maxSlackRequestChars) {
    throw new ResponsesFailure(400, `The input is longer than ${maxSlackRequestChars} characters.`, {
      param: "input",
      code: "string_above_max_length",
    });
  }
  return text;
}

type FileSource = { name: string; mime: string | null } & ({ data: string } | { url: string });

function fileFailure(message: string, code = "unsupported_value"): ResponsesFailure {
  return new ResponsesFailure(400, message, { param: "input", code });
}

function sourceOfData(value: string, name: string): FileSource {
  const match = /^data:([^;,]*)((?:;[^;,]*)*),/.exec(value);
  if (!match) return { name, mime: null, data: value };
  if (!(match[2] ?? "").split(";").includes("base64")) throw fileFailure("A data URL must be base64.");
  return { name, mime: match[1]?.trim().toLowerCase() || null, data: value.slice(match[0].length) };
}

function nameOfUrl(url: URL, fallback: string): string {
  const raw = url.pathname.split("/").pop() ?? "";
  let last: string;
  try {
    last = decodeURIComponent(raw).trim();
  } catch {
    last = raw.trim();
  }
  return last.length > 0 ? last.slice(0, 200) : fallback;
}

function sourceOfAddress(value: string, name: string | null, fallback: string): FileSource {
  if (value.startsWith("data:")) return sourceOfData(value, name ?? fallback);
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw fileFailure("A file address must be an https URL or a base64 data URL.");
  }
  if (url.protocol !== "https:") throw fileFailure("A file address must be an https URL or a base64 data URL.");
  return { name: name ?? nameOfUrl(url, fallback), mime: null, url: url.toString() };
}

export function fileSourceOf(part: MediaPart): FileSource {
  if (part.type === "input_video") return sourceOfAddress(part.video_url, null, "video");
  if (part.file_id) throw fileFailure("File ids are not supported. Send the file in the request instead.");
  if (part.type === "input_image") {
    if (!part.image_url) throw fileFailure("An image needs 'image_url'.");
    return sourceOfAddress(part.image_url, null, "image");
  }
  const name = part.filename?.trim() || null;
  if (part.file_data) return sourceOfData(part.file_data, name ?? "file");
  if (part.file_url) return sourceOfAddress(part.file_url, name, "file");
  throw fileFailure("A file needs 'file_data' or 'file_url'.");
}

function mimeOf(name: string, declared: string | null): string {
  if (declared && declared !== "application/octet-stream") return declared;
  const kind = attachmentKind({ name, type: "" });
  if (kind === "pdf") return "application/pdf";
  if (kind === "image") {
    const extension = name.split(".").pop()?.toLowerCase();
    return extension === "jpg" ? "image/jpeg" : `image/${extension ?? "png"}`;
  }
  if (kind === "text") return "text/plain";
  return declared ?? "application/octet-stream";
}

async function readLimited(response: Response, limit: number): Promise<Uint8Array | null> {
  const declared = Number(response.headers.get("content-length") ?? "0");
  if (declared > limit || !response.body) {
    await response.body?.cancel();
    return declared > limit ? null : new Uint8Array();
  }
  const chunks: Uint8Array[] = [];
  let total = 0;
  for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
    total += chunk.byteLength;
    if (total > limit) return null;
    chunks.push(chunk);
  }
  return new Uint8Array(Buffer.concat(chunks));
}

async function downloadFile(
  fileFetch: typeof fetch,
  url: string,
  limit: number,
): Promise<{ bytes: Uint8Array; mime: string | null }> {
  let response: Response;
  try {
    response = await fileFetch(url, { signal: AbortSignal.timeout(fileDownloadTimeoutMs) });
  } catch {
    throw fileFailure(`The file at '${url}' could not be downloaded.`, "file_unavailable");
  }
  if (!response.ok) {
    await response.body?.cancel();
    throw fileFailure(`The file at '${url}' could not be downloaded.`, "file_unavailable");
  }
  const bytes = await readLimited(response, limit);
  if (!bytes) throw fileFailure(`The file at '${url}' is too large.`, "file_too_large");
  const type = response.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() || null;
  return { bytes, mime: type };
}

export function fileSourcesOf(parts: readonly MediaPart[]): FileSource[] {
  if (parts.length > maxAgentInputFiles) {
    throw fileFailure(`At most ${maxAgentInputFiles} images, files or videos go in one request.`);
  }
  return parts.map(fileSourceOf);
}

export async function inputFilesOf(sources: readonly FileSource[], fileFetch: typeof fetch): Promise<InputFile[]> {
  const files: InputFile[] = [];
  let total = 0;
  for (const source of sources) {
    const limit = Math.min(maxAgentInputFileBytes, maxAgentInputTotalBytes - total);
    let bytes: Uint8Array;
    let mime = source.mime;
    if ("data" in source) {
      bytes = new Uint8Array(Buffer.from(source.data, "base64"));
    } else {
      const downloaded = await downloadFile(fileFetch, source.url, limit);
      bytes = downloaded.bytes;
      mime = mime ?? downloaded.mime;
    }
    if (bytes.byteLength > limit) {
      throw fileFailure(
        `'${source.name}' is too large. Each file goes up to ${maxAgentInputFileBytes} bytes and a request up to ${maxAgentInputTotalBytes}.`,
        "file_too_large",
      );
    }
    total += bytes.byteLength;
    files.push({ name: source.name, mime: mimeOf(source.name, mime), bytes });
  }
  return files;
}

const responseStatus = {
  queued: "queued",
  running: "in_progress",
  done: "completed",
  failed: "failed",
} as const;

function statusOf(row: ApiResponseRow) {
  return row.status === "failed" && row.error_code === cancelledCode ? "cancelled" : responseStatus[row.status];
}

function progressItemOf(row: ApiResponseRow, progress: string) {
  return {
    type: "reasoning",
    id: `rs_${row.id}`,
    summary: [{ type: "summary_text", text: progress }],
  } as const;
}

function outputOf(
  row: ApiResponseRow,
  status: ReturnType<typeof statusOf>,
  files: readonly TurnFile[],
  progress?: string,
) {
  if (status === "completed" && row.answer) return [answerMessageOf(row, row.answer, "completed", files)];
  if (status === "in_progress" && progress) return [progressItemOf(row, progress)];
  return [];
}

function unixSeconds(at: Date): number {
  return Math.floor(at.getTime() / 1000);
}

export function answerMessageOf(
  row: ApiResponseRow,
  text: string,
  status: "in_progress" | "completed",
  files: readonly TurnFile[] = [],
) {
  return {
    type: "message",
    id: `msg_${row.id}`,
    status,
    role: "assistant",
    content: status === "completed" ? [outputTextOf(text, fileCitations(row, files))] : [],
  } as const;
}

export type FileCitation = {
  type: "container_file_citation";
  container_id: string;
  file_id: string;
  filename: string;
  start_index: number;
  end_index: number;
};

function fileCitations(row: ApiResponseRow, files: readonly TurnFile[]): FileCitation[] {
  return files.map((file) => ({
    type: "container_file_citation",
    container_id: responseIdOf(row.id),
    file_id: file.id,
    filename: file.name,
    start_index: 0,
    end_index: 0,
  }));
}

function outputTextOf(text: string, annotations: readonly FileCitation[] = []) {
  return { type: "output_text", text, annotations: [...annotations], logprobs: [] } as const;
}

export function responseObject(row: ApiResponseRow, model: string, files: readonly TurnFile[] = [], progress?: string) {
  const status = statusOf(row);
  const detail = row.error_code ?? "unknown";
  return {
    id: responseIdOf(row.id),
    object: "response",
    created_at: unixSeconds(row.created_at),
    completed_at: status === "completed" && row.finished_at ? unixSeconds(row.finished_at) : null,
    status,
    incomplete_details: null,
    model,
    previous_response_id: row.previous_response_id,
    instructions: null,
    output: outputOf(row, status, files, progress),
    error:
      status === "failed"
        ? {
            code: detail === "agent_over_cap" ? "too_many_requests" : "model_error",
            message: `The agent could not answer (${detail}).`,
          }
        : null,
    tools: [],
    tool_choice: "none",
    truncation: "disabled",
    parallel_tool_calls: false,
    text: { format: { type: "text" } },
    top_p: 1,
    presence_penalty: 0,
    frequency_penalty: 0,
    top_logprobs: 0,
    temperature: 1,
    reasoning: null,
    usage: null,
    max_output_tokens: null,
    max_tool_calls: null,
    store: true,
    background: row.background,
    service_tier: "default",
    metadata: row.metadata,
    safety_identifier: null,
    prompt_cache_key: null,
    conversation: row.conversation_id ? { id: row.conversation_id } : null,
  };
}

function bearerToken(c: Context): string | null {
  const match = /^Bearer\s+(\S+)$/i.exec(c.req.header("authorization") ?? "");
  return match?.[1] && agentApiKeyPattern.test(match[1]) ? match[1] : null;
}

function invalidBody(error: z.ZodError): ResponsesFailure {
  const issue = error.issues[0];
  const param = issue && issue.path.length > 0 ? issue.path.map(String).join(".") : null;
  return new ResponsesFailure(400, param ? `Invalid value for '${param}'.` : "The request body is not valid.", {
    param,
  });
}

function modelNotFound(model: string): ResponsesFailure {
  return new ResponsesFailure(404, `The model '${model}' does not exist or you do not have access to it.`, {
    param: "model",
    code: "model_not_found",
  });
}

function failureOf(error: unknown): ResponsesFailure {
  if (error instanceof ResponsesFailure) return error;
  if (error instanceof OrgFailure && error.code === "rate_limited") {
    return new ResponsesFailure(429, "Too many requests for this key. Try again in a minute.", {
      type: "too_many_requests",
      code: "rate_limit_exceeded",
    });
  }
  return new ResponsesFailure(500, "The server had an error while processing your request.", {
    type: "server_error",
  });
}

type ResponseEvent = { type: string } & Record<string, unknown>;

async function sendEvent(stream: SSEStreamingApi, sequence: { next: number }, event: ResponseEvent): Promise<void> {
  const data = { ...event, sequence_number: sequence.next };
  sequence.next += 1;
  await stream.writeSSE({ event: event.type, data: JSON.stringify(data) });
}

export function agentResponsesRoutes(deps: AgentResponsesDeps): Hono<ResponsesEnv> {
  const { sql } = deps;
  const now = deps.now ?? Date.now;
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const waitMs = deps.waitMs ?? defaultWaitMs;
  const fileFetch = deps.fileFetch ?? fetch;
  const app = new Hono<ResponsesEnv>();
  const reads = new Map<string, { windowStart: number; count: number }>();

  app.onError((error, c) => {
    const failure = failureOf(error);
    return c.json(failureBody(failure), failure.status);
  });
  app.use(
    "*",
    bodyLimit({
      maxSize: maxAgentResponsesBodyBytes,
      onError: (c) =>
        c.json(failureBody(new ResponsesFailure(413, "The request body is too large.", { param: "input" })), 413),
    }),
  );
  app.use("*", async (c, next) => {
    const token = bearerToken(c);
    const key = token ? await authenticateAgentApiKey(sql, token, new Date(now())) : null;
    if (!key) {
      const failure = new ResponsesFailure(401, "Incorrect API key provided.", { code: "invalid_api_key" });
      return c.json(failureBody(failure), 401);
    }
    c.set("key", key);
    await next();
  });

  async function filesOf(row: ApiResponseRow): Promise<TurnFile[]> {
    return row.status === "done" ? messageOutputFiles(sql, row.id) : [];
  }

  function countRead(keyId: string): void {
    const at = now();
    const window = reads.get(keyId);
    if (!window || at - window.windowStart >= readWindowMs) reads.set(keyId, { windowStart: at, count: 1 });
    else if (window.count >= readsPerMinute) throw new OrgFailure("rate_limited", 429);
    else window.count += 1;
  }

  async function agentOfKey(key: AuthenticatedKey): Promise<AgentRow | null> {
    return agentById(sql, key.agentId);
  }

  async function progressOf(agent: AgentRow, row: ApiResponseRow): Promise<string | undefined> {
    if (row.status !== "running" || !row.turn_id || !deps.turns) return undefined;
    try {
      const answer = await deps.turns.status(
        agentPrincipal(agent),
        row.turn_id,
        await agentComputerSpec(sql, agent.id),
      );
      return answer.kind === "status" ? answer.status.progress : undefined;
    } catch {
      return undefined;
    }
  }

  async function stopTurn(agent: AgentRow, turnId: string): Promise<void> {
    if (!deps.turns) return;
    try {
      await deps.turns.stop(agentPrincipal(agent), turnId, await agentComputerSpec(sql, agent.id));
    } catch {
      return;
    }
  }

  async function settled(c: Context, agentId: string, messageId: string): Promise<ApiResponseRow | null> {
    const deadline = now() + waitMs;
    for (;;) {
      const row = await apiResponseRow(sql, agentId, messageId);
      if (!row || row.background || row.status === "done" || row.status === "failed") return row;
      if (now() >= deadline || c.req.raw.signal.aborted) return row;
      await sleep(waitPollMs);
    }
  }

  async function answer(c: Context, agent: AgentRow, messageId: string) {
    const row = await settled(c, agent.id, messageId);
    if (!row) throw new ResponsesFailure(500, "The response was lost.", { type: "server_error" });
    return c.json(responseObject(row, agent.slug, await filesOf(row)), 200);
  }

  function streamAnswer(c: Context, agent: AgentRow, messageId: string) {
    return streamSSE(c, async (stream) => {
      const sequence = { next: 0 };
      const first = await apiResponseRow(sql, agent.id, messageId);
      if (!first) {
        await sendEvent(stream, sequence, {
          type: "error",
          error: { type: "server_error", code: "server_error", message: "The response was lost.", param: null },
        });
        return;
      }
      await sendEvent(stream, sequence, { type: "response.created", response: responseObject(first, agent.slug) });
      await sendEvent(stream, sequence, {
        type: "response.in_progress",
        response: { ...responseObject(first, agent.slug), status: "in_progress" },
      });
      const deadline = now() + waitMs;
      let lastBeat = now();
      let row = first;
      while (row.status === "queued" || row.status === "running") {
        if (now() >= deadline || c.req.raw.signal.aborted) {
          await sendEvent(stream, sequence, {
            type: "error",
            error: {
              type: "server_error",
              code: "stream_timeout",
              message: `The agent is still answering. Read the result with GET /responses/${responseIdOf(row.id)}.`,
              param: null,
            },
          });
          return;
        }
        await sleep(waitPollMs);
        if (now() - lastBeat >= streamKeepAliveMs) {
          await stream.write(": keep-alive\n\n");
          lastBeat = now();
        }
        row = (await apiResponseRow(sql, agent.id, messageId)) ?? row;
      }
      const final = responseObject(row, agent.slug);
      if (final.status !== "completed" || !row.answer) {
        await sendEvent(stream, sequence, { type: "response.failed", response: final });
        return;
      }
      const item = answerMessageOf(row, row.answer, "in_progress");
      const done = answerMessageOf(row, row.answer, "completed");
      const at = { item_id: item.id, output_index: 0, content_index: 0 };
      await sendEvent(stream, sequence, { type: "response.output_item.added", output_index: 0, item });
      await sendEvent(stream, sequence, { type: "response.content_part.added", ...at, part: outputTextOf("") });
      await sendEvent(stream, sequence, { type: "response.output_text.delta", ...at, delta: row.answer });
      await sendEvent(stream, sequence, { type: "response.output_text.done", ...at, text: row.answer });
      await sendEvent(stream, sequence, { type: "response.content_part.done", ...at, part: outputTextOf(row.answer) });
      await sendEvent(stream, sequence, { type: "response.output_item.done", output_index: 0, item: done });
      await sendEvent(stream, sequence, { type: "response.completed", response: final });
    });
  }

  async function threadOf(agentId: string, previousResponseId: string): Promise<ApiThread> {
    const previousId = messageIdOfResponse(previousResponseId);
    const previous = previousId ? await apiResponseRow(sql, agentId, previousId) : null;
    if (!previous) {
      throw new ResponsesFailure(400, `Previous response with id '${previousResponseId}' not found.`, {
        param: "previous_response_id",
        code: "previous_response_not_found",
      });
    }
    return {
      threadKey: previous.thread_key,
      externalThreadKey: previous.external_thread_key,
      conversationId: previous.conversation_id,
    };
  }

  app.post("/", async (c) => {
    const key = c.get("key");
    const raw: unknown = await c.req.json().catch(() => undefined);
    if (raw === undefined) throw new ResponsesFailure(400, "We could not parse the JSON body of your request.");
    const parsed = CreateResponseBody.safeParse(raw);
    if (!parsed.success) throw invalidBody(parsed.error);
    const input = parsed.data;
    const agent = await agentOfKey(key);
    if (!agent || (input.model && agent.slug !== input.model)) throw modelNotFound(input.model ?? "");
    if (input.stream && input.background) {
      throw new ResponsesFailure(400, "Use either 'stream' or 'background', not both.", { param: "stream" });
    }
    if (input.tools && input.tools.length > 0) {
      throw new ResponsesFailure(400, "Client tools are not supported. The agent uses its own tools.", {
        param: "tools",
        code: "unsupported_parameter",
      });
    }
    if (input.previous_response_id && input.conversation) {
      throw new ResponsesFailure(400, "Use either 'previous_response_id' or 'conversation', not both.", {
        param: "previous_response_id",
      });
    }
    if (input.metadata && Object.keys(input.metadata).length > maxMetadataEntries) {
      throw new ResponsesFailure(400, `Metadata takes at most ${maxMetadataEntries} pairs.`, { param: "metadata" });
    }
    const sources = fileSourcesOf(mediaPartsOf(input.input));
    const text = turnTextOf(input.input, input.instructions, sources.length > 0);
    const header = c.req.header(agentIdempotencyHeader);
    const idempotency = header === undefined ? null : AgentIdempotencyKey.safeParse(header);
    if (idempotency && !idempotency.success) {
      throw new ResponsesFailure(400, "The Idempotency-Key header is not valid.", { param: agentIdempotencyHeader });
    }
    const idempotencyKey = idempotency?.success ? idempotency.data : null;
    if (idempotencyKey) {
      const known = await findIdempotentMessage(sql, agent.id, idempotencyKey, new Date(now()));
      if (known) return input.stream ? streamAnswer(c, agent, known) : answer(c, agent, known);
    }
    const availability = await agentAvailability(sql, agent, now);
    if (availability === "paused") {
      throw new ResponsesFailure(409, "The agent is paused.", { code: "agent_paused" });
    }
    if (availability === "over_cap") {
      throw new ResponsesFailure(429, "The agent reached its daily limit.", {
        type: "too_many_requests",
        code: "insufficient_quota",
      });
    }
    const conversationId =
      typeof input.conversation === "string" ? input.conversation : (input.conversation?.id ?? null);
    const thread = input.previous_response_id ? await threadOf(agent.id, input.previous_response_id) : null;
    const files = await inputFilesOf(sources, fileFetch);
    const messageId = await enqueueApiMessage(sql, {
      agentId: agent.id,
      keyId: key.keyId,
      text,
      threadKey: conversationId,
      metadata: input.metadata ?? {},
      idempotencyKey,
      at: new Date(now()),
      files,
      response: {
        previousResponseId: input.previous_response_id ?? null,
        conversationId,
        background: input.background === true,
        thread,
      },
    });
    deps.onMessage?.();
    return input.stream ? streamAnswer(c, agent, messageId) : answer(c, agent, messageId);
  });

  app.post("/compact", () => {
    throw new ResponsesFailure(400, "Compaction is not supported. Continue with 'previous_response_id'.", {
      param: "model",
      code: "unsupported_endpoint",
    });
  });

  app.get("/:id", async (c) => {
    const key = c.get("key");
    countRead(key.keyId);
    const id = c.req.param("id").slice(0, 100);
    const messageId = messageIdOfResponse(id);
    const agent = await agentOfKey(key);
    const row = messageId && agent ? await apiResponseRow(sql, agent.id, messageId) : null;
    if (!row || !agent) throw new ResponsesFailure(404, `Response with id '${id}' not found.`, { param: "id" });
    return c.json(responseObject(row, agent.slug, await filesOf(row), await progressOf(agent, row)), 200);
  });

  app.post("/:id/cancel", async (c) => {
    const key = c.get("key");
    const id = c.req.param("id").slice(0, 100);
    const messageId = messageIdOfResponse(id);
    const agent = await agentOfKey(key);
    const row = messageId && agent ? await apiResponseRow(sql, agent.id, messageId) : null;
    if (!row || !agent || !messageId) {
      throw new ResponsesFailure(404, `Response with id '${id}' not found.`, { param: "id" });
    }
    if (!row.background) {
      throw new ResponsesFailure(400, "Only background responses can be cancelled.", { param: "id" });
    }
    const cancelled = await cancelApiMessage(sql, agent.id, messageId, new Date(now()));
    if (cancelled?.turnId) await stopTurn(agent, cancelled.turnId);
    const current = await apiResponseRow(sql, agent.id, messageId);
    if (!current) throw new ResponsesFailure(500, "The response was lost.", { type: "server_error" });
    return c.json(responseObject(current, agent.slug, await filesOf(current)), 200);
  });

  app.get("/:id/files/:fileId/content", async (c) => {
    const key = c.get("key");
    countRead(key.keyId);
    const id = c.req.param("id").slice(0, 100);
    const fileId = c.req.param("fileId").slice(0, 100);
    const messageId = messageIdOfResponse(id);
    const agent = await agentOfKey(key);
    const file = messageId && agent ? await agentOutputFile(sql, agent.id, messageId, fileId) : null;
    if (!file) throw new ResponsesFailure(404, `File with id '${fileId}' not found.`, { param: "file_id" });
    return c.body(new Uint8Array(file.bytes), 200, {
      "content-type": /html|xml|javascript/i.test(file.mime) ? "application/octet-stream" : file.mime,
      "content-disposition": "attachment",
      "x-content-type-options": "nosniff",
      "cache-control": "no-store",
    });
  });

  return app;
}
