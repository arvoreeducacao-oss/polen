import { z } from "zod";
import {
  DriveAnswerRead,
  DriveAnswerStatus,
  DriveAnswerView,
  DriveId,
  DriveItemKind,
  DriveSearchResults,
  driveToolNames,
  maxDriveAnswerFind,
  maxDriveAnswerResults,
  maxImageAttachmentBytes,
  toolImage,
  toolImageNote,
  type DriveAnswerImage,
  type DriveItem,
  type ToolImage,
} from "@polen/shared";
import type { PromptContributor } from "../../chat/chat-service.ts";
import type { ToolHandler } from "../../chat/turn-runner.ts";
import { parseToolInput, toolDefinition } from "../work/tool-schema.ts";
import type { DriveClient, DriveFailureCode } from "./client.ts";
import { brand } from "@polen/shared/brand";

const enabledTtlMs = 60_000;
const failedTtlMs = 15_000;

export const driveAnswerInstructions =
  "This person's company Drive is available through drive_search and drive_read. Use them when the company's chats, artifacts, projects or files may hold the answer. They only ever return items this person can open. Read an item before relying on it, never claim an item says something you did not read, and name each Drive item you used so the person can open it. When the person points to a dashboard or tracker, its numbers and rules are the answer: read them from the item's code with view source, using find to jump to the part you need. If you cannot read them, say so first and ask before computing your own; if you compute, apply every rule the item states.";

const SearchInput = z.object({
  query: z.string().trim().min(1).max(300).describe("Words to look for in titles and contents."),
  kind: DriveItemKind.optional().describe("Only items of this kind."),
});

const ReadInput = z.object({
  itemId: DriveId.describe("The id written after drive: in a drive_search result."),
  offset: z.number().int().min(0).optional().describe("Character to start from, for long items."),
  view: DriveAnswerView.optional().describe(
    "text (default) reads what a person sees. source reads an artifact's or file's full code, with the data and rules a dashboard keeps there.",
  ),
  find: z
    .string()
    .trim()
    .min(1)
    .max(maxDriveAnswerFind)
    .optional()
    .describe(
      "A name or word to jump to, such as a school or a field. Returns only the passages around it, each with its offset. Cheaper than reading the whole item.",
    ),
});

function failureText(error: DriveFailureCode): string {
  if (error === "ai_reading_off") return "The company has turned off AI access to the Drive.";
  if (error === "not_found") return "That item does not exist, or this person cannot open it.";
  if (error === "device_revoked" || error === "signed_out")
    return `This ${brand.name} is no longer connected to the company Drive.`;
  if (error === "unreachable" || error === "unavailable") return "The Drive cannot be reached right now.";
  return "The Drive refused the request.";
}

async function readImage(
  client: DriveClient,
  itemId: string,
  image: DriveAnswerImage,
): Promise<{ image: ToolImage; note: string } | { note: string }> {
  if (image.size > maxImageAttachmentBytes) return { note: toolImageNote("too_large") };
  const loaded = await client.bytes(`/answers/items/${itemId}/image`, maxImageAttachmentBytes);
  if (!loaded.ok) return { note: "[The image itself could not be loaded from the Drive.]" };
  const shown = toolImage(Buffer.from(loaded.data.bytes).toString("base64"));
  if (typeof shown === "string") return { note: toolImageNote(shown) };
  return { image: shown, note: "[The image itself is attached to this result.]" };
}

function itemPath(item: DriveItem): string {
  return item.kind === "folder" ? `/drive/f/${item.id}` : `/drive/i/${item.id}`;
}

function place(path: readonly string[]): string {
  return path.length > 0 ? path.join(" / ") : "the top level";
}

export function driveAnswerTools(client: DriveClient): ToolHandler[] {
  return [
    {
      definition: toolDefinition(
        driveToolNames.search,
        "Search the company Drive for chats, artifacts, projects, files and folders this person can open. Returns each item's title, id, where it is, its link and a short excerpt. When you tell the person about an item, write it as [Title](link) so they open it with one click.",
        SearchInput,
      ),
      run: async (input) => {
        const parsed = parseToolInput(SearchInput, input);
        if (!parsed.ok) return { output: parsed.message, isError: true };
        const params = new URLSearchParams({ q: parsed.data.query, limit: String(maxDriveAnswerResults) });
        if (parsed.data.kind) params.set("kind", parsed.data.kind);
        const result = await client.request("GET", `/answers/search?${params.toString()}`, DriveSearchResults);
        if (!result.ok) return { output: failureText(result.error), isError: true };
        if (result.data.results.length === 0) return { output: "Nothing in the Drive matches.", isError: false };
        const lines = result.data.results.map(({ item, path, snippet }, index) =>
          [
            `${index + 1}. ${item.title} (${item.kind}, drive:${item.id})`,
            `   In ${place(path)}, owned by ${item.teamFolder ? "the company" : (item.ownerName ?? "a colleague")}, updated ${item.updatedAt.slice(0, 10)}. Link: ${itemPath(item)}`,
            ...(snippet ? [`   ${snippet}`] : []),
          ].join("\n"),
        );
        return { output: lines.join("\n"), isError: false };
      },
    },
    {
      definition: toolDefinition(
        driveToolNames.read,
        "Read one item of the company Drive this person can open: a chat's messages, an artifact's or file's text, a project's instructions, or what a folder holds. An image file comes back as the image itself, so you can look at it. Long items come in parts; ask again with the offset the answer gives.",
        ReadInput,
      ),
      run: async (input) => {
        const parsed = parseToolInput(ReadInput, input);
        if (!parsed.ok) return { output: parsed.message, isError: true };
        const offset = parsed.data.offset ?? 0;
        const params = new URLSearchParams();
        if (offset > 0) params.set("offset", String(offset));
        if (parsed.data.view === "source") params.set("view", "source");
        if (parsed.data.find) params.set("find", parsed.data.find);
        const query = params.toString();
        const result = await client.request(
          "GET",
          `/answers/items/${parsed.data.itemId}${query ? `?${query}` : ""}`,
          DriveAnswerRead,
        );
        if (!result.ok) return { output: failureText(result.error), isError: true };
        const { item, path, text, total } = result.data;
        const view = result.data.view ?? "text";
        const end = result.data.offset + text.length;
        const header = `${item.title} (${item.kind}, drive:${item.id}), in ${place(path)}, version ${item.currentVersion}${view === "source" ? ", full code" : ""}. Link: ${itemPath(item)}`;
        const hidden = result.data.sourceTotal
          ? `\n\n[This text leaves out ${result.data.sourceTotal - total > 0 ? `${result.data.sourceTotal - total} characters of ` : ""}code and data, such as the numbers a dashboard shows. Read it with view "source", and use find to jump to the part you need.]`
          : "";
        const matches = result.data.matches;
        const more =
          matches != null
            ? `\n\n[${matches === 0 ? "No match" : `${matches} match${matches === 1 ? "" : "es"}`} in ${total} characters. Read with the same view from an offset shown above for more around a passage.]`
            : end < total
              ? `\n\n[Continues. Read again with offset ${end} for the rest, or use find to jump to a part.]`
              : "\n\n[End of item.]";
        const image =
          result.data.offset === 0 && matches == null && result.data.image
            ? await readImage(client, item.id, result.data.image)
            : null;
        return {
          output: `${header}\n\n${text}${image ? `\n\n${image.note}` : ""}${hidden}${more}`,
          isError: false,
          ...(image && "image" in image ? { images: [image.image] } : {}),
          parts: result.data.offset === 0 ? [{ type: "source", url: itemPath(item), title: item.title }] : [],
        };
      },
    },
  ];
}

export function driveAnswers(client: DriveClient | null, now: () => number = Date.now): PromptContributor {
  let known: { until: number; enabled: boolean } | null = null;
  const enabled = async (): Promise<boolean> => {
    if (!client) return false;
    if (known && now() < known.until) return known.enabled;
    const status = await client.request("GET", "/answers/status", DriveAnswerStatus);
    known = status.ok
      ? { until: now() + enabledTtlMs, enabled: status.data.enabled }
      : { until: now() + failedTtlMs, enabled: false };
    return known.enabled;
  };
  return async () => {
    if (!client || !(await enabled())) return { instructions: [], tools: [] };
    return { instructions: [driveAnswerInstructions], tools: driveAnswerTools(client) };
  };
}
