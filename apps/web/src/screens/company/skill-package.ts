import { zipSync, type Zippable } from "fflate";
import { maxArchiveBytes, maxCompanySkillBytes, maxSkillBytes, maxSkillFiles } from "@polen/shared";

export type SkillPackageProblem =
  "too_large" | "unreadable" | "no_skill" | "many_skills" | "bad_frontmatter" | "has_scripts" | "too_long";

export type PickedSkillPackage =
  | { ok: true; archive: Blob; name: string; description: string; files: number; bytes: number }
  | { ok: false; problem: SkillPackageProblem };

export type PickedFile = { path: string; size: number; read: () => Promise<Uint8Array> };

const refused = (problem: SkillPackageProblem): PickedSkillPackage => ({ ok: false, problem });

export async function inspectSkillPackage(
  entries: Map<string, Uint8Array>,
  fallbackName: string,
): Promise<PickedSkillPackage> {
  const rules = await import("@polen/shared/skill-package");
  const found = rules.findSkills(entries, fallbackName);
  const only = found[0];
  if (!only) return refused("no_skill");
  if (found.length > 1) return refused("many_skills");
  if ("problem" in only.result) return refused(only.result.problem);
  const { name, description, files } = only.result;
  if ([...files.keys()].some(rules.isScript)) return refused("has_scripts");
  const markdown = files.get(rules.skillFileName);
  const parsed = markdown ? rules.parseSkillMarkdown(new TextDecoder().decode(markdown)) : null;
  if (!parsed) return refused("bad_frontmatter");
  if (new TextEncoder().encode(parsed.body).byteLength > maxCompanySkillBytes) return refused("too_long");
  const zippable: Zippable = {};
  let bytes = 0;
  for (const [path, data] of files) {
    zippable[path] = data;
    if (path !== rules.skillFileName) bytes += data.byteLength;
  }
  const archive = new Blob([new Uint8Array(zipSync(zippable))], { type: "application/zip" });
  return { ok: true, archive, name, description, files: files.size - 1, bytes };
}

export async function readPickedZip(file: File): Promise<PickedSkillPackage> {
  if (file.size > maxArchiveBytes) return refused("too_large");
  const rules = await import("@polen/shared/skill-package");
  const archive = rules.readSkillArchive(new Uint8Array(await file.arrayBuffer()));
  if (!archive.ok) return refused(archive.problem);
  return inspectSkillPackage(archive.files, file.name.replace(/\.(zip|skill)$/i, ""));
}

export async function readPickedFolder(files: readonly PickedFile[]): Promise<PickedSkillPackage> {
  const rules = await import("@polen/shared/skill-package");
  const kept = files.flatMap((file) => {
    const path = rules.safeRelativePath(file.path);
    return path ? [{ path, file }] : [];
  });
  const total = kept.reduce((sum, entry) => sum + entry.file.size, 0);
  if (kept.length > maxSkillFiles * 5 || total > maxSkillBytes * 5) return refused("too_large");
  const entries = new Map<string, Uint8Array>();
  for (const { path, file } of kept) entries.set(path, await file.read());
  const top = kept[0]?.path.split("/")[0] ?? "skill";
  return inspectSkillPackage(entries, top);
}

export function pickedFiles(list: FileList | null): PickedFile[] {
  return [...(list ?? [])].map((file) => ({
    path: file.webkitRelativePath || file.name,
    size: file.size,
    read: async () => new Uint8Array(await file.arrayBuffer()),
  }));
}
