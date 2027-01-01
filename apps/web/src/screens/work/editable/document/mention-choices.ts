import { useQueryClient, type QueryClient } from "@tanstack/react-query";
import { useCallback, useRef, useState } from "react";
import { driveApi, driveKeys } from "../../../drive/api.ts";
import { shortcutApi, shortcutKeys } from "../../../drive/shortcuts.ts";
import { namedFiles, recentFiles, type FileCandidate } from "./mention-files.ts";
import { mentionCandidates, type MentionCandidate } from "./mention.tsx";

export type MentionChoice = { person: MentionCandidate; file?: never } | { file: FileCandidate; person?: never };

const freshMs = 30_000;
const typingMs = 120;
const patienceMs = 250;
const maxPeopleBesideFiles = 5;

const wait = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

export function mentionChoices(people: readonly MentionCandidate[], files: readonly FileCandidate[]): MentionChoice[] {
  const shown = files.length > 0 ? people.slice(0, maxPeopleBesideFiles) : people;
  return [...shown.map((person) => ({ person })), ...files.map((file) => ({ file }))];
}

async function searchedFiles(
  client: QueryClient,
  query: string,
  here: string | null,
  selfId: string,
  stillWanted: () => boolean,
): Promise<FileCandidate[]> {
  if (!query) {
    const { recent } = await client.fetchQuery({
      queryKey: shortcutKeys.all,
      queryFn: shortcutApi.list,
      staleTime: freshMs,
    });
    return recentFiles(recent, here);
  }
  if (!client.getQueryData(driveKeys.search(query, null))) {
    await wait(typingMs);
    if (!stillWanted()) return [];
  }
  const found = await Promise.all(
    ([null, "folder"] as const).map((kind) =>
      client.fetchQuery({
        queryKey: driveKeys.search(query, kind),
        queryFn: () => driveApi.search(query, kind),
        staleTime: freshMs,
      }),
    ),
  );
  const results = new Map(found.flatMap((answer) => answer.results).map((result) => [result.item.id, result]));
  return namedFiles([...results.values()], query, here, selfId);
}

export function useMentionChoices(
  itemId: string | null,
  selfId: string | null,
  insert: (choice: MentionChoice | string) => void,
): { find: (typed: string) => Promise<MentionChoice[]>; pick: (choice: MentionChoice) => void } {
  const client = useQueryClient();
  const latest = useRef("");
  const listed = useRef<string | null>(null);
  const [late, setLate] = useState<{ query: string; files: FileCandidate[] } | null>(null);
  const find = useCallback(
    async (typed: string) => {
      const query = typed.trim();
      latest.current = query;
      const people = client.fetchQuery({
        queryKey: ["drive", "mention", itemId, selfId, query],
        queryFn: () => mentionCandidates(query, itemId, selfId),
        staleTime: freshMs,
      });
      const files = selfId
        ? searchedFiles(client, query, itemId, selfId, () => latest.current === query).catch((): FileCandidate[] => [])
        : Promise.resolve<FileCandidate[]>([]);
      const onTime = await Promise.race([files, people.then(() => wait(patienceMs)).then(() => null)]);
      if (!onTime)
        void files.then((found) => {
          if (found.length > 0 && latest.current === query) setLate({ query, files: found });
        });
      const choices = mentionChoices(await people, onTime ?? (late?.query === query ? late.files : []));
      if (latest.current === query) listed.current = query;
      return choices;
    },
    [client, itemId, selfId, late],
  );
  const pick = useCallback(
    (choice: MentionChoice) => {
      const query = latest.current;
      if (listed.current === query) return insert(choice);
      const typed = `@${query}`;
      find(query).then(
        ([first]) => insert(first ?? typed),
        () => insert(typed),
      );
    },
    [find, insert],
  );
  return { find, pick };
}
