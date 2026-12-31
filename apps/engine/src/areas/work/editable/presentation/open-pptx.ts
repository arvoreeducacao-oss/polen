import {
  DeckError,
  deckElementBaseZ,
  deckSchemaVersion,
  polenFileIdPattern,
  newDeckElementId,
  newDeckSlideId,
  presentationSpec,
  validateDeck,
  type Deck,
  type DeckFrame,
} from "@polen/shared";
import { z } from "zod";
import type { ToolHandler } from "../../../../chat/turn-runner.ts";
import { parseToolInput, toolDefinition } from "../../tool-schema.ts";
import { createEditableArtifact, type EditableToolDeps } from "../kind-module.ts";
import {
  PptxImportError,
  importPptx,
  type ImportedElement,
  type PptxImport,
  type PptxImportFailure,
} from "./pptx-import.ts";
import { brand } from "@polen/shared/brand";

export const openPresentationToolName = "open_presentation";

const OpenInput = z.object({
  fileId: z
    .string()
    .regex(polenFileIdPattern)
    .describe("The file id of a PowerPoint (.pptx) the person attached in this conversation."),
  title: z
    .string()
    .trim()
    .min(1)
    .max(120)
    .optional()
    .describe("A title for the new presentation. Leave it out to keep the file's own title."),
});

function failure(output: string): { output: string; isError: true } {
  return { output, isError: true };
}

const failureMessages: Record<PptxImportFailure, (name: string) => string> = {
  unreadable: (name) => `${name} could not be read as a PowerPoint file. It may be damaged or another kind of file.`,
  encrypted: (name) =>
    `${name} is protected with a password. Ask the person to remove the password in PowerPoint (File, Info, Protect presentation), save a copy and attach it again.`,
  legacy: (name) =>
    `${name} is an old PowerPoint file (.ppt). Ask the person to open it in PowerPoint, save it as .pptx and attach it again.`,
  too_large: (name) => `${name} is too large to open here.`,
  empty: (name) => `${name} has no slides.`,
};

function clamp(value: number, low: number, high: number): number {
  return Math.min(high, Math.max(low, value));
}

function safeFrame(frame: DeckFrame): DeckFrame {
  return {
    x: clamp(frame.x, -1280, 2560),
    y: clamp(frame.y, -720, 1440),
    w: clamp(frame.w, 4, 2560),
    h: clamp(frame.h, 4, 1440),
  };
}

function storedElement(element: ImportedElement, at: number, fileIds: Map<string, string>): object | null {
  const { mediaKey, alt, ...rest } = element;
  const base = {
    ...rest,
    id: newDeckElementId(),
    z: deckElementBaseZ + at,
    frame: safeFrame(element.frame),
    ...(rest.strokeWidth !== undefined ? { strokeWidth: clamp(rest.strokeWidth, 0, 24) } : {}),
  };
  if (element.kind !== "image") return base;
  const fileId = mediaKey ? fileIds.get(mediaKey) : undefined;
  return fileId ? { ...base, image: { fileId, alt: alt ?? "", fit: "cover" } } : null;
}

export function importSummary(imported: PptxImport, name: string): string {
  const lines = [
    `Opened ${name} as a presentation with ${imported.slides.length} ${imported.slides.length === 1 ? "slide" : "slides"}. Every slide uses the free layout, with its pieces where they were. The original file is unchanged.`,
  ];
  const pictures = imported.kept.filter((item) => item.as === "picture");
  const placeholders = imported.kept.filter((item) => item.as === "placeholder");
  if (pictures.length > 0) {
    lines.push(
      `Kept as pictures, so they look the same but cannot be edited as pieces: ${pictures.map((item) => `${item.name} (slide ${item.slide})`).join("; ")}.`,
    );
  }
  if (placeholders.length > 0) {
    lines.push(
      `Could not be converted and became gray boxes with their name: ${placeholders.map((item) => `${item.name} (slide ${item.slide})`).join("; ")}.`,
    );
  }
  if (imported.dropped.slides > 0) lines.push(`Left out ${imported.dropped.slides} slides past the limit of 100.`);
  if (imported.dropped.elements > 0)
    lines.push(`Left out ${imported.dropped.elements} small pieces past 40 per slide.`);
  lines.push("Tell the person what was kept as pictures, if anything, and offer to rebuild those parts.");
  return lines.join(" ");
}

export function openPresentationTool(deps: EditableToolDeps): ToolHandler {
  const { chats, files } = deps;
  return {
    definition: toolDefinition(
      openPresentationToolName,
      "Open a PowerPoint (.pptx) the person attached in this conversation as a new presentation they can edit in the panel. The original file stays as it was.",
      OpenInput,
    ),
    run: async (input, context) => {
      const parsed = parseToolInput(OpenInput, input);
      if (!parsed.ok) return failure(parsed.message);
      const { fileId } = parsed.data;
      const messages = await chats.listMessages(context.conversationId);
      const attached = messages.some((message) =>
        message.parts.some((part) => part.type === "attachment" && part.fileId === fileId),
      );
      if (!attached) return failure(`${fileId} is not a file attached in this conversation.`);
      const loaded = await files.read(fileId);
      if (!loaded) return failure(`That file is no longer stored in ${brand.name}.`);
      let imported: PptxImport;
      try {
        imported = importPptx(new Uint8Array(loaded.bytes), loaded.file.name);
      } catch (error) {
        if (error instanceof PptxImportError) return failure(failureMessages[error.reason](loaded.file.name));
        throw error;
      }
      const fileIds = new Map<string, string>();
      for (const media of imported.media) {
        const saved = await files.save({
          name: media.name,
          mime: media.mime,
          bytes: media.bytes,
          conversationId: context.conversationId,
        });
        fileIds.set(media.key, saved.id);
      }
      let deck: Deck;
      try {
        deck = validateDeck({
          schemaVersion: deckSchemaVersion,
          theme: imported.dark ? "graphite" : "moss",
          footer: "",
          slides: imported.slides.map((slide) => ({
            id: newDeckSlideId(),
            layout: "free",
            ...(slide.background ? { background: slide.background } : {}),
            notes: slide.notes,
            transition: slide.transition,
            elements: slide.elements.flatMap((element, at) => {
              const stored = storedElement(element, at, fileIds);
              return stored ? [stored] : [];
            }),
          })),
        });
      } catch (error) {
        if (error instanceof DeckError) return failure(`${loaded.file.name} could not be opened: ${error.message}`);
        throw error;
      }
      return createEditableArtifact(
        deps,
        { spec: presentationSpec, noun: "presentation" },
        {
          conversationId: context.conversationId,
          title: (parsed.data.title ?? imported.title).slice(0, 120),
          content: deck,
          note: importSummary(imported, loaded.file.name),
        },
      );
    },
  };
}
