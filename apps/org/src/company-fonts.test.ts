import { strToU8, zipSync } from "fflate";
import { afterEach, describe, expect, it } from "vitest";
import { deriveServiceKey } from "@polen/identity";
import { deviceHeaders, signDeviceCall } from "@polen/identity/device";
import { CreatedSkillPublishKey, MyCompany, MyCompanyFonts } from "@polen/shared";
import { openTestOrg, type TestOrg } from "./test-org.ts";

const orgs: TestOrg[] = [];

afterEach(async () => {
  for (const org of orgs.splice(0)) await org.close();
});

const fontCss = `
@font-face { font-family: "Northwind Sans"; font-weight: 400; src: url(fonts/northwind-sans.woff2) format("woff2"); }
@font-face { font-family: "Northwind Sans"; font-weight: 700; src: url(fonts/northwind-sans-bold.woff2) format("woff2"); }
@font-face { font-family: "Remote"; src: url(https://fonts.example.com/remote.woff2); }
`;

function brandPackage(): Uint8Array {
  return zipSync({
    "northwind-brand/SKILL.md": strToU8(
      `---\nname: northwind-brand\ndescription: "Use for every Northwind screen."\n---\n\n# Northwind brand\n`,
    ),
    "northwind-brand/fonts.css": strToU8(fontCss),
    "northwind-brand/fonts/northwind-sans.woff2": new Uint8Array([119, 79, 70, 50, 1]),
    "northwind-brand/fonts/northwind-sans-bold.woff2": new Uint8Array([119, 79, 70, 50, 2]),
  });
}

async function publish(org: TestOrg, token: string): Promise<number> {
  const form = new FormData();
  form.set("settings", JSON.stringify({ mode: "always" }));
  form.set("package", new File([new Uint8Array(brandPackage())], "brand.zip", { type: "application/zip" }));
  const encoded = new Request("http://org.test", { method: "PUT", body: form });
  const response = await org.request("/org/skill-publish/skills/northwind-brand", {
    method: "PUT",
    headers: { authorization: `Bearer ${token}`, "content-type": encoded.headers.get("content-type") ?? "" },
    body: new Uint8Array(await encoded.arrayBuffer()),
  });
  return response.status;
}

describe("company fonts", () => {
  it("lists the fonts a company skill brings, with the file of each face", async () => {
    const org = await openTestOrg({ people: ["iara", "davi"], fixedAdmins: ["davi"] });
    orgs.push(org);
    for (const who of ["iara", "davi"]) MyCompany.parse((await org.call(who, "GET", "/me")).json);
    expect(MyCompanyFonts.parse((await org.call("iara", "GET", "/me/fonts")).json).fonts).toEqual([]);

    const key = CreatedSkillPublishKey.parse(
      (await org.call("davi", "POST", "/admin/skill-publish-keys", { name: "Team hub" })).json,
    );
    expect(await publish(org, key.token)).toBe(201);

    const { fonts } = MyCompanyFonts.parse((await org.call("iara", "GET", "/me/fonts")).json);
    expect(fonts.map((font) => [font.family, font.weight, font.style])).toEqual([
      ["Northwind Sans", "400", "normal"],
      ["Northwind Sans", "700", "normal"],
    ]);
    const skill = (await org.call("iara", "GET", `/me/skills/${fonts[0]?.skillId}`)).json as {
      files: { path: string; sha256: string }[];
    };
    const manifest = new Map(skill.files.map((file) => [file.sha256, file.path]));
    expect(fonts.map((font) => manifest.get(font.sha256))).toEqual([
      "fonts/northwind-sans.woff2",
      "fonts/northwind-sans-bold.woff2",
    ]);
  });

  it("gives the Drive a person's fonts and only the files those fonts name", async () => {
    const org = await openTestOrg({ people: ["iara", "davi"], fixedAdmins: ["davi"] });
    orgs.push(org);
    for (const who of ["iara", "davi"]) MyCompany.parse((await org.call(who, "GET", "/me")).json);
    const key = CreatedSkillPublishKey.parse(
      (await org.call("davi", "POST", "/admin/skill-publish-keys", { name: "Team hub" })).json,
    );
    expect(await publish(org, key.token)).toBe(201);
    const iara = (await org.database.query<{ id: string }>("SELECT id FROM org_people WHERE email LIKE 'iara@%'"))
      .rows[0]?.id as string;
    const read = (target: string, service: "drive" | "gateway" = "drive") =>
      org.request(target, {
        headers: {
          ...deviceHeaders(
            signDeviceCall({
              key: deriveServiceKey(org.master, service),
              device: { kind: "service", name: service },
              method: "GET",
              target,
              body: "",
            }),
          ),
        },
      });

    const { fonts } = MyCompanyFonts.parse(await (await read(`/org/internal/fonts/${iara}`)).json());
    expect(fonts.map((font) => font.weight)).toEqual(["400", "700"]);
    const face = fonts[0];
    const file = await read(`/org/internal/fonts/${iara}/files/${face?.skillId}/${face?.sha256}`);
    expect(file.status).toBe(200);
    expect([...new Uint8Array(await file.arrayBuffer())]).toEqual([119, 79, 70, 50, 1]);

    const skill = (await org.call("iara", "GET", `/me/skills/${face?.skillId}`)).json as {
      files: { path: string; sha256: string }[];
    };
    const notAFont = skill.files.find((entry) => entry.path === "SKILL.md" || entry.path === "fonts.css");
    expect((await read(`/org/internal/fonts/${iara}/files/${face?.skillId}/${notAFont?.sha256}`)).status).toBe(404);
    expect((await read(`/org/internal/fonts/${iara}`, "gateway")).status).toBe(401);
    expect((await org.request(`/org/internal/fonts/${iara}`)).status).toBe(401);
  });
});
