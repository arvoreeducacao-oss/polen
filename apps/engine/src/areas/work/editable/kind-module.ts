import { z } from "zod";
import {
  artifactChangeBetween,
  maxEditableArtifactBytes,
  parseEditableContent,
  serializeEditableContent,
  type ArtifactActivity,
  type ArtifactPreview,
  type ArtifactSummary,
  type EditableArtifactKind,
  type EditableContent,
  type EditableKindSpec,
} from "@polen/shared";
import { isLiveRoomKind } from "@polen/shared/live-room";
import type { ChatRepository } from "../../../chat/repository.ts";
import type { FileService } from "../../../files/service.ts";
import type { ToolHandler } from "../../../chat/turn-runner.ts";
import type { ArtifactRepository } from "../artifacts/repository.ts";
import { turnAuthor } from "../artifacts/author.ts";
import { artifactToolResult } from "../artifacts/tools.ts";
import {
  checkEditableFiles,
  conversationFileNamed,
  conversationImageFile,
  soundFile,
  type EditableFileStore,
} from "./files.ts";
import type { LiveDocumentSession, LiveDocuments, LiveFocus } from "./document/live-document.ts";
import { applyLiveContent } from "./live-content.ts";
import { parseToolInput, toolDefinition } from "../tool-schema.ts";

export type NamedFile = { name: string; mime: string; bytes: Uint8Array } | { missing: string[] };

export type EditableKindContext = {
  conversationId: string;
  signal: AbortSignal;
  imageFile: (artifactId: string) => Promise<string | null>;
  dataFile?: (name: string) => Promise<NamedFile>;
  soundFile?: (id: string) => Promise<Uint8Array | null>;
  findPerson?: (name: string) => Promise<{ personId: string; name: string } | null>;
};

export type EditOutcome<Content> =
  { ok: true; content: Content; summary: string } | { ok: false; message: string; stopped?: boolean };

export type LiveDraft<Content> = { content: Content; focus: string | null; activity: ArtifactActivity | null };

export type EditableKindModule<Content extends EditableContent, CreateInput, Operation> = {
  spec: EditableKindSpec<Content>;
  noun: string;
  instructions: string;
  createInput: z.ZodType<CreateInput>;
  operation: z.ZodType<Operation>;
  create: (input: CreateInput, context: EditableKindContext) => Content | Promise<Content>;
  apply: (
    content: Content,
    operations: Operation[],
    context: EditableKindContext,
  ) => EditOutcome<Content> | Promise<EditOutcome<Content>>;
  applyLive?: (
    live: LiveDocumentSession,
    content: Content,
    operations: Operation[],
    context: EditableKindContext,
    model: string | null,
  ) => Promise<EditOutcome<Content>>;
  liveLabel?: (content: Content, operations: Operation[]) => string;
  liveFocus?: (content: Content, operation: Operation) => LiveFocus | null;
  modelView: (content: Content) => string;
  extraTools?: (deps: EditableToolDeps) => ToolHandler[];
  previewCreate?: (content: unknown) => LiveDraft<Content> | null;
  previewEdit?: (current: Content, operations: unknown[]) => LiveDraft<Content> | null;
  design?: boolean;
};

export type EditableToolDeps = {
  artifacts: ArtifactRepository;
  chats: ChatRepository;
  files: EditableFileStore & Pick<FileService, "read" | "save">;
  findPerson?: (name: string) => Promise<{ personId: string; name: string } | null>;
  liveDocuments?: LiveDocuments;
};

export type EditableKindEntry = {
  kind: EditableArtifactKind;
  noun: string;
  instructions: string;
  tools: (deps: EditableToolDeps) => ToolHandler[];
  modelView: (raw: string) => string | null;
};

export const maxEditOperations = 100;

export function createToolName(kind: EditableArtifactKind): string {
  return `create_${kind}`;
}

export function editToolName(kind: EditableArtifactKind): string {
  return `edit_${kind}`;
}

function failure(output: string): { output: string; isError: true } {
  return { output, isError: true };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function parseWithJsonText<T extends z.ZodType>(
  schema: T,
  input: unknown,
  field: string,
): ReturnType<typeof parseToolInput<T>> {
  const parsed = parseToolInput(schema, input);
  if (parsed.ok || !isRecord(input) || typeof input[field] !== "string") return parsed;
  const text = input[field].trim();
  if (!text.startsWith("[") && !text.startsWith("{")) return parsed;
  try {
    const retried = parseToolInput(schema, { ...input, [field]: JSON.parse(text) as unknown });
    return retried.ok ? retried : parsed;
  } catch {
    return parsed;
  }
}

const maxViewInError = 8000;

function previewOf<Content extends EditableContent>(
  kind: EditableArtifactKind,
  draft: LiveDraft<Content>,
  base: { artifactId: string | null; title: string | null; baseVersion: number | null },
): ArtifactPreview {
  return {
    ...base,
    kind,
    content: serializeEditableContent(draft.content),
    focus: draft.focus,
    activity: draft.activity,
  };
}

type StoredContent = { ok: true; raw: string } | { ok: false; message: string };

function storedContent<Content extends EditableContent>(
  spec: EditableKindSpec<Content>,
  noun: string,
  content: Content,
): StoredContent {
  const checked = spec.content.safeParse(content);
  if (!checked.success) return { ok: false, message: `The ${noun} came out in the wrong shape. Try again.` };
  const raw = serializeEditableContent(checked.data);
  if (Buffer.byteLength(raw, "utf8") > maxEditableArtifactBytes) {
    return { ok: false, message: `The ${noun} would be larger than 10 MB, so nothing changed.` };
  }
  return { ok: true, raw };
}

async function checkedContent<Content extends EditableContent>(
  files: EditableFileStore,
  spec: EditableKindSpec<Content>,
  noun: string,
  content: Content,
  previous: string | null,
): Promise<StoredContent> {
  const stored = storedContent(spec, noun, content);
  if (!stored.ok) return stored;
  const images = await checkEditableFiles(files, spec.kind, stored.raw, previous);
  return images.ok ? stored : images;
}

export async function createEditableArtifact<Content extends EditableContent>(
  { artifacts, chats, files }: EditableToolDeps,
  kind: { spec: EditableKindSpec<Content>; noun: string },
  input: { conversationId: string; title: string; content: Content; note: string },
): Promise<{ output: string; isError: boolean }> {
  const stored = await checkedContent(files, kind.spec, kind.noun, input.content, null);
  if (!stored.ok) return failure(stored.message);
  const conversation = await chats.getConversation(input.conversationId);
  const artifact = await artifacts.create({
    conversationId: input.conversationId,
    projectId: conversation?.projectId ?? null,
    title: input.title,
    kind: kind.spec.kind,
    language: null,
    content: stored.raw,
    author: await turnAuthor(chats, input.conversationId),
  });
  return artifactToolResult(artifact, input.note);
}

export function defineEditableKind<Content extends EditableContent, CreateInput, Operation>(
  module: EditableKindModule<Content, CreateInput, Operation>,
): EditableKindEntry {
  const { spec, noun } = module;
  const CreateInput = z.object({
    title: z.string().trim().min(1).max(120).describe("Short, human title, such as 'Q3 kickoff'."),
    content: module.createInput,
  });
  const EditInput = z.object({
    id: z.string().min(1).describe("The artifact id, such as art_abc123."),
    baseVersion: z
      .number()
      .int()
      .positive()
      .optional()
      .describe("The version you read. The edit is refused if the person or another turn changed it since."),
    operations: z.array(module.operation).min(1).max(maxEditOperations),
  });

  const kindTools = (deps: EditableToolDeps): ToolHandler[] => {
    const { artifacts, chats, files } = deps;
    const kindContext = (context: { conversationId: string; signal: AbortSignal }): EditableKindContext => ({
      conversationId: context.conversationId,
      signal: context.signal,
      imageFile: (artifactId) => conversationImageFile(artifacts, context.conversationId, artifactId),
      dataFile: (name) => conversationFileNamed(chats, files, context.conversationId, name),
      soundFile: (id) => soundFile(files, id),
      ...(deps.findPerson ? { findPerson: deps.findPerson } : {}),
    });
    return [
      {
        definition: toolDefinition(
          createToolName(spec.kind),
          `Create a ${noun} the person can open and edit in the panel next to the chat.`,
          CreateInput,
        ),
        run: async (input, context) => {
          const parsed = parseWithJsonText(CreateInput, input, "content");
          if (!parsed.ok) return failure(parsed.message);
          const created = await createEditableArtifact(deps, module, {
            conversationId: context.conversationId,
            title: parsed.data.title,
            content: await module.create(parsed.data.content, kindContext(context)),
            note: "Created. The person sees it in the panel and can edit it.",
          });
          return module.design && !created.isError ? { ...created, design: true } : created;
        },
        ...(module.previewCreate
          ? {
              preview: () => async (input: unknown) => {
                if (!isRecord(input) || !module.previewCreate) return null;
                const draft = module.previewCreate(input.content);
                if (!draft) return null;
                const title = typeof input.title === "string" && input.title.trim() ? input.title.trim() : null;
                return previewOf(spec.kind, draft, { artifactId: null, title, baseVersion: null });
              },
            }
          : {}),
      },
      {
        definition: toolDefinition(
          editToolName(spec.kind),
          `Change a ${noun} from this conversation with a list of operations. All of them become one new version.`,
          EditInput,
        ),
        run: async (input, context) => {
          const parsed = parseWithJsonText(EditInput, input, "operations");
          if (!parsed.ok) return failure(parsed.message);
          const { id, baseVersion, operations } = parsed.data;
          const found = await artifacts.get(id);
          if (!found || found.conversationId !== context.conversationId || found.kind !== spec.kind) {
            const here = await artifacts.list({ conversationId: context.conversationId, kind: spec.kind, limit: 50 });
            const listed = here.map(
              (artifact) => `${artifact.id} "${artifact.title}" (version ${artifact.latestVersion})`,
            );
            return failure(
              here.length > 0
                ? `No ${noun} with the id ${id} in this conversation. Use one of these ids: ${listed.join(", ")}.`
                : `There is no ${noun} in this conversation yet. Create one with ${createToolName(spec.kind)}.`,
            );
          }
          const committed = await artifacts.commitDraft(id);
          const artifact = committed.ok ? committed.artifact : found;
          const current = await artifacts.version(id, artifact.latestVersion);
          if (!current) return failure("The current version is missing.");
          const content = parseEditableContent(spec, current.content);
          if (!content.ok) return failure(content.message);
          const currentView = () => {
            const view = module.modelView(content.content);
            const shown =
              view.length > maxViewInError ? `${view.slice(0, maxViewInError)}\n… read_artifact shows the rest.` : view;
            return `\n\nThe ${noun} as it is now, version ${artifact.latestVersion}:\n${shown}`;
          };
          const live =
            (module.applyLive || isLiveRoomKind(spec.kind)) && deps.liveDocuments
              ? await deps.liveDocuments.open(id, context.conversationId).catch(() => null)
              : null;
          if (!live && baseVersion !== undefined && baseVersion !== artifact.latestVersion) {
            return failure(
              `The ${noun} changed after version ${baseVersion}; it is at version ${artifact.latestVersion} now. Call ${editToolName(spec.kind)} again with baseVersion ${artifact.latestVersion} and operations that fit this version.${currentView()}`,
            );
          }
          const author = await turnAuthor(chats, context.conversationId);
          const model = author?.type === "ai" ? author.model : null;
          const outcome = !live
            ? await module.apply(content.content, operations, kindContext(context))
            : module.applyLive
              ? await module.applyLive(live, content.content, operations, kindContext(context), model)
              : await applyLiveContent(module, live, operations, kindContext(context), model);
          if (!outcome.ok && outcome.stopped) return failure(outcome.message);
          if (!outcome.ok) {
            return failure(
              `${outcome.message} Nothing was changed. Fix that operation and call ${editToolName(spec.kind)} again with all the operations.${currentView()}`,
            );
          }
          const stored = await checkedContent(files, spec, noun, outcome.content, current.content);
          if (!stored.ok) return failure(stored.message);
          const updated = await artifacts.addVersion(id, { content: stored.raw, author });
          if (!updated) return failure(`No ${noun} ${id} in this conversation.`);
          if (live) await deps.liveDocuments?.settled(id, updated.latestVersion);
          const change = spec.changes
            ? artifactChangeBetween(
                spec.changes.unit,
                spec.changes.entries(content.content),
                spec.changes.entries(outcome.content),
              )
            : null;
          const saved = artifactToolResult(
            updated,
            `Saved as version ${updated.latestVersion}. ${outcome.summary}`.trim(),
            change,
          );
          return module.design ? { ...saved, design: true } : saved;
        },
        ...(module.previewEdit
          ? {
              preview: (context: { conversationId: string }) => {
                let loaded: {
                  id: string;
                  base: Promise<{ artifact: ArtifactSummary; content: Content } | null>;
                } | null = null;
                const load = async (id: string) => {
                  const artifact = await artifacts.get(id);
                  if (!artifact || artifact.conversationId !== context.conversationId || artifact.kind !== spec.kind)
                    return null;
                  const current = await artifacts.version(id, artifact.latestVersion);
                  const content = current ? parseEditableContent(spec, current.content) : null;
                  return content?.ok ? { artifact, content: content.content } : null;
                };
                return async (input: unknown) => {
                  if (!isRecord(input) || typeof input.id !== "string" || !Array.isArray(input.operations)) return null;
                  if (!module.previewEdit) return null;
                  if (loaded?.id !== input.id) loaded = { id: input.id, base: load(input.id) };
                  const base = await loaded.base;
                  if (!base) {
                    loaded = null;
                    return null;
                  }
                  const draft = module.previewEdit(base.content, input.operations);
                  if (!draft) return null;
                  return previewOf(spec.kind, draft, {
                    artifactId: base.artifact.id,
                    title: base.artifact.title,
                    baseVersion: base.artifact.latestVersion,
                  });
                };
              },
            }
          : {}),
      },
    ];
  };

  const tools = (deps: EditableToolDeps): ToolHandler[] => [...kindTools(deps), ...(module.extraTools?.(deps) ?? [])];

  return {
    kind: spec.kind,
    noun,
    instructions: module.instructions,
    tools,
    modelView: (raw) => {
      const content = parseEditableContent(spec, raw);
      return content.ok ? module.modelView(content.content) : null;
    },
  };
}
