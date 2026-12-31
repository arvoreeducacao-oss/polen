import { createHash } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import type { CompanySkillBody, CompanySkillFile, MyCompany } from "@polen/shared";
import { maxSkillFileBytes, safeRelativePath } from "@polen/shared/skill-package";
import type { SettingsService } from "../../../settings/service.ts";

const settingsKey = "company_skills";
const freshMs = 5 * 60 * 1000;
const maxBodyChars = 64 * 1024;

const TurnedOn = z.object({ on: z.array(z.string().max(100)).max(200).default([]) });

export type CompanySkill = MyCompany["skills"][number];
export type CompanySkillsView = {
  ownSkills: boolean;
  companyName: string | null;
  always: CompanySkill[];
  optional: (CompanySkill & { on: boolean })[];
};
export type CompanySkillRef = Pick<CompanySkill, "id" | "version">;
export type CompanySkillContent = { version: number; body: string; files: CompanySkillFile[] };

type Loaded = CompanySkillContent & { at: number };

function digest(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

export class CompanySkills {
  private readonly company: () => Promise<MyCompany | null>;
  private readonly fetchBody: (id: string) => Promise<CompanySkillBody | null>;
  private readonly fetchFile: (id: string, sha256: string) => Promise<Uint8Array | null>;
  private readonly settings: SettingsService;
  private readonly cacheDir: string | null;
  private readonly now: () => number;
  private readonly loaded = new Map<string, Loaded>();

  constructor(options: {
    company: () => Promise<MyCompany | null>;
    body: (id: string) => Promise<CompanySkillBody | null>;
    file?: (id: string, sha256: string) => Promise<Uint8Array | null>;
    settings: SettingsService;
    cacheDir?: string;
    now?: () => number;
  }) {
    this.company = options.company;
    this.fetchBody = options.body;
    this.fetchFile = options.file ?? (async () => null);
    this.settings = options.settings;
    this.cacheDir = options.cacheDir ?? null;
    this.now = options.now ?? Date.now;
  }

  async view(): Promise<CompanySkillsView> {
    let company: MyCompany | null;
    try {
      company = await this.company();
    } catch {
      company = null;
    }
    if (!company) return { ownSkills: true, companyName: null, always: [], optional: [] };
    const on = new Set((await this.settings.read(settingsKey, TurnedOn)).on);
    return {
      ownSkills: company.ownSkills,
      companyName: company.company.name,
      always: company.skills.filter((skill) => skill.mode === "always"),
      optional: company.skills
        .filter((skill) => skill.mode === "optional")
        .map((skill) => ({ ...skill, on: on.has(skill.id) })),
    };
  }

  async setOn(id: string, on: boolean): Promise<boolean> {
    const view = await this.view();
    if (!view.optional.some((skill) => skill.id === id)) return false;
    const current = new Set((await this.settings.read(settingsKey, TurnedOn)).on);
    if (on) current.add(id);
    else current.delete(id);
    await this.settings.write(settingsKey, { on: [...current] });
    return true;
  }

  async content(skill: CompanySkillRef): Promise<CompanySkillContent | null> {
    const cached = this.loaded.get(skill.id);
    if (cached && cached.version >= skill.version && this.now() - cached.at < freshMs) return cached;
    const fetched = await this.fetchBody(skill.id).catch(() => null);
    if (!fetched) return cached ?? null;
    const body = fetched.body.length > maxBodyChars ? fetched.body.slice(0, maxBodyChars) : fetched.body;
    const loaded: Loaded = { version: fetched.version, body, files: fetched.files, at: this.now() };
    this.loaded.set(skill.id, loaded);
    if (cached) await this.dropUnused(cached.files);
    return loaded;
  }

  async body(skill: CompanySkillRef): Promise<string | null> {
    return (await this.content(skill))?.body ?? null;
  }

  async readFile(skill: CompanySkillRef, path: string): Promise<Uint8Array | null> {
    const safe = safeRelativePath(path);
    const content = safe ? await this.content(skill) : null;
    const entry = content?.files.find((file) => file.path === safe);
    if (!entry) return null;
    const kept = await this.cached(entry);
    if (kept) return kept;
    const fetched = await this.fetchFile(skill.id, entry.sha256).catch(() => null);
    if (!fetched || fetched.byteLength > maxSkillFileBytes || digest(fetched) !== entry.sha256) return null;
    await this.keep(entry.sha256, fetched);
    return fetched;
  }

  private blobPath(sha256: string): string | null {
    return this.cacheDir ? join(this.cacheDir, sha256) : null;
  }

  private async cached(entry: CompanySkillFile): Promise<Uint8Array | null> {
    const path = this.blobPath(entry.sha256);
    if (!path) return null;
    const bytes = await readFile(path).catch(() => null);
    return bytes && digest(bytes) === entry.sha256 ? new Uint8Array(bytes) : null;
  }

  private async keep(sha256: string, bytes: Uint8Array): Promise<void> {
    const path = this.blobPath(sha256);
    if (!path || !this.cacheDir) return;
    await mkdir(this.cacheDir, { recursive: true, mode: 0o700 }).catch(() => undefined);
    const partial = `${path}.${process.pid}.partial`;
    await writeFile(partial, bytes, { mode: 0o600 })
      .then(() => rename(partial, path))
      .catch(() => rm(partial, { force: true }));
  }

  private async dropUnused(previous: CompanySkillFile[]): Promise<void> {
    const used = new Set([...this.loaded.values()].flatMap((loaded) => loaded.files.map((file) => file.sha256)));
    for (const file of previous) {
      const path = this.blobPath(file.sha256);
      if (path && !used.has(file.sha256)) await rm(path, { force: true }).catch(() => undefined);
    }
  }
}
