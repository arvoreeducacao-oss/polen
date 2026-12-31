import { createHash } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { strToU8 } from "fflate";
import { describe, expect, it } from "vitest";
import {
  defaultCompanyPolicies,
  maxAgentInstructionsChars,
  type CompanySkillBody,
  type MyCompany,
} from "@polen/shared";
import type { ToolHandler } from "../../../chat/turn-runner.ts";
import { openDatabase } from "../../../db/client.ts";
import { SettingsService } from "../../../settings/service.ts";
import { CompanySkills } from "./company.ts";
import { SkillImageFiles } from "./images.ts";
import { findSkills } from "@polen/shared/skill-package";
import { skillRoutes } from "./routes.ts";
import { SkillStore } from "./store.ts";
import { skillContributor } from "./tools.ts";

const ownSkill = `---
name: renewal-email
description: "Use when someone asks for a renewal email."
---

# Renewal email
`;

function company(overrides: Partial<MyCompany> = {}): MyCompany {
  return {
    version: "v1",
    company: { name: "Northwind", timeZone: "America/Sao_Paulo", domains: ["northwind.example.com"] },
    person: { id: "person-iara-01", name: "Iara", email: "iara@northwind.example.com", role: "member", groups: [] },
    connections: [],
    limit: {
      spentMicros: 0,
      limitMicros: null,
      warnAtPercent: 80,
      state: "ok",
      resetsAt: "2026-12-01T03:00:00.000Z",
      source: "default",
      groupId: null,
    },
    policies: defaultCompanyPolicies,
    connectors: { allowed: [], custom: "blocked" },
    skills: [
      { id: "skl_brand_voice_1", name: "brand-voice", description: "", mode: "always", version: 1 },
      {
        id: "skl_quarter_close",
        name: "quarter-close",
        description: "Use for the quarter close checklist.",
        mode: "optional",
        version: 1,
      },
    ],
    ownSkills: true,
    ...overrides,
  };
}

const bodies: Record<string, string> = {
  skl_brand_voice_1: "Write in plain, warm sentences.",
  skl_quarter_close: "1. Reconcile the accounts.",
};

async function setup(current: () => MyCompany | null) {
  const { db } = await openDatabase({ memory: true });
  const store = new SkillStore({ db, dataDir: mkdtempSync(join(tmpdir(), "polen-company-skills-")) });
  const [found] = findSkills(new Map([["SKILL.md", strToU8(ownSkill)]]), "");
  if (found && "files" in found.result) await store.save(found.result, "created", null);
  const fetched: string[] = [];
  const companySkills = new CompanySkills({
    company: async () => current(),
    body: async (id) => {
      fetched.push(id);
      return bodies[id] ? { id, name: id, body: bodies[id], version: 1, files: [] } : null;
    },
    settings: new SettingsService(db),
  });
  const contributor = skillContributor(store, companySkills);
  const routes = skillRoutes({ store, mode: "local", company: companySkills });
  return { contributor, companySkills, routes, fetched };
}

const request = { conversationId: "chat_1" } as never;

type ToolRun = ToolHandler["run"];

describe("the company's skills on the engine", () => {
  it("lists the company's always-on skills for the model to load and offers the optional ones only once turned on", async () => {
    const { contributor, companySkills, fetched } = await setup(() => company());
    const before = await contributor("chat_1", request);
    const listed = before.instructions.join("\n");
    expect(listed).toContain('<skill name="brand-voice">Write in plain, warm sentences.…</skill>');
    expect(listed).toContain("Northwind, the person's company, set some of these skills for everyone.");
    expect(listed).toContain('<skill name="renewal-email">');
    expect(listed).not.toContain("quarter-close");
    const signal = new AbortController().signal;
    const loadAlways = before.tools.find((tool) => tool.definition.name === "load_skill");
    expect(await loadAlways?.run({ name: "brand-voice" }, { conversationId: "chat_1", signal })).toEqual({
      output: "Write in plain, warm sentences.",
      isError: false,
      parts: [{ type: "skill", skillId: "skl_brand_voice_1", name: "brand-voice", source: "company" }],
    });

    expect(await companySkills.setOn("skl_quarter_close", true)).toBe(true);
    expect(await companySkills.setOn("skl_brand_voice_1", true)).toBe(false);
    const after = await contributor("chat_1", request);
    expect(after.instructions.join("\n")).toContain(
      '<skill name="quarter-close">Use for the quarter close checklist.</skill>',
    );
    const load = after.tools.find((tool) => tool.definition.name === "load_skill");
    expect(await load?.run({ name: "quarter-close" }, { conversationId: "chat_1", signal })).toEqual({
      output: "1. Reconcile the accounts.",
      isError: false,
      parts: [{ type: "skill", skillId: "skl_quarter_close", name: "quarter-close", source: "company" }],
    });
    await contributor("chat_1", request);
    expect(fetched.filter((id) => id === "skl_brand_voice_1")).toHaveLength(1);
  });

  it("gives the model the longest instructions an agent can have without cutting them", async () => {
    const { contributor } = await setup(() => company());
    const longest = "a".repeat(maxAgentInstructionsChars);
    const before = bodies["skl_brand_voice_1"]!;
    bodies["skl_brand_voice_1"] = longest;
    try {
      const { tools } = await contributor("chat_1", request);
      const load = tools.find((tool) => tool.definition.name === "load_skill");
      const loaded = await load?.run(
        { name: "brand-voice" },
        { conversationId: "chat_1", signal: new AbortController().signal },
      );
      expect(loaded?.output).toBe(longest);
    } finally {
      bodies["skl_brand_voice_1"] = before;
    }
  });

  it("hides the person's own skills and refuses new ones when the company turned own skills off", async () => {
    const { contributor, routes } = await setup(() => company({ ownSkills: false, skills: [] }));
    const offered = await contributor("chat_1", request);
    expect(offered.instructions).toEqual([]);
    expect(offered.tools).toEqual([]);
    const refused = await routes.request("http://engine.test/", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "notes", description: "Use for notes." }),
    });
    expect(refused.status).toBe(403);
    expect(await refused.json()).toEqual({ error: "company_blocked" });
  });

  it("lists the company's skills for the person, and turns an optional one on", async () => {
    const { routes } = await setup(() => company());
    const listed = (await (await routes.request("http://engine.test/company")).json()) as {
      skills: { id: string; on: boolean }[];
    };
    expect(listed.skills.map((skill) => [skill.id, skill.on])).toEqual([
      ["skl_brand_voice_1", true],
      ["skl_quarter_close", false],
    ]);
    const turnOn = (id: string) =>
      routes.request(`http://engine.test/company/${id}`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ on: true }),
      });
    expect((await turnOn("skl_quarter_close")).status).toBe(204);
    expect((await turnOn("skl_unknown_skill")).status).toBe(404);
  });

  it("keeps the person's own skills as they were without a company", async () => {
    const { contributor } = await setup(() => null);
    const offered = await contributor("chat_1", request);
    expect(offered.instructions).toHaveLength(1);
    expect(offered.instructions[0]).toContain("renewal-email");
  });
});

describe("the files of the company's skills", () => {
  const logo = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 7, 7]);
  const tokens = strToU8(":root { --brand: #0a7; }");
  const sha = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
  const brand = (version: number): CompanySkillBody => ({
    id: "skl_brand_kit_01",
    name: "northwind-brand",
    body: `Use the Northwind brand, version ${version}.`,
    version,
    files: [
      { path: "logos/logo.png", size: logo.byteLength, sha256: sha(logo) },
      { path: "tokens.css", size: tokens.byteLength, sha256: sha(tokens) },
    ],
  });
  const withBrand = (version: number, mode: "always" | "optional" = "always") =>
    company({
      skills: [{ id: "skl_brand_kit_01", name: "northwind-brand", description: "Brand", mode, version }],
    });

  type Stored = { name: string; mime: string; conversationId: string | null | undefined; origin?: string };

  async function filesSetup(
    options: {
      cacheDir?: string;
      serve?: (sha256: string) => Uint8Array | null;
      db?: Awaited<ReturnType<typeof openDatabase>>["db"];
      saved?: Stored[];
    } = {},
  ) {
    const db = options.db ?? (await openDatabase({ memory: true })).db;
    const store = new SkillStore({ db, dataDir: mkdtempSync(join(tmpdir(), "polen-company-files-")) });
    let current = withBrand(1);
    const bodies: number[] = [];
    const downloads: string[] = [];
    const saved = options.saved ?? [];
    const companySkills = new CompanySkills({
      company: async () => current,
      body: async () => {
        const version = current.skills[0]?.version ?? 1;
        bodies.push(version);
        return brand(version);
      },
      file: async (_id, sha256) => {
        downloads.push(sha256);
        if (options.serve) return options.serve(sha256);
        return [logo, tokens].find((bytes) => sha(bytes) === sha256) ?? null;
      },
      settings: new SettingsService(db),
      cacheDir: options.cacheDir ?? mkdtempSync(join(tmpdir(), "polen-company-cache-")),
    });
    const removed = new Set<string>();
    const fileId = (index: number) => `file_${String(index).padStart(16, "0")}`;
    const images = new SkillImageFiles({
      files: {
        save: async (input) => {
          saved.push({
            name: input.name,
            mime: input.mime,
            conversationId: input.conversationId,
            origin: input.origin,
          });
          return { id: fileId(saved.length) } as never;
        },
        get: async (id) => {
          const index = Number(id.slice("file_".length));
          return index >= 1 && index <= saved.length && !removed.has(id) ? ({ id } as never) : null;
        },
      },
      settings: new SettingsService(db),
    });
    const contributor = skillContributor(store, companySkills, images);
    return {
      db,
      contributor,
      companySkills,
      bodies,
      downloads,
      saved,
      remove: (id: string) => removed.add(id),
      change: (next: MyCompany) => {
        current = next;
      },
    };
  }

  const signal = new AbortController().signal;
  const loadBrand = async (tools: { definition: { name: string }; run: ToolRun }[]) =>
    tools
      .find((tool) => tool.definition.name === "load_skill")!
      .run({ name: "northwind-brand" }, { conversationId: "chat_1", signal });
  const read = async (tools: { definition: { name: string }; run: ToolRun }[], path: string) =>
    tools
      .find((tool) => tool.definition.name === "read_skill_file")!
      .run({ name: "northwind-brand", path }, { conversationId: "chat_1", signal });

  it("lists an always-on skill's files with its images ready to place when it loads, and reads text as text", async () => {
    const { contributor, downloads, saved } = await filesSetup();
    const offered = await contributor("chat_1", request);
    expect(offered.instructions[0]).toContain('<skill name="northwind-brand">Brand</skill>');
    expect(offered.instructions[0]).not.toContain("<skill_files>");
    expect(offered.tools.map((tool) => tool.definition.name)).toEqual(["load_skill", "read_skill_file"]);
    const loaded = await loadBrand(offered.tools);
    expect(loaded.output).toContain("<skill_files>\nlogos/logo.png\ntokens.css\n</skill_files>");
    expect(loaded.output).toContain("<skill_images>\nlogos/logo.png: file_0000000000000001\n</skill_images>");
    expect(loaded.output).toContain('src="moss-file:file_…"');
    expect(loaded.output).not.toContain("Read an image with read_skill_file");
    expect(saved).toEqual([{ name: "logo.png", mime: "image/png", conversationId: undefined, origin: "skill" }]);

    expect(await read(offered.tools, "tokens.css")).toMatchObject({
      output: ":root { --brand: #0a7; }",
      isError: false,
    });
    const image = await read(offered.tools, "logos/logo.png");
    expect(image.isError).toBe(false);
    expect(image.output).toContain('src="moss-file:file_0000000000000001"');
    expect(image.parts).toEqual([
      { type: "skill", skillId: "skl_brand_kit_01", name: "northwind-brand", source: "company" },
    ]);
    await loadBrand((await contributor("chat_2", request)).tools);
    expect(saved).toHaveLength(1);
    expect(downloads).toEqual([sha(logo), sha(tokens)]);

    expect((await read(offered.tools, "logos/missing.png")).isError).toBe(true);
    expect((await read(offered.tools, "../tokens.css")).isError).toBe(true);
  });

  it("keeps one stored copy of each skill image across restarts, and stores it again once it is gone", async () => {
    const first = await filesSetup();
    await loadBrand((await first.contributor("chat_1", request)).tools);
    expect(first.saved).toHaveLength(1);

    const restarted = await filesSetup({ db: first.db, saved: first.saved });
    const offered = await restarted.contributor("chat_2", request);
    expect((await loadBrand(offered.tools)).output).toContain("logos/logo.png: file_0000000000000001");
    expect(restarted.saved).toHaveLength(1);

    const again = await filesSetup({ db: first.db, saved: first.saved });
    again.remove("file_0000000000000001");
    expect((await loadBrand((await again.contributor("chat_3", request)).tools)).output).toContain(
      "logos/logo.png: file_0000000000000002",
    );
    expect(again.saved).toHaveLength(2);
  });

  it("keeps downloaded files on disk and refuses bytes that do not match the digest", async () => {
    const cacheDir = mkdtempSync(join(tmpdir(), "polen-company-cache-"));
    const first = await filesSetup({ cacheDir });
    await read((await first.contributor("chat_1", request)).tools, "tokens.css");
    const offline = await filesSetup({ cacheDir, serve: () => null });
    expect(await read((await offline.contributor("chat_1", request)).tools, "tokens.css")).toMatchObject({
      output: ":root { --brand: #0a7; }",
      isError: false,
    });
    expect(offline.downloads).toEqual([]);

    const tampered = await filesSetup({ serve: () => strToU8("tampered") });
    const answer = await read((await tampered.contributor("chat_1", request)).tools, "tokens.css");
    expect(answer).toEqual({ output: "That file is not part of the skill.", isError: true });
  });

  it("fetches the skill again when the company publishes a new version, and lists an optional skill's files on load", async () => {
    const { contributor, companySkills, bodies, change } = await filesSetup();
    await loadBrand((await contributor("chat_1", request)).tools);
    await loadBrand((await contributor("chat_1", request)).tools);
    expect(bodies).toEqual([1]);
    change(withBrand(2));
    expect((await loadBrand((await contributor("chat_1", request)).tools)).output).toContain("version 2");
    expect(bodies).toEqual([1, 2]);

    change(withBrand(2, "optional"));
    expect(await companySkills.setOn("skl_brand_kit_01", true)).toBe(true);
    const offered = await contributor("chat_1", request);
    const load = offered.tools.find((tool) => tool.definition.name === "load_skill");
    const loaded = await load!.run({ name: "northwind-brand" }, { conversationId: "chat_1", signal });
    expect(loaded.output).toContain("Use the Northwind brand, version 2.");
    expect(loaded.output).toContain("<skill_files>\nlogos/logo.png\ntokens.css\n</skill_files>");
    expect(loaded.output).toContain("<skill_images>\nlogos/logo.png: file_");
    expect(loaded.parts).toEqual([
      { type: "skill", skillId: "skl_brand_kit_01", name: "northwind-brand", source: "company" },
    ]);
  });
});
