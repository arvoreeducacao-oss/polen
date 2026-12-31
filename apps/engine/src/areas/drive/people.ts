import { z } from "zod";
import { DrivePrincipalSummary } from "@polen/shared";
import type { DriveClient } from "./client.ts";

const DirectoryAnswer = z.object({ results: z.array(DrivePrincipalSummary) });

const maxDirectoryQuery = 100;

export type FoundPerson = { personId: string; name: string };

export function drivePersonFinder(client: () => DriveClient | null): (name: string) => Promise<FoundPerson | null> {
  return async (name) => {
    const wanted = name.trim();
    const drive = client();
    if (!wanted || !drive) return null;
    const answer = await drive.request(
      "GET",
      `/directory?q=${encodeURIComponent(wanted.slice(0, maxDirectoryQuery))}`,
      DirectoryAnswer,
    );
    if (!answer.ok) return null;
    const lowered = wanted.toLowerCase();
    const people = answer.data.results.filter((result) => result.principal.kind === "person" && !result.agent);
    const exact = people.filter(
      (person) => person.name.toLowerCase() === lowered || person.email?.toLowerCase() === lowered,
    );
    const [only, ...others] = exact.length > 0 ? exact : people;
    if (!only || others.length > 0) return null;
    return { personId: only.principal.id, name: only.name };
  };
}
