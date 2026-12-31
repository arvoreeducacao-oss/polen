import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { CompanySkill } from "@polen/shared";
import { I18nProvider } from "../../lib/i18n.tsx";
import { SkillPackageField } from "./allowed-screen.tsx";
import type { PickedSkillPackage } from "./skill-package.ts";

const published: CompanySkill = {
  id: "skl-northwind-brand",
  name: "northwind-brand",
  description: "Brand",
  mode: "always",
  audience: { everyone: true },
  publishedAt: "2026-11-20T12:00:00.000Z",
  publishedBy: { id: "per-iara00", name: "Iara Teles" },
  version: 3,
  managed: false,
  files: [
    { path: "logos/logo.png", size: 2048, sha256: "a".repeat(64) },
    { path: "tokens.css", size: 120, sha256: "b".repeat(64) },
  ],
};

function render(
  options: { skill?: CompanySkill; picked?: PickedSkillPackage | null; reading?: boolean },
  locale: "en" | "pt-BR" = "en",
) {
  const noop = () => undefined;
  return renderToStaticMarkup(
    <I18nProvider locale={locale}>
      <SkillPackageField
        {...(options.skill ? { skill: options.skill } : {})}
        picked={options.picked ?? null}
        reading={options.reading ?? false}
        onPick={noop}
        onClear={noop}
      />
    </I18nProvider>,
  );
}

describe("the files of a company skill in the console", () => {
  it("offers a folder or a zip, says the limits, and says how many files a published skill has", () => {
    const empty = render({});
    expect(empty).toContain("Choose a folder");
    expect(empty).toContain("Choose a .skill or .zip");
    expect(empty).toContain("Up to 200 files and 10 MB. Scripts are not accepted.");
    expect(empty).not.toContain(">Clear<");
    expect(render({ skill: published }, "pt-BR")).toContain("2 arquivos publicados. Arquivos novos substituem todos.");
  });

  it("shows the reading, the package picked and what is wrong with a refused one", () => {
    expect(render({ reading: true })).toContain("Reading the files…");
    const archive = new Blob([]);
    const ok = render({
      picked: { ok: true, archive, name: "northwind-brand", description: "Brand", files: 2, bytes: 3 * 1024 * 1024 },
    });
    expect(ok).toContain("northwind-brand: 2 files, 3.0 MB");
    expect(ok).toContain(">Clear<");
    expect(
      render({ picked: { ok: true, archive, name: "notes", description: "", files: 0, bytes: 0 } }, "pt-BR"),
    ).toContain("notes: só o SKILL.md");
    expect(render({ picked: { ok: false, problem: "has_scripts" } })).toContain("Company skills cannot have scripts.");
  });
});
