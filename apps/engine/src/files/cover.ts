import { attachmentKind, fileCoverLimits, type FileCover } from "@polen/shared";
import { parseCsv, workbookFromXlsx } from "@polen/shared/spreadsheet/office-files";
import { cellAddress, usedRange } from "@polen/shared/spreadsheet";
import { documentText, presentationText, zipText } from "./attachment-text.ts";
import { isWorkbookFile } from "./spreadsheet-text.ts";
import { zipInflatesWithin } from "./zip-limits.ts";

const coverTextBytes = 8 * 1024;
const nothing: FileCover = { lines: [], rows: [] };

function coverLines(text: string): FileCover {
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .slice(0, fileCoverLimits.lines)
    .map((line) => line.slice(0, fileCoverLimits.lineLength));
  return { lines, rows: [] };
}

function coverRows(rows: string[][]): FileCover {
  const shown = rows
    .slice(0, fileCoverLimits.rows)
    .map((row) => row.slice(0, fileCoverLimits.columns).map((cell) => cell.slice(0, fileCoverLimits.cellLength)));
  return shown.some((row) => row.some((cell) => cell.trim())) ? { lines: [], rows: shown } : nothing;
}

function workbookCover(bytes: Uint8Array): FileCover {
  if (!zipInflatesWithin(bytes)) return nothing;
  const read = workbookFromXlsx(bytes);
  const sheet = read.ok ? read.workbook.sheets[0] : undefined;
  const range = sheet ? usedRange(sheet) : null;
  if (!sheet || !range) return nothing;
  const rows: string[][] = [];
  for (let row = 0; row < fileCoverLimits.rows; row += 1) {
    rows.push(
      Array.from({ length: fileCoverLimits.columns }, (_, column) => {
        const address = cellAddress({ row: range.start.row + row, column: range.start.column + column });
        const value = sheet.cells[address]?.value;
        if (value === undefined) return "";
        return typeof value === "number" ? String(Math.round(value * 100) / 100) : String(value);
      }),
    );
  }
  return coverRows(rows);
}

function between(text: string, start: string, end: string): string {
  const from = text.indexOf(start);
  if (from < 0) return "";
  const rest = text.slice(from + start.length);
  const to = rest.indexOf(end);
  return to < 0 ? rest : rest.slice(0, to);
}

export async function fileCover(file: { name: string; mime: string }, bytes: Uint8Array): Promise<FileCover> {
  const kind = attachmentKind({ name: file.name, type: file.mime });
  if (kind === "word") return coverLines((await documentText(file, bytes))?.text ?? "");
  if (kind === "presentation")
    return coverLines(between(presentationText(file.name, bytes) ?? "", "\nSlide 1\n", "\nSlide 2\n"));
  if (kind === "zip") {
    const listed = between(zipText(file.name, bytes) ?? "", "\nFiles:\n", "\n\n");
    return coverLines(listed.replace(/^- /gm, "").replace(/ \(\d+ bytes\)$/gm, ""));
  }
  if (isWorkbookFile(file)) return workbookCover(bytes);
  if (kind === "text") {
    const head = new TextDecoder("utf-8").decode(bytes.subarray(0, coverTextBytes));
    if (!/\.[ct]sv$/i.test(file.name)) return coverLines(head);
    return coverRows(parseCsv(head).filter((row) => row.some((cell) => cell.trim())));
  }
  return nothing;
}
