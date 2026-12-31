import { projectSpreadsheetCellLimit, spreadsheetFileText } from "../../../files/spreadsheet-text.ts";
import { maxInflatedDocumentBytes, zipInflatesWithin } from "../../../files/zip-limits.ts";

export const textExtensions =
  /\.(txt|md|markdown|csv|tsv|json|jsonl|yaml|yml|xml|html|htm|css|js|jsx|ts|tsx|py|rb|go|rs|java|kt|swift|c|h|cpp|cs|php|sql|sh|toml|ini|log|tex|rst|org)$/i;
const docxMime = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
export const maxProjectTextChars = 2_000_000;

export type ExtractedText = { text: string; pages: number | null } | null;

export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

export async function extractText(file: { name: string; mime: string }, bytes: Uint8Array): Promise<ExtractedText> {
  const name = file.name.toLowerCase();
  if (file.mime === "application/pdf" || name.endsWith(".pdf")) {
    const { extractText: readPdf, getDocumentProxy } = await import("unpdf");
    const document = await getDocumentProxy(new Uint8Array(bytes));
    const result = await readPdf(document, { mergePages: true });
    return { text: clipProjectText(result.text), pages: result.totalPages };
  }
  if (file.mime === docxMime || name.endsWith(".docx")) {
    if (!zipInflatesWithin(bytes, maxInflatedDocumentBytes)) return null;
    const mammoth = (await import("mammoth")).default;
    const result = await mammoth.extractRawText({ buffer: Buffer.from(bytes) });
    return { text: clipProjectText(result.value), pages: null };
  }
  const spreadsheet = spreadsheetFileText(file, bytes, { cellLimit: projectSpreadsheetCellLimit });
  if (spreadsheet) return { text: clipProjectText(spreadsheet), pages: null };
  if (file.mime.startsWith("text/") || file.mime === "application/json" || textExtensions.test(name)) {
    return { text: clipProjectText(new TextDecoder("utf-8", { fatal: false }).decode(bytes)), pages: null };
  }
  return null;
}

export function clipProjectText(text: string): string {
  const normalized = text.replace(/\r\n/g, "\n").replaceAll(String.fromCharCode(0), "");
  return normalized.length > maxProjectTextChars ? normalized.slice(0, maxProjectTextChars) : normalized;
}
