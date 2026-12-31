import { z } from "zod";

export const videoDataLimits = { tables: 6, rows: 25_000, columns: 20, value: 200, text: 1_500_000 } as const;

export const VideoTableName = z.string().regex(/^[a-z][A-Za-z0-9]{0,39}$/);

export const VideoTable = z.object({
  name: VideoTableName,
  file: z.string().max(300),
  columns: z.array(z.string().max(videoDataLimits.value)).min(1).max(videoDataLimits.columns),
  count: z.number().int().min(1).max(videoDataLimits.rows),
  rows: z.string().max(videoDataLimits.text),
});
export type VideoTable = z.infer<typeof VideoTable>;

export type VideoTableValue = string | number | null;

export class VideoDataError extends Error {
  override name = "VideoDataError";
}

const plainNumber = /^-?(0|[1-9][0-9]*)(\.[0-9]+)?$/;

function valueOf(value: VideoTableValue | undefined): VideoTableValue {
  if (value === undefined || value === null || typeof value === "number") return value ?? null;
  const text = value.trim();
  if (text === "") return null;
  return plainNumber.test(text) && text.length < 16 ? Number(text) : text.slice(0, videoDataLimits.value);
}

function headersOf(row: readonly (VideoTableValue | undefined)[]): string[] {
  const taken = new Set<string>();
  return row.map((cell, index) => {
    const named = String(cell ?? "")
      .trim()
      .slice(0, videoDataLimits.value);
    let header = named || `column_${index + 1}`;
    for (let more = index + 1; taken.has(header); more += 1) header = `${named || "column"}_${more}`;
    taken.add(header);
    return header;
  });
}

export function videoTable(
  { name, file, columns }: { name: string; file: string; columns?: readonly string[] | undefined },
  cells: readonly (readonly (VideoTableValue | undefined)[])[],
): VideoTable {
  const filled = cells.filter((row) => row.some((cell) => valueOf(cell) !== null));
  const [first, ...body] = filled;
  if (!first || body.length === 0) throw new VideoDataError(`${file} has no rows under its header.`);
  const headers = headersOf(first);
  const kept = columns?.length ? columns : headers;
  const places = kept.map((column) => {
    const place = headers.indexOf(column.trim());
    if (place < 0) {
      throw new VideoDataError(`${file} has no column ${JSON.stringify(column)}. It has: ${headers.join(", ")}.`);
    }
    return place;
  });
  if (places.length > videoDataLimits.columns) {
    throw new VideoDataError(
      `${file} has ${places.length} columns. Choose up to ${videoDataLimits.columns} with columns: ${headers.join(", ")}.`,
    );
  }
  if (body.length > videoDataLimits.rows) {
    throw new VideoDataError(
      `${file} has ${body.length} rows, and a video reads up to ${videoDataLimits.rows}. Write a smaller file with your analysis first.`,
    );
  }
  const rows = JSON.stringify(body.map((row) => places.map((place) => valueOf(row[place]))));
  if (rows.length > videoDataLimits.text) {
    throw new VideoDataError(`${file} is too large for a video. Keep only the columns the film uses, with columns.`);
  }
  return { name, file, columns: places.map((place) => headers[place] ?? ""), count: body.length, rows };
}

export function videoDataSource(tables: readonly Pick<VideoTable, "name" | "columns" | "rows">[]): string {
  const packed = tables.map(({ name, columns, rows }) => [name, columns, rows]);
  return `const data = Object.fromEntries(${JSON.stringify(packed)}.map(([name, columns, rows]) => [
  name,
  JSON.parse(rows).map((row) => Object.fromEntries(columns.map((column, at) => [column, row[at]]))),
]));`;
}

function firstRows(rows: string): string {
  try {
    const parsed: unknown = JSON.parse(rows);
    return Array.isArray(parsed) ? JSON.stringify(parsed.slice(0, 2)).slice(0, 600) : "";
  } catch {
    return "";
  }
}

export function videoDataView({ name, file, columns, count, rows }: VideoTable): string {
  return `data.${name}: ${count} rows from ${file}, columns ${columns.join(", ")}. The first ones: ${firstRows(rows)}`;
}
