import { z } from "zod";
import {
  ArtifactKind,
  DocumentContent,
  documentImageIds,
  isEditableArtifactKind,
  lineChangeBetween,
  type ArtifactChange,
  maxArtifactBytes,
  type ArtifactSummary,
  type MessagePart,
  type ToolImage,
} from "@polen/shared";
import type { ChatRepository } from "../../../chat/repository.ts";
import type { ToolHandler } from "../../../chat/turn-runner.ts";
import type { FileService } from "../../../files/service.ts";
import { pageDesignGuide } from "../design/design-guide.ts";
import { editableKindFor } from "../editable/registry.ts";
import { turnAuthor } from "./author.ts";
import { parseToolInput, toolDefinition } from "../tool-schema.ts";
import type { ArtifactRepository } from "./repository.ts";
import { brand } from "@polen/shared/brand";

const designKinds = new Set<string>(["html", "react"]);

const textKinds = ArtifactKind.exclude([
  "image",
  "document",
  "presentation",
  "spreadsheet",
  "board",
  "deck",
  "design",
  "video",
]);

const CreateInput = z.object({
  title: z.string().trim().min(1).max(120).describe("Short, human title, such as 'Pricing calculator'."),
  kind: textKinds.describe(
    "markdown: text the person will only read. html: a full self-contained HTML page. react: one React component file. svg: an SVG image. mermaid: a Mermaid diagram. code: any other source file.",
  ),
  language: z
    .string()
    .trim()
    .max(30)
    .optional()
    .describe("For kind code, the language (python, sql, typescript...). For react, jsx or tsx."),
  content: z.string().min(1).describe("The whole content of the artifact."),
});

const Edit = z.object({
  find: z.string().min(1).describe("Exact text that appears once in the current version."),
  replace: z.string().describe("Text that takes its place."),
});

const UpdateInput = z.object({
  id: z.string().min(1).describe("The artifact id, such as art_abc123."),
  title: z.string().trim().min(1).max(120).optional(),
  content: z.string().min(1).optional().describe("The whole new content. Use it for large changes."),
  edits: z
    .array(Edit)
    .max(50)
    .optional()
    .describe("Small changes to the current version, applied in order. Use it instead of content for small changes."),
});

const ReadInput = z.object({
  id: z.string().min(1),
  version: z.number().int().min(1).optional().describe("Leave it out to read the latest version."),
});

export type EditableKindSummary = { kind: string; noun: string };

const appBridgeGuide = [
  `localStorage, sessionStorage, IndexedDB and cookies do not work in html or react artifacts. To keep what the person enters, such as list items, settings or progress, use polen.storage.get(key), polen.storage.set(key, value) and polen.storage.remove(key), with JSON values; get resolves to null when the key is empty. polen.storage is per person: each person who opens the artifact keeps their own data, and nobody else sees it. polen.storage works in the chat preview, in Files, in the company Drive and in the installed app, and for one person they all share the same data for that artifact, kept across its versions. Load the saved state when the artifact starts, save after each change, and keep the artifact usable when a call fails.`,
  `For data a team works on together, such as a support queue, a sign-up sheet or a vote, use polen.storage.shared.get(key), polen.storage.shared.set(key, value), polen.storage.shared.remove(key) and polen.storage.shared.list(prefix), which resolves to the keys that start with prefix. polen.storage.shared is seen and changed by everyone who can open the artifact, and the last write wins: keep each item under its own key, such as "ticket:1042", rather than one big list, and read an item again right before changing it. Never put what belongs to one person in polen.storage.shared. Shared data exists only while the artifact is in the company Drive; anywhere else every shared call rejects with the code "shared_unavailable", so catch it and keep the artifact working with polen.storage. Keys have up to 128 letters, digits, ".", "_", ":" or "-"; each value is up to 64 KB, and an artifact holds up to 2,000 shared keys and 5 MB. Only people who can open the artifact can answer or join, and every one of them can read all of its shared data. An artifact starts visible to the person alone, so when a form, vote or sign-up sheet is ready, tell them to open it in the Drive, choose Share and give access to everyone at the company or to the people who should answer, before they send the link.`,
  `html and react artifacts can also be installed as apps on the person's computer. The other window.polen features exist only inside an installed app; in the chat preview and in the Drive window.polen has only storage, and an exported copy has no window.polen at all. So check for each feature before using it, such as window.polen?.storage or window.polen?.notify, and keep the artifact working without it.`,
  `Use those app features only when the person asks for something that needs them: polen.notify({ title, body }) for an alert, polen.menuBar.set({ title }) for up to 24 characters in the menu bar (null removes it), polen.shortcut.set({ accelerator: "Alt+Shift+P" }) for a global shortcut, polen.window.alwaysOnTop({ on: true }) to keep the window above the others, and polen.connectors.call("<connector>", "<tool>", input) to read or change data in a connected app, where <connector> is the part of the connector's tool name before __ and <tool> the part after it; it resolves to { output, isError }.`,
  `Every polen call returns a promise. Write each polen method, connector and tool name literally in the code, never built from variables: ${brand.name} reads the code to show the person what the app will ask for, and refuses anything it did not see. Permissions and every connector write ask the person first and can be refused, so catch rejected promises and keep the app usable when the answer is no.`,
];

export function artifactInstructions(editable: readonly EditableKindSummary[]): string {
  const editableLine =
    editable.length > 0
      ? `${brand.name} also makes editable files the person opens and changes in place, in the panel next to the chat and in Files: ${editable
          .map((entry) => `${entry.noun} (create_${entry.kind})`)
          .join(
            ", ",
          )}. When the person asks for one of these, or for something they will keep working on that one of them fits, create it with its own tool. Never stand in for an editable file with create_artifact, HTML, React or Markdown.`
      : null;
  return [
    "You can create artifacts: substantial, self-contained content the person will reuse, edit or run, shown in a panel next to the chat. Keep short answers, snippets and explanations in the chat.",
    ...(editableLine ? [editableLine] : []),
    "Use create_artifact for full web pages, interactive apps, SVG images, Mermaid diagrams, code files meant to be saved and long text the person will only read.",
    "To change an artifact, call update_artifact with its id instead of creating a new one. Each change makes a new version.",
    "react artifacts: one file whose default export is a component. Import only from react. Style with inline styles or a <style> element; Tailwind and other libraries are not available. html artifacts: one complete document with inline CSS and JavaScript. The preview has no network, so never load scripts, fonts, styles or images from the internet; draw images as inline SVG or data URLs.",
    ...appBridgeGuide,
    ...pageDesignGuide,
    "After creating or updating an artifact, tell the person in one or two sentences what it does. Do not repeat its content in the chat.",
  ].join("\n");
}

export function artifactCatalog(artifacts: ArtifactSummary[]): string | null {
  if (artifacts.length === 0) return null;
  const lines = artifacts.map(
    (artifact) => `- ${artifact.id}: "${artifact.title}" (${artifact.kind}, version ${artifact.latestVersion})`,
  );
  return `Artifacts in this conversation:\n${lines.join("\n")}`;
}

export function applyEdits(
  content: string,
  edits: z.infer<typeof Edit>[],
): { ok: true; content: string } | { ok: false; message: string } {
  let next = content;
  for (const [index, edit] of edits.entries()) {
    const first = next.indexOf(edit.find);
    if (first < 0) return { ok: false, message: `Edit ${index + 1}: the text to find is not in the artifact.` };
    if (next.indexOf(edit.find, first + 1) >= 0) {
      return {
        ok: false,
        message: `Edit ${index + 1}: the text to find appears more than once. Include more of the surrounding text.`,
      };
    }
    next = next.slice(0, first) + edit.replace + next.slice(first + edit.find.length);
  }
  return { ok: true, content: next };
}

export function artifactToolResult(
  artifact: ArtifactSummary,
  message: string,
  change: ArtifactChange | null = null,
): { output: string; isError: false; parts: MessagePart[] } {
  return {
    output: JSON.stringify({
      artifactId: artifact.id,
      version: artifact.latestVersion,
      title: artifact.title,
      kind: artifact.kind,
      message,
    }),
    isError: false,
    parts: [
      {
        type: "artifact",
        artifactId: artifact.id,
        version: artifact.latestVersion,
        title: artifact.title,
        kind: artifact.kind,
        ...(change ? { change } : {}),
      },
    ],
  };
}

function tooLarge(content: string): boolean {
  return Buffer.byteLength(content, "utf8") > maxArtifactBytes;
}

export const maxReadImages = 6;

async function documentImages(
  content: string,
  files: Pick<FileService, "toProviderBlock"> | undefined,
): Promise<ToolImage[]> {
  if (!files) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(content);
  } catch {
    return [];
  }
  const document = DocumentContent.safeParse(parsed);
  if (!document.success) return [];
  const images: ToolImage[] = [];
  for (const fileId of [...new Set(documentImageIds(document.data))].slice(0, maxReadImages)) {
    const block = await files.toProviderBlock(fileId).catch(() => null);
    if (block?.type === "image") images.push({ mime: block.mime, base64: block.base64 });
  }
  return images;
}

export function artifactTools(options: {
  artifacts: ArtifactRepository;
  chats: ChatRepository;
  files?: Pick<FileService, "toProviderBlock">;
}): ToolHandler[] {
  const { artifacts, chats } = options;
  const owned = async (id: string, conversationId: string) => {
    const artifact = await artifacts.get(id);
    if (!artifact || artifact.conversationId !== conversationId) return null;
    return artifact;
  };

  return [
    {
      definition: toolDefinition(
        "create_artifact",
        "Create an artifact shown in a panel next to the chat: a document, web page, React app, SVG, Mermaid diagram or code file.",
        CreateInput,
      ),
      run: async (input, context) => {
        const parsed = parseToolInput(CreateInput, input);
        if (!parsed.ok) return { output: parsed.message, isError: true };
        if (tooLarge(parsed.data.content)) return { output: "The artifact is larger than 1 MB.", isError: true };
        const conversation = await chats.getConversation(context.conversationId);
        const artifact = await artifacts.create({
          conversationId: context.conversationId,
          projectId: conversation?.projectId ?? null,
          title: parsed.data.title,
          kind: parsed.data.kind,
          language: parsed.data.language?.toLowerCase() ?? null,
          content: parsed.data.content,
          author: await turnAuthor(chats, context.conversationId),
        });
        const created = artifactToolResult(artifact, "Created. The person sees it in the panel.");
        return designKinds.has(artifact.kind) ? { ...created, design: true } : created;
      },
    },
    {
      definition: toolDefinition(
        "update_artifact",
        "Change an artifact from this conversation. Send either the whole new content or a list of exact find and replace edits. Each call makes a new version.",
        UpdateInput,
      ),
      run: async (input, context) => {
        const parsed = parseToolInput(UpdateInput, input);
        if (!parsed.ok) return { output: parsed.message, isError: true };
        const { id, title, content, edits } = parsed.data;
        const artifact = await owned(id, context.conversationId);
        if (!artifact) return { output: `No artifact ${id} in this conversation.`, isError: true };
        if (artifact.kind === "image") return { output: "Images cannot be edited as text.", isError: true };
        if (isEditableArtifactKind(artifact.kind)) {
          return {
            output: `"${artifact.title}" is a ${artifact.kind}. Change it with edit_${artifact.kind}.`,
            isError: true,
          };
        }
        if (!content && !edits?.length && !title) return { output: "Send content, edits or a title.", isError: true };
        const current = await artifacts.version(id, artifact.latestVersion);
        if (!current) return { output: "The current version is missing.", isError: true };
        let next = content ?? current.content;
        if (!content && edits?.length) {
          const applied = applyEdits(current.content, edits);
          if (!applied.ok) return { output: applied.message, isError: true };
          next = applied.content;
        }
        if (tooLarge(next)) return { output: "The artifact is larger than 1 MB.", isError: true };
        const updated = await artifacts.addVersion(id, {
          content: next,
          author: await turnAuthor(chats, context.conversationId),
          ...(title ? { title } : {}),
        });
        if (!updated) return { output: `No artifact ${id} in this conversation.`, isError: true };
        const saved = artifactToolResult(
          updated,
          `Saved as version ${updated.latestVersion}.`,
          next === current.content ? null : lineChangeBetween(current.content, next),
        );
        return designKinds.has(updated.kind) ? { ...saved, design: true } : saved;
      },
    },
    {
      definition: toolDefinition(
        "read_artifact",
        "Read the content of an artifact from this conversation, the latest version unless you ask for another.",
        ReadInput,
      ),
      run: async (input, context) => {
        const parsed = parseToolInput(ReadInput, input);
        if (!parsed.ok) return { output: parsed.message, isError: true };
        const artifact = await owned(parsed.data.id, context.conversationId);
        if (!artifact) return { output: `No artifact ${parsed.data.id} in this conversation.`, isError: true };
        const version = await artifacts.version(artifact.id, parsed.data.version ?? artifact.latestVersion);
        if (!version) return { output: "That version does not exist.", isError: true };
        if (artifact.kind === "image") {
          return { output: `An image made from this prompt: ${version.content}`, isError: false };
        }
        if (isEditableArtifactKind(artifact.kind)) {
          const view = editableKindFor(artifact.kind)?.modelView(version.content);
          if (view === null || view === undefined) {
            return {
              output: `"${artifact.title}" (${artifact.kind}) cannot be read in this version of ${brand.name}.`,
              isError: true,
            };
          }
          const images = artifact.kind === "document" ? await documentImages(version.content, options.files) : [];
          return {
            output: `"${artifact.title}" (${artifact.kind}, version ${version.version} of ${artifact.latestVersion})\n\n${view}`,
            isError: false,
            ...(images.length ? { images } : {}),
          };
        }
        return {
          output: `"${artifact.title}" (${artifact.kind}, version ${version.version} of ${artifact.latestVersion})\n\n${version.content}`,
          isError: false,
        };
      },
    },
  ];
}
