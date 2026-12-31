import { z } from "zod";
import type { SkillPart } from "@polen/shared";
import type { PromptContributor } from "../../../chat/chat-service.ts";
import type { ToolHandler } from "../../../chat/turn-runner.ts";
import { isScript, isTextFile } from "@polen/shared/skill-package";
import type { CompanySkill, CompanySkills } from "./company.ts";
import { placeImageHint, skillImageMime, type ReadyImage, type SkillImageFiles } from "./images.ts";
import type { SkillRow, SkillStore } from "./store.ts";
import { brand } from "@polen/shared/brand";

const maxIndexed = 100;
const maxOpeningChars = 300;
const maxFileChars = 200_000;

const LoadInput = z.object({ name: z.string().min(1).max(100) });
const ReadInput = z.object({ name: z.string().min(1).max(100), path: z.string().min(1).max(500) });

function escapeText(value: string): string {
  return value.replace(/[<>&]/g, (character) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;" })[character] ?? character);
}

type IndexedSkill = Pick<SkillRow, "name" | "description">;

export function skillIndex(rows: IndexedSkill[], companyName: string | null = null): string {
  const lines = rows.map(
    (row) => `<skill name="${escapeText(row.name)}">${escapeText(row.description.slice(0, 600))}</skill>`,
  );
  return [
    "Skills are instructions the person installed for specific kinds of work. Each one below has a name and says when to use it:",
    `<skills>\n${lines.join("\n")}\n</skills>`,
    ...(companyName
      ? [
          `${escapeText(companyName)}, the person's company, set some of these skills for everyone. Load them like any other skill, whenever the request falls in their subject.`,
        ]
      : []),
    `When a request matches a skill, call load_skill with its name before you answer, then follow it. Read the skill's other files with read_skill_file only when the skill points to them. ${brand.name} never runs a skill's scripts: when a step needs one, show the person the command and what it does instead.`,
  ].join("\n");
}

const maxListedFiles = 100;

export function skillFileList(paths: string[], ready: ReadyImage[] = []): string {
  if (paths.length === 0) return "";
  const scripts = paths.filter(isScript);
  const readyPaths = new Set(ready.map((image) => image.path));
  const unread = paths.filter((path) => skillImageMime(path) !== null && !readyPaths.has(path));
  return [
    `<skill_files>\n${paths.slice(0, maxListedFiles).map(escapeText).join("\n")}\n</skill_files>`,
    ...(ready.length > 0
      ? [
          `<skill_images>\n${ready.map((image) => `${escapeText(image.path)}: ${image.fileId}`).join("\n")}\n</skill_images>`,
          `These images are stored already. Place one by its file id, without reading it first: ${placeImageHint("file_…")}.`,
        ]
      : []),
    ...(unread.length > 0
      ? ["Read an image with read_skill_file to get a file id you can place in a document, deck or design."]
      : []),
    ...(scripts.length > 0
      ? [`The scripts in this skill are for the person to run; ${brand.name} does not run them.`]
      : []),
  ].join("\n");
}

type Source = { kind: "company"; name: string; skill: CompanySkill } | { kind: "own"; name: string; row: SkillRow };

function companyPart(skill: Pick<CompanySkill, "id" | "name">): SkillPart {
  return { type: "skill", skillId: skill.id, name: skill.name, source: "company" };
}

function ownPart(row: Pick<SkillRow, "id" | "name">): SkillPart {
  return { type: "skill", skillId: row.id, name: row.name, source: "own" };
}

function sourcePart(found: Source): SkillPart {
  return found.kind === "company" ? companyPart(found.skill) : ownPart(found.row);
}

export function skillContributor(
  store: SkillStore,
  company?: CompanySkills,
  images?: SkillImageFiles,
): PromptContributor {
  const ownAllowed = async () => (company ? (await company.view()).ownSkills : true);
  const companySkill = async (name: string): Promise<CompanySkill | null> => {
    if (!company) return null;
    const wanted = name.trim().toLowerCase();
    const view = await company.view();
    const usable = [...view.always, ...view.optional.filter((skill) => skill.on)];
    return usable.find((skill) => skill.name.toLowerCase() === wanted) ?? null;
  };
  const find = async (name: string) => {
    if (!(await ownAllowed())) return null;
    const row = await store.byName(name.trim().toLowerCase());
    return row && row.enabled ? row : null;
  };
  const source = async (name: string): Promise<Source | null> => {
    const fromCompany = await companySkill(name);
    if (fromCompany) return { kind: "company", name: fromCompany.name, skill: fromCompany };
    const row = await find(name);
    return row ? { kind: "own", name: row.name, row } : null;
  };
  const ready = async (paths: string[], read: (path: string) => Promise<Uint8Array | null>): Promise<ReadyImage[]> =>
    images ? images.ready(paths, read) : [];
  const companyImages = (skill: CompanySkill, paths: string[]) =>
    ready(paths, async (path) => (company ? company.readFile(skill, path) : null));
  const describedCompanySkill = async (skill: CompanySkill): Promise<IndexedSkill> => {
    if (skill.description.trim()) return { name: skill.name, description: skill.description };
    const content = await company?.content(skill);
    const opening = content?.body.replace(/\s+/g, " ").trim().slice(0, maxOpeningChars) ?? "";
    return { name: skill.name, description: opening ? `${opening}…` : "" };
  };

  const loadSkill: ToolHandler = {
    definition: {
      name: "load_skill",
      description: "Load the full instructions of an installed skill by its name.",
      inputSchema: { type: "object", properties: { name: { type: "string" } }, required: ["name"] },
    },
    run: async (input) => {
      const parsed = LoadInput.safeParse(input);
      if (!parsed.success) return { output: "Give the name of a skill from the list.", isError: true };
      const fromCompany = await companySkill(parsed.data.name);
      if (fromCompany && company) {
        const content = await company.content(fromCompany);
        if (!content) return { output: "That skill could not be read right now. Try again later.", isError: true };
        const paths = content.files.map((file) => file.path);
        const files = skillFileList(paths, await companyImages(fromCompany, paths));
        return {
          output: files ? `${content.body}\n\n${files}` : content.body,
          isError: false,
          parts: [companyPart(fromCompany)],
        };
      }
      const row = await find(parsed.data.name);
      if (!row) return { output: `There is no turned on skill named ${parsed.data.name}.`, isError: true };
      const paths = await store.files(row);
      const files = skillFileList(paths, await ready(paths, (path) => store.readFile(row, path)));
      return {
        output: `${await store.content(row)}${files ? `\n\n${files}` : ""}`,
        isError: false,
        parts: [ownPart(row)],
      };
    },
  };

  const readSkillFile: ToolHandler = {
    definition: {
      name: "read_skill_file",
      description:
        "Read one file that belongs to a skill, by the skill name and the file path. A text file comes back as text; a PNG, JPEG, GIF or WebP image comes back as a file id to place in a document, deck or design.",
      inputSchema: {
        type: "object",
        properties: { name: { type: "string" }, path: { type: "string" } },
        required: ["name", "path"],
      },
    },
    run: async (input) => {
      const parsed = ReadInput.safeParse(input);
      if (!parsed.success) return { output: "Give the skill name and the file path.", isError: true };
      const found = await source(parsed.data.name);
      if (!found) return { output: `There is no turned on skill named ${parsed.data.name}.`, isError: true };
      const bytes =
        found.kind === "company"
          ? await company?.readFile(found.skill, parsed.data.path)
          : await store.readFile(found.row, parsed.data.path);
      if (!bytes) return { output: "That file is not part of the skill.", isError: true };
      const id = images ? await images.fileId(parsed.data.path, bytes) : null;
      if (id) {
        return {
          output: `The image ${parsed.data.path} of the skill ${found.name} is the file ${id}. Place it with ${placeImageHint(id)}.`,
          isError: false,
          parts: [sourcePart(found)],
        };
      }
      if (!isTextFile(bytes)) return { output: "That file is not text, so it cannot be read here.", isError: true };
      const text = new TextDecoder().decode(bytes);
      return {
        output: text.length > maxFileChars ? `${text.slice(0, maxFileChars)}\n[file cut]` : text,
        isError: false,
        parts: [sourcePart(found)],
      };
    },
  };

  return async () => {
    const view = company ? await company.view() : null;
    const own = view && !view.ownSkills ? [] : (await store.list()).filter((row) => row.enabled);
    const optional = (view?.optional ?? []).filter((skill) => skill.on);
    const always = await Promise.all((view?.always ?? []).map((skill) => describedCompanySkill(skill)));
    const indexed = [...always, ...[...optional, ...own].slice(0, maxIndexed)];
    if (indexed.length === 0) return { instructions: [], tools: [] };
    const fromCompany = always.length + optional.length > 0 ? (view?.companyName ?? null) : null;
    return { instructions: [skillIndex(indexed, fromCompany)], tools: [loadSkill, readSkillFile] };
  };
}
