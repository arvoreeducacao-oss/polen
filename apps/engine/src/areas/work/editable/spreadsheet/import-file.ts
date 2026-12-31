import { z } from "zod";
import { importSpreadsheetToolName, type AttachmentPart } from "@polen/shared";
import { spreadsheetSpec } from "@polen/shared/spreadsheet";
import { maxImportedBytes, maxImportedCells, type ImportResult } from "@polen/shared/spreadsheet/office-files";
import type { ToolHandler } from "../../../../chat/turn-runner.ts";
import { conversationFiles } from "../../../../files/conversation-files.ts";
import { createEditableArtifact, type EditableToolDeps } from "../kind-module.ts";
import { parseToolInput, toolDefinition } from "../../tool-schema.ts";
import { isSpreadsheetFile, spreadsheetFromFile, spreadsheetTitle } from "./from-file.ts";
import { formulaErrorCells, maxReportedFormulas } from "./formula-errors.ts";
import { brand } from "@polen/shared/brand";

const ImportInput = z.object({
  file: z
    .string()
    .trim()
    .min(1)
    .max(200)
    .describe(
      "The name of a file attached to this conversation, by the person or saved from a connector, such as pipeline.xlsx or leads.csv.",
    ),
  title: z.string().trim().min(1).max(120).optional().describe("Leave it out to use the file's name."),
});

const failure = (output: string) => ({ output, isError: true });

function sameText(name: string): string {
  return name.normalize("NFC");
}

function looseText(name: string): string {
  return sameText(name).trim().toLowerCase();
}

function pickAttachment(attachments: AttachmentPart[], name: string): AttachmentPart | null {
  const exact = attachments.filter((file) => sameText(file.name) === sameText(name));
  if (exact.length > 0) return exact[exact.length - 1]!;
  const loose = attachments.filter((file) => looseText(file.name) === looseText(name));
  return loose[loose.length - 1] ?? null;
}

const importFailures: Record<Exclude<ImportResult, { ok: true }>["reason"], (name: string) => string> = {
  unreadable: (name) => `${name} could not be read as a spreadsheet. It may be damaged or protected with a password.`,
  too_large: (name) =>
    `${name} is too large to open as a spreadsheet: the limit is 10 MB and ${maxImportedCells.toLocaleString("en-US")} cells.`,
  empty: (name) => `${name} has no cells with content.`,
};

function errorNote(cells: string[]): string {
  if (cells.length === 0) return "";
  const shown = cells.slice(0, maxReportedFormulas).join("; ");
  const more = cells.length > maxReportedFormulas ? ` and ${cells.length - maxReportedFormulas} more` : "";
  return ` These formulas give an error in ${brand.name}: ${shown}${more}. Tell the person before changing them.`;
}

export function importSpreadsheetTool(deps: EditableToolDeps): ToolHandler {
  return {
    definition: toolDefinition(
      importSpreadsheetToolName,
      "Open an Excel (.xlsx, .xls, .ods) or CSV file attached to this conversation, by the person or saved from a connector, as a spreadsheet they can edit in the panel next to the chat. The attached file stays as it was. A file that lives in a connector, such as Google Drive, is not attached until you download it with that connector's download tool (for Google Drive, download_file_content): the download saves it to the conversation, then open it here by its name.",
      ImportInput,
    ),
    run: async (input, context) => {
      const parsed = parseToolInput(ImportInput, input);
      if (!parsed.ok) return failure(parsed.message);
      const attachments = await conversationFiles(deps.chats, context.conversationId);
      const file = pickAttachment(attachments, parsed.data.file);
      if (!file) {
        const names = [...new Set(attachments.map((attachment) => attachment.name))];
        const listed = names.length > 0 ? ` Attached files: ${names.join(", ")}.` : " No files are attached.";
        return failure(
          `No attached file named ${parsed.data.file} in this conversation.${listed} If the file is in a connector such as Google Drive, download it first with that connector's download tool, then open it here by the name the download gives.`,
        );
      }
      if (!isSpreadsheetFile(file)) return failure(`${file.name} is not an Excel or CSV file.`);
      if (file.size > maxImportedBytes) return failure(importFailures.too_large(file.name));
      const loaded = await deps.files.read(file.fileId);
      if (!loaded)
        return failure(`${file.name} is no longer stored in ${brand.name}. Ask the person to attach it again.`);
      const evaluated = await spreadsheetFromFile(file, loaded.bytes);
      if (!evaluated.ok)
        return failure(
          evaluated.reason === "not_a_spreadsheet"
            ? `${file.name} is not an Excel or CSV file.`
            : importFailures[evaluated.reason](file.name),
        );
      const sheets = evaluated.workbook.sheets.map((sheet) => sheet.name).join(", ");
      return createEditableArtifact(
        deps,
        { spec: spreadsheetSpec, noun: "spreadsheet" },
        {
          conversationId: context.conversationId,
          title: parsed.data.title ?? spreadsheetTitle(file.name),
          content: evaluated.workbook,
          note: `Opened ${file.name} as a spreadsheet the person can edit. Sheets: ${sheets}. Read it with read_spreadsheet before you change it.${errorNote(formulaErrorCells(evaluated.workbook))}`,
        },
      );
    },
  };
}
