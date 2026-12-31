import { z } from "zod";
import { DocumentColumn, rowIdShape, type DocumentTable } from "@polen/shared";

const ColumnList = z.array(DocumentColumn).max(100);

export function columnsOfProp(value: unknown): DocumentTable["columns"] {
  if (typeof value !== "string" || !value) return undefined;
  try {
    const parsed = ColumnList.safeParse(JSON.parse(value));
    return parsed.success && parsed.data.length > 0 ? parsed.data : undefined;
  } catch {
    return undefined;
  }
}

export function columnsProp(columns: DocumentTable["columns"]): string {
  return columns?.length ? JSON.stringify(columns) : "";
}

export function rowIdsOfProp(value: unknown): DocumentTable["rowIds"] {
  if (typeof value !== "string" || !value) return undefined;
  const ids = value.split(",");
  return ids.every((id) => rowIdShape.test(id)) ? ids : undefined;
}

export function rowIdsProp(rowIds: DocumentTable["rowIds"]): string {
  return rowIds?.length ? rowIds.join(",") : "";
}
