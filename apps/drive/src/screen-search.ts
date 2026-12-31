import { z } from "zod";
import type { Sql } from "@polen/service";
import type { DriveCaller } from "./auth.ts";
import type { BlobStore } from "./blob-store.ts";
import { DriveFailure } from "./items.ts";
import { openFile } from "./screens.ts";

export type ScreenMatch = {
  screen: string;
  number: number;
  name: string;
  section: string;
  route: string | null;
  version: number;
  official: boolean;
  score: number;
  pieces: string[];
  text: string;
};

type Indexed = { pieces: string[]; body: string };

const maxIndexed = 5_000;
const indexed = new Map<string, Indexed>();

const SectionList = z.array(z.object({ key: z.string(), name: z.string() }));

const SearchRow = z.object({
  key: z.string(),
  number: z.coerce.number().int(),
  name: z.string(),
  section: z.string(),
  route: z.string().nullable(),
  official_version: z.coerce.number().int().nullable(),
  version: z.coerce.number().int(),
  html_sha256: z.string(),
});

export function textOf(html: string): string {
  return html
    .replace(/<(script|style|svg)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&[a-z]+;|&#\d+;/gi, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 6000);
}

export function wordsOf(text: string): Set<string> {
  return new Set(
    text
      .normalize("NFD")
      .replace(/[̀-ͯ]/g, "")
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((word) => word.length > 1),
  );
}

async function indexOf(store: BlobStore, sha256: string): Promise<Indexed> {
  const known = indexed.get(sha256);
  if (known) return known;
  const blob = await store.get(sha256);
  const html = blob ? await new Response(blob.body).text() : "";
  const entry = {
    pieces: [...new Set([...html.matchAll(/data-el=["']([^"']+)["']/g)].map((match) => match[1] ?? ""))].filter(
      Boolean,
    ),
    body: textOf(html),
  };
  if (indexed.size >= maxIndexed) indexed.delete(indexed.keys().next().value ?? "");
  indexed.set(sha256, entry);
  return entry;
}

export async function searchScreens(
  sql: Sql,
  store: BlobStore,
  caller: DriveCaller,
  itemId: string,
  input: { query?: string | undefined; like?: string | undefined; limit?: number | undefined },
): Promise<ScreenMatch[]> {
  const { fileId } = await openFile(sql, caller, itemId, "read");
  const rows = (
    await sql.query(
      `SELECT s.key, s.number, s.name, s.section, s.route, s.official_version, v.number AS version, v.html_sha256
       FROM screens s
       JOIN screen_versions v ON v.screen_id = s.id AND v.number = COALESCE(s.official_version, s.latest_version)
       WHERE s.file_id = $1 AND s.archived_at IS NULL
       ORDER BY s.number`,
      [fileId],
    )
  ).rows.map((raw) => SearchRow.parse(raw));
  const sectionRows = await sql.query("SELECT sections FROM screens_files WHERE item_id = $1", [fileId]);
  const sections = SectionList.parse(sectionRows.rows[0]?.sections ?? []);
  const sectionName = (key: string) => sections.find((entry) => entry.key === key)?.name ?? key;
  const docs: { row: z.infer<typeof SearchRow>; index: Indexed; words: Set<string> }[] = [];
  for (let at = 0; at < rows.length; at += 24) {
    docs.push(
      ...(await Promise.all(
        rows.slice(at, at + 24).map(async (row) => {
          const index = await indexOf(store, row.html_sha256);
          const words = wordsOf(
            `${row.name} ${row.route ?? ""} ${sectionName(row.section)} ${index.pieces.join(" ")} ${index.body}`,
          );
          return { row, index, words };
        }),
      )),
    );
  }
  const target = input.like ? docs.find((doc) => doc.row.key === input.like) : undefined;
  if (input.like && !target) throw new DriveFailure("not_found", 404);
  const wanted = wordsOf(input.query ?? "");
  const asked = target ? new Set([...target.words].filter((word) => word.length > 3)) : wanted;
  if (asked.size === 0) throw new DriveFailure("invalid", 400);
  const frequency = new Map<string, number>();
  for (const doc of docs) for (const word of doc.words) frequency.set(word, (frequency.get(word) ?? 0) + 1);
  const weight = (word: string) => Math.log(1 + docs.length / (frequency.get(word) ?? 1));
  const limit = Math.min(20, Math.max(1, input.limit ?? 8));
  const scored = docs
    .filter((doc) => doc !== target)
    .map((doc) => {
      const title = wordsOf(`${doc.row.name} ${doc.row.route ?? ""}`);
      let score = 0;
      for (const word of asked) {
        if (doc.words.has(word)) score += weight(word) * (title.has(word) ? 3 : 1);
        else if (!target && word.length > 3 && [...doc.words].some((other) => other.startsWith(word))) {
          score += weight(word) * 0.5;
        }
      }
      return { doc, score };
    })
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);
  const snippet = (body: string) => {
    const lower = body.toLowerCase();
    const hit =
      [...asked]
        .map((word) => lower.indexOf(word))
        .filter((index) => index >= 0)
        .sort((a, b) => a - b)[0] ?? 0;
    return body.slice(Math.max(0, hit - 60), hit + 140).trim();
  };
  return scored.map(({ doc, score }) => ({
    screen: doc.row.key,
    number: doc.row.number,
    name: doc.row.name,
    section: sectionName(doc.row.section),
    route: doc.row.route,
    version: doc.row.version,
    official: doc.row.official_version !== null,
    score: Math.round(score * 10) / 10,
    pieces: doc.index.pieces.slice(0, 24),
    text: snippet(doc.index.body),
  }));
}
