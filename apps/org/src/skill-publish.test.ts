import { strToU8, zipSync } from "fflate";
import { afterEach, describe, expect, it } from "vitest";
import { CompanySkill, CreatedSkillPublishKey, MyCompany, SkillPublishKey } from "@polen/shared";
import { openTestOrg, type TestOrg } from "./test-org.ts";

const orgs: TestOrg[] = [];

afterEach(async () => {
  for (const org of orgs.splice(0)) await org.close();
});

function brandPackage(rule = "Use the logo in logos/northwind.png."): Uint8Array {
  return zipSync({
    "northwind-brand/SKILL.md": strToU8(
      `---\nname: northwind-brand\ndescription: "Use for every Northwind screen."\n---\n\n# Northwind brand\n\n${rule}\n`,
    ),
    "northwind-brand/fonts/northwind-sans.woff2": new Uint8Array([119, 79, 70, 50, 1, 2, 3]),
  });
}

async function setup() {
  const org = await openTestOrg({ people: ["iara", "davi"], fixedAdmins: ["davi"] });
  orgs.push(org);
  for (const who of ["iara", "davi"]) MyCompany.parse((await org.call(who, "GET", "/me")).json);

  const publish = async (
    token: string,
    method: "PUT" | "DELETE" | "GET",
    path: string,
    zip?: Uint8Array,
    mode = "always",
  ) => {
    const init: RequestInit = { method, headers: { authorization: `Bearer ${token}` } };
    if (zip) {
      const form = new FormData();
      form.set("settings", JSON.stringify({ mode }));
      form.set("package", new File([new Uint8Array(zip)], "northwind-brand.zip", { type: "application/zip" }));
      const encoded = new Request("http://org.test", { method, body: form });
      init.body = new Uint8Array(await encoded.arrayBuffer());
      init.headers = { ...init.headers, "content-type": encoded.headers.get("content-type") ?? "" };
    }
    const response = await org.request(`/org/skill-publish${path}`, init);
    const text = await response.text();
    return { status: response.status, json: text ? (JSON.parse(text) as Record<string, unknown>) : null };
  };

  const skills = async () =>
    ((await org.call("davi", "GET", "/admin/skills")).json as { skills: unknown[] }).skills.map((raw) =>
      CompanySkill.parse(raw),
    );

  return { org, publish, skills };
}

describe("skills published with a key", () => {
  it("lets only an admin create a key, and shows its token once", async () => {
    const { org } = await setup();
    expect((await org.call("iara", "POST", "/admin/skill-publish-keys", { name: "Team hub" })).status).toBe(403);
    const created = await org.call("davi", "POST", "/admin/skill-publish-keys", { name: "Team hub" });
    expect(created.status).toBe(201);
    const key = CreatedSkillPublishKey.parse(created.json);
    expect(key.token.startsWith(key.prefix)).toBe(true);
    const listed = (await org.call("davi", "GET", "/admin/skill-publish-keys")).json as { keys: unknown[] };
    expect(listed.keys.map((raw) => SkillPublishKey.parse(raw))).toMatchObject([{ id: key.id, name: "Team hub" }]);
    expect(JSON.stringify(listed)).not.toContain(key.token);
  });

  it("publishes, skips an unchanged package, updates a changed one and keeps the console from editing it", async () => {
    const { org, publish, skills } = await setup();
    const key = CreatedSkillPublishKey.parse(
      (await org.call("davi", "POST", "/admin/skill-publish-keys", { name: "Team hub" })).json,
    );

    const first = await publish(key.token, "PUT", "/skills/northwind-brand", brandPackage());
    expect(first).toEqual({ status: 201, json: { name: "northwind-brand", version: 1, changed: true } });
    const [skill] = await skills();
    expect(skill).toMatchObject({
      name: "northwind-brand",
      mode: "always",
      audience: { everyone: true },
      managed: true,
      publishedBy: { name: "davi@northwind.example.com" },
    });
    expect(skill?.files.map((file) => file.path)).toEqual(["fonts/northwind-sans.woff2"]);

    const again = await publish(key.token, "PUT", "/skills/northwind-brand", brandPackage());
    expect(again).toEqual({ status: 200, json: { name: "northwind-brand", version: 1, changed: false } });
    const changed = await publish(key.token, "PUT", "/skills/northwind-brand", brandPackage("Use the dark logo."));
    expect(changed.json).toEqual({ name: "northwind-brand", version: 2, changed: true });

    const optional = await publish(
      key.token,
      "PUT",
      "/skills/northwind-brand",
      brandPackage("Use the dark logo."),
      "optional",
    );
    expect(optional.json).toEqual({ name: "northwind-brand", version: 3, changed: true });
    expect((await skills())[0]?.mode).toBe("optional");

    const edit = await org.call("davi", "PATCH", `/admin/skills/${skill?.id}`, { description: "Mine now" });
    expect(edit).toMatchObject({ status: 409, json: { error: "skill_managed" } });
    expect((await publish(key.token, "GET", "/skills")).json).toEqual({
      skills: [{ name: "northwind-brand", version: 3 }],
    });

    expect((await publish(key.token, "DELETE", "/skills/northwind-brand")).status).toBe(204);
    expect(await skills()).toEqual([]);
    expect((await publish(key.token, "DELETE", "/skills/northwind-brand")).status).toBe(404);
  });

  it("never takes over a skill an admin published by hand", async () => {
    const { org, publish, skills } = await setup();
    await org.call("davi", "POST", "/admin/skills", {
      name: "northwind-brand",
      description: "By hand",
      body: "# Brand",
      mode: "optional",
      audience: { everyone: true },
    });
    const key = CreatedSkillPublishKey.parse(
      (await org.call("davi", "POST", "/admin/skill-publish-keys", { name: "Team hub" })).json,
    );
    const taken = await publish(key.token, "PUT", "/skills/northwind-brand", brandPackage());
    expect(taken).toMatchObject({ status: 409, json: { error: "name_taken" } });
    expect((await publish(key.token, "DELETE", "/skills/northwind-brand")).status).toBe(404);
    expect((await skills()).map((skill) => [skill.description, skill.managed])).toEqual([["By hand", false]]);
  });

  it("refuses a revoked key, an unknown key and a key whose admin is no longer an admin", async () => {
    const { org, publish } = await setup();
    const key = CreatedSkillPublishKey.parse(
      (await org.call("davi", "POST", "/admin/skill-publish-keys", { name: "Team hub" })).json,
    );
    expect((await publish(`psk_${"x".repeat(43)}`, "GET", "/skills")).status).toBe(401);
    expect((await publish("not-a-key", "GET", "/skills")).status).toBe(401);
    await org.database.query("UPDATE org_people SET role = 'member' WHERE email LIKE 'davi@%'");
    expect((await publish(key.token, "GET", "/skills")).status).toBe(401);
    await org.database.query("UPDATE org_people SET role = 'admin' WHERE email LIKE 'davi@%'");
    expect((await publish(key.token, "GET", "/skills")).status).toBe(200);
    expect((await org.call("davi", "DELETE", `/admin/skill-publish-keys/${key.id}`)).status).toBe(200);
    expect((await publish(key.token, "GET", "/skills")).status).toBe(401);
  });
});
