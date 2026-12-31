import { createHash } from "node:crypto";
import { strToU8, zipSync, type Zippable } from "fflate";
import { afterEach, describe, expect, it } from "vitest";
import { deriveOrgKey } from "@polen/identity";
import { deviceHeaders, signDeviceCall } from "@polen/identity/device";
import { migrate } from "@polen/service";
import { openMemoryDatabase } from "@polen/service/testing";
import { CompanyEventPage, CompanySkill, CompanySkillBody, MyCompany } from "@polen/shared";
import { migrateOrg, orgMigrationLockKey, orgMigrations } from "./migrations.ts";
import { mySkillBody } from "./policies.ts";
import { openTestOrg, type TestOrg } from "./test-org.ts";

const orgs: TestOrg[] = [];

afterEach(async () => {
  for (const org of orgs.splice(0)) await org.close();
});

const brandMarkdown = `---
name: northwind-brand
description: "Use for every Northwind slide, page and document."
---

# Northwind brand

Use the logo in logos/northwind.png.
`;

const logo = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3]);

function brandPackage(extra: Zippable = {}): Uint8Array {
  return zipSync({
    "northwind-brand/SKILL.md": strToU8(brandMarkdown),
    "northwind-brand/logos/northwind.png": logo,
    "northwind-brand/tokens.css": strToU8(":root { --brand: #0a7; }"),
    ...Object.fromEntries(Object.entries(extra).map(([path, value]) => [`northwind-brand/${path}`, value])),
  });
}

function sha256(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

async function setup() {
  const org = await openTestOrg({ people: ["iara", "caio", "davi"], fixedAdmins: ["davi"] });
  orgs.push(org);
  const me = async (who: string) => MyCompany.parse((await org.call(who, "GET", "/me")).json);
  await me("iara");
  const caio = (await me("caio")).person.id;
  await me("davi");
  const group = (await org.call("davi", "POST", "/admin/groups", { name: "Design" })).json as { id: string };
  await org.call("davi", "POST", `/admin/groups/${group.id}/members`, { add: [caio], remove: [] });

  const upload = async (who: string, method: "POST" | "PUT", path: string, zip: Uint8Array, settings?: unknown) => {
    const form = new FormData();
    if (settings !== undefined) form.set("settings", JSON.stringify(settings));
    form.set("package", new File([new Uint8Array(zip)], "northwind-brand.zip", { type: "application/zip" }));
    const encoded = new Request("http://org.test", { method, body: form });
    const body = new Uint8Array(await encoded.arrayBuffer());
    const target = `/org/api${path}`;
    const computer = `moss-${who}`;
    const response = await org.request(target, {
      method,
      body,
      headers: {
        "content-type": encoded.headers.get("content-type") ?? "",
        ...deviceHeaders(
          signDeviceCall({
            key: deriveOrgKey(org.master, computer),
            device: { kind: "computer", name: computer },
            method,
            target,
            body,
          }),
        ),
      },
    });
    return { status: response.status, json: (await response.json()) as Record<string, unknown> };
  };

  const lastEvent = async () =>
    CompanyEventPage.parse((await org.call("davi", "GET", "/admin/audit/events?category=settings")).json).events[0];

  return { org, me, upload, lastEvent, designId: group.id };
}

describe("a company skill package", () => {
  it("is published by an admin from a zip, with its files and the SKILL.md as the body", async () => {
    const { org, upload, lastEvent } = await setup();
    const settings = { mode: "always", audience: { everyone: true } };
    expect((await upload("iara", "POST", "/admin/skill-packages", brandPackage(), settings)).status).toBe(403);

    const created = await upload("davi", "POST", "/admin/skill-packages", brandPackage(), settings);
    expect(created.status).toBe(201);
    const skill = CompanySkill.parse(created.json);
    expect(skill).toMatchObject({
      name: "northwind-brand",
      description: "Use for every Northwind slide, page and document.",
      mode: "always",
      version: 1,
    });
    expect(skill.files).toEqual([
      { path: "logos/northwind.png", size: logo.byteLength, sha256: sha256(logo) },
      { path: "tokens.css", size: 24, sha256: sha256(strToU8(":root { --brand: #0a7; }")) },
    ]);
    expect(await lastEvent()).toMatchObject({ action: "skill_published", detail: { files: 2 } });

    const body = CompanySkillBody.parse((await org.call("caio", "GET", `/me/skills/${skill.id}`)).json);
    expect(body.body.trim()).toBe("# Northwind brand\n\nUse the logo in logos/northwind.png.");
    expect(body.files.map((file) => file.path)).toEqual(["logos/northwind.png", "tokens.css"]);
  });

  it("serves each file only to the people in the skill's audience", async () => {
    const { org, upload, designId } = await setup();
    const created = await upload("davi", "POST", "/admin/skill-packages", brandPackage(), {
      name: "Northwind brand",
      mode: "optional",
      audience: { everyone: false, groupIds: [designId] },
    });
    const skill = CompanySkill.parse(created.json);
    expect(skill.name).toBe("Northwind brand");

    const file = await org.signed("caio", "GET", `/me/skills/${skill.id}/files/${sha256(logo)}`);
    expect(file.status).toBe(200);
    expect(file.headers.get("content-type")).toBe("application/octet-stream");
    expect(new Uint8Array(await file.arrayBuffer())).toEqual(logo);

    expect((await org.signed("iara", "GET", `/me/skills/${skill.id}/files/${sha256(logo)}`)).status).toBe(404);
    expect((await org.signed("caio", "GET", `/me/skills/${skill.id}/files/${"0".repeat(64)}`)).status).toBe(404);
    expect((await org.signed("caio", "GET", `/me/skills/${skill.id}/files/not-a-digest`)).status).toBe(404);
  });

  it("is replaced as a whole, which bumps the version the engines see", async () => {
    const { org, me, upload, lastEvent } = await setup();
    const skill = CompanySkill.parse(
      (
        await upload("davi", "POST", "/admin/skill-packages", brandPackage(), {
          mode: "always",
          audience: { everyone: true },
        })
      ).json,
    );
    const newer = zipSync({
      "SKILL.md": strToU8(brandMarkdown.replace("# Northwind brand", "# Northwind brand, 2027")),
      "logos/northwind-dark.png": logo,
    });
    const replaced = await upload("davi", "PUT", `/admin/skill-packages/${skill.id}`, newer);
    expect(replaced.status).toBe(200);
    expect(CompanySkill.parse(replaced.json)).toMatchObject({
      name: "northwind-brand",
      version: 2,
      files: [{ path: "logos/northwind-dark.png" }],
    });
    expect(await lastEvent()).toMatchObject({ action: "skill_changed", detail: { fields: "package", files: 1 } });
    expect((await me("iara")).skills).toEqual([expect.objectContaining({ id: skill.id, version: 2 })]);
    const body = CompanySkillBody.parse((await org.call("iara", "GET", `/me/skills/${skill.id}`)).json);
    expect(body.body).toContain("Northwind brand, 2027");

    expect((await upload("davi", "PUT", "/admin/skill-packages/missing-skill-1", newer)).status).toBe(404);
    expect((await org.call("davi", "DELETE", `/admin/skills/${skill.id}`)).status).toBe(204);
    expect((await org.database.query("SELECT count(*)::int AS count FROM org_skill_files")).rows[0]).toEqual({
      count: 0,
    });
  });

  it("refuses scripts, unreadable archives, missing or doubled SKILL.md and a long body", async () => {
    const { upload } = await setup();
    const settings = { mode: "always", audience: { everyone: true } };
    const refused = async (zip: Uint8Array) =>
      (await upload("davi", "POST", "/admin/skill-packages", zip, settings)).json;

    expect(await refused(brandPackage({ "convert.py": strToU8("print(1)") }))).toEqual({
      error: "package_has_scripts",
    });
    expect(await refused(brandPackage({ "scripts/notes.md": strToU8("# notes") }))).toEqual({
      error: "package_has_scripts",
    });
    expect(await refused(strToU8("not a zip"))).toEqual({ error: "package_unreadable" });
    expect(await refused(zipSync({ "logos/northwind.png": logo }))).toEqual({ error: "package_no_skill" });
    expect(
      await refused(zipSync({ "a/SKILL.md": strToU8(brandMarkdown), "b/SKILL.md": strToU8(brandMarkdown) })),
    ).toEqual({ error: "package_many_skills" });
    expect(await refused(zipSync({ "SKILL.md": strToU8("# no frontmatter") }))).toEqual({
      error: "package_bad_frontmatter",
    });
    expect(await refused(zipSync({ "SKILL.md": strToU8(`${brandMarkdown}${"a".repeat(64 * 1024)}`) }))).toEqual({
      error: "skill_too_long",
    });
    expect((await upload("davi", "POST", "/admin/skill-packages", brandPackage(), { mode: "sometimes" })).json).toEqual(
      { error: "invalid" },
    );
  });
});

describe("the skill files migration", () => {
  it("keeps a skill published before it, at version 1 and with no files", async () => {
    const database = openMemoryDatabase();
    const before = orgMigrations.filter((migration) => migration.id !== "org_0013_skill_files");
    await migrate(database, { lockKey: orgMigrationLockKey, table: "org_schema_migrations", migrations: before });
    await database.query(
      "INSERT INTO org_people (id, email, role) VALUES ('person-davi-1', 'davi@northwind.example.com', 'admin')",
    );
    await database.query(
      `INSERT INTO org_skills (id, name, description, body, mode, audience, published_by)
       VALUES ('skill-writing-1', 'Writing', 'Plain words', '# Writing', 'always', '{"everyone": true}', 'person-davi-1')`,
    );

    await migrateOrg(database);

    expect(await mySkillBody(database, "skill-writing-1", [])).toEqual({
      id: "skill-writing-1",
      name: "Writing",
      body: "# Writing",
      version: 1,
      files: [],
    });
    await database.close();
  });
});
