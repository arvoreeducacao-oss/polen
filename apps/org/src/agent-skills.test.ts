import { createHash } from "node:crypto";
import { strToU8, zipSync } from "fflate";
import { afterEach, describe, expect, it } from "vitest";
import { deriveOrgKey } from "@polen/identity";
import { deviceHeaders, signDeviceCall } from "@polen/identity/device";
import { CompanyAgent, CompanyEventPage, CompanySkill, CompanySkillBody, MyCompany } from "@polen/shared";
import { openTestOrg, type TestOrg } from "./test-org.ts";

const orgs: TestOrg[] = [];

afterEach(async () => {
  for (const org of orgs.splice(0)) await org.close();
});

const agentOnly = { everyone: false, groupIds: [] as string[] };
const logo = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 7, 7, 7]);

function sha256(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function brandPackage(): Uint8Array {
  return zipSync({
    "northwind-brand/SKILL.md": strToU8(
      '---\nname: northwind-brand\ndescription: "Use for every Northwind page."\n---\n\n# Northwind brand\n\nUse logos/northwind.png.\n',
    ),
    "northwind-brand/logos/northwind.png": logo,
  });
}

async function setup() {
  const org = await openTestOrg({ people: ["davi", "iara"], fixedAdmins: ["davi"] });
  orgs.push(org);
  await org.call("iara", "GET", "/me");
  const createAgent = async (slug: string) => {
    const created = await org.call("davi", "POST", "/admin/agents", {
      slug,
      name: slug,
      instructions: "Be brief.",
      dailyCapMicros: 1_000_000,
    });
    expect(created.status).toBe(201);
    const agent = CompanyAgent.parse(created.json);
    org.addOwner(`moss-${slug}`, { sub: `agent:${agent.id}`, email: agent.email, name: agent.name });
    return agent;
  };
  const publish = async (name: string, audience: unknown, mode: "always" | "optional" = "optional") => {
    const created = await org.call("davi", "POST", "/admin/skills", {
      name,
      description: `${name} skill`,
      body: `Rules of ${name}.`,
      mode,
      audience,
    });
    expect(created.status).toBe(201);
    return CompanySkill.parse(created.json);
  };
  const upload = async (zip: Uint8Array) => {
    const form = new FormData();
    form.set("settings", JSON.stringify({ mode: "optional", audience: agentOnly }));
    form.set("package", new File([new Uint8Array(zip)], "northwind-brand.zip", { type: "application/zip" }));
    const encoded = new Request("http://org.test", { method: "POST", body: form });
    const body = new Uint8Array(await encoded.arrayBuffer());
    const target = "/org/api/admin/skill-packages";
    const response = await org.request(target, {
      method: "POST",
      body,
      headers: {
        "content-type": encoded.headers.get("content-type") ?? "",
        ...deviceHeaders(
          signDeviceCall({
            key: deriveOrgKey(org.master, "moss-davi"),
            device: { kind: "computer", name: "moss-davi" },
            method: "POST",
            target,
            body,
          }),
        ),
      },
    });
    expect(response.status).toBe(201);
    return CompanySkill.parse(await response.json());
  };
  return { org, createAgent, publish, upload };
}

describe("skills linked to a company agent", () => {
  it("replaces the set, validates the ids, audits the change and shows the skills in the agent view", async () => {
    const { org, createAgent, publish } = await setup();
    const agent = await createAgent("help-desk");
    const tone = await publish("Tone", agentOnly);
    const style = await publish("Style", { everyone: true });

    const put = await org.call("davi", "PUT", `/admin/agents/${agent.id}/skills`, { skillIds: [tone.id, style.id] });
    expect(put.status).toBe(200);
    expect(CompanyAgent.parse(put.json).skills).toEqual([
      { id: style.id, name: "Style", description: "Style skill" },
      { id: tone.id, name: "Tone", description: "Tone skill" },
    ]);

    const same = await org.call("davi", "PUT", `/admin/agents/${agent.id}/skills`, { skillIds: [style.id, tone.id] });
    expect(same.status).toBe(200);
    const narrowed = await org.call("davi", "PUT", `/admin/agents/${agent.id}/skills`, { skillIds: [tone.id] });
    expect(CompanyAgent.parse(narrowed.json).skills.map((skill) => skill.id)).toEqual([tone.id]);
    expect(CompanyAgent.parse((await org.call("davi", "GET", `/admin/agents/${agent.id}`)).json).skills).toHaveLength(
      1,
    );

    expect(
      (await org.call("davi", "PUT", `/admin/agents/${agent.id}/skills`, { skillIds: ["missing-skill-id"] })).status,
    ).toBe(400);
    expect((await org.call("davi", "PUT", `/admin/agents/${agent.id}/skills`, { skillIds: ["short"] })).status).toBe(
      400,
    );
    expect(
      (
        await org.call("davi", "PUT", `/admin/agents/${agent.id}/skills`, {
          skillIds: Array.from({ length: 51 }, (_, index) => `skill-id-${String(index).padStart(4, "0")}`),
        })
      ).status,
    ).toBe(400);
    expect((await org.call("davi", "PUT", "/admin/agents/missing-agent-id/skills", { skillIds: [] })).status).toBe(404);
    expect((await org.call("iara", "PUT", `/admin/agents/${agent.id}/skills`, { skillIds: [] })).status).toBe(403);
    expect(CompanyAgent.parse((await org.call("davi", "GET", `/admin/agents/${agent.id}`)).json).skills).toHaveLength(
      1,
    );

    const events = CompanyEventPage.parse((await org.call("davi", "GET", "/admin/audit/events?limit=50")).json).events;
    const changes = events.filter((event) => event.action === "agent_skills_changed");
    expect(changes).toHaveLength(2);
    expect(changes[0]).toMatchObject({ detail: { added: 0, removed: 1, total: 1 } });
    expect(changes[1]).toMatchObject({ detail: { added: 2, removed: 0, total: 2 } });
  });

  it("puts only the linked skills on the agent's computer, always on, besides its instructions", async () => {
    const { org, createAgent, publish } = await setup();
    const helpDesk = await createAgent("help-desk");
    const other = await createAgent("other");
    const tone = await publish("Tone", agentOnly, "optional");
    const style = await publish("Style", { everyone: true }, "optional");
    const unlinked = await publish("Unlinked", agentOnly, "always");
    await org.call("davi", "PUT", `/admin/agents/${helpDesk.id}/skills`, { skillIds: [tone.id, style.id] });

    const view = MyCompany.parse((await org.call("help-desk", "GET", "/me")).json);
    expect(view.skills).toEqual([
      { id: helpDesk.id, name: "help-desk", description: "", mode: "always", version: 1 },
      { id: style.id, name: "Style", description: "Style skill", mode: "always", version: 1 },
      { id: tone.id, name: "Tone", description: "Tone skill", mode: "always", version: 1 },
    ]);
    expect(view.skills.map((skill) => skill.id)).not.toContain(unlinked.id);
    expect(MyCompany.parse((await org.call("other", "GET", "/me")).json).skills.map((skill) => skill.id)).toEqual([
      other.id,
    ]);

    const body = CompanySkillBody.parse((await org.call("help-desk", "GET", `/me/skills/${tone.id}`)).json);
    expect(body).toMatchObject({ id: tone.id, body: "Rules of Tone.", version: 1, files: [] });
    expect((await org.call("help-desk", "GET", `/me/skills/${unlinked.id}`)).status).toBe(404);
    expect((await org.call("other", "GET", `/me/skills/${tone.id}`)).status).toBe(404);

    await org.call("davi", "PATCH", `/admin/skills/${tone.id}`, { body: "Newer rules." });
    expect(
      MyCompany.parse((await org.call("help-desk", "GET", "/me")).json).skills.find((s) => s.id === tone.id),
    ).toMatchObject({ version: 2 });

    await org.call("davi", "PUT", `/admin/agents/${helpDesk.id}/skills`, { skillIds: [style.id] });
    expect((await org.call("help-desk", "GET", `/me/skills/${tone.id}`)).status).toBe(404);
  });

  it("serves a linked skill's files to the agent only, and an agent-only skill to no person", async () => {
    const { org, createAgent, upload } = await setup();
    const helpDesk = await createAgent("help-desk");
    const other = await createAgent("other");
    const skill = await upload(brandPackage());
    expect(skill.audience).toEqual(agentOnly);
    await org.call("davi", "PUT", `/admin/agents/${helpDesk.id}/skills`, { skillIds: [skill.id] });
    const digest = sha256(logo);
    const path = `/me/skills/${skill.id}/files/${digest}`;

    const manifest = CompanySkillBody.parse((await org.call("help-desk", "GET", `/me/skills/${skill.id}`)).json);
    expect(manifest.files).toEqual([{ path: "logos/northwind.png", sha256: digest, size: logo.byteLength }]);
    const file = await org.signed("help-desk", "GET", path);
    expect(file.status).toBe(200);
    expect(new Uint8Array(await file.arrayBuffer())).toEqual(logo);
    expect((await org.signed("help-desk", "GET", `/me/skills/${skill.id}/files/${"0".repeat(64)}`)).status).toBe(404);

    expect((await org.signed("other", "GET", path)).status).toBe(404);
    expect((await org.signed("iara", "GET", path)).status).toBe(404);
    expect((await org.signed("davi", "GET", path)).status).toBe(404);
    expect((await org.call("iara", "GET", `/me/skills/${skill.id}`)).status).toBe(404);
    expect(MyCompany.parse((await org.call("iara", "GET", "/me")).json).skills.map((item) => item.id)).not.toContain(
      skill.id,
    );
    expect(other.id).not.toBe(helpDesk.id);
  });

  it("drops the link when the skill is removed", async () => {
    const { org, createAgent, publish } = await setup();
    const agent = await createAgent("help-desk");
    const tone = await publish("Tone", agentOnly);
    await org.call("davi", "PUT", `/admin/agents/${agent.id}/skills`, { skillIds: [tone.id] });
    expect((await org.call("davi", "DELETE", `/admin/skills/${tone.id}`)).status).toBe(204);
    expect(CompanyAgent.parse((await org.call("davi", "GET", `/admin/agents/${agent.id}`)).json).skills).toEqual([]);
  });
});
