import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { describe, expect, it } from "vitest";
import type { MyCompanySkills, Skill } from "@polen/shared";
import { I18nProvider } from "../lib/i18n.tsx";
import { SkillMenu, type SkillMenuState } from "./skill-menu.tsx";
import {
  filterSkillChoices,
  insertSkill,
  removeSlash,
  skillChoices,
  slashAt,
  type SkillChoice,
} from "./skill-slash.ts";

function ownSkill(name: string, overrides: Partial<Skill> = {}): Skill {
  return {
    id: `skill_${name}`,
    name,
    description: `Use for ${name}`,
    source: "created",
    sourceRef: null,
    enabled: true,
    hasScripts: false,
    files: ["SKILL.md"],
    createdAt: "2026-11-01T00:00:00.000Z",
    updatedAt: "2026-11-01T00:00:00.000Z",
    ...overrides,
  };
}

const northwind: MyCompanySkills = {
  companyName: "Northwind",
  ownSkills: true,
  skills: [
    { id: "cs_brand", name: "brand-voice", description: "Writes in the Northwind tone", mode: "always", on: true },
    { id: "cs_layout", name: "screen-layout", description: "Northwind screen rules", mode: "always", on: true },
    { id: "cs_contracts", name: "contract-summary", description: "Summarizes a contract", mode: "optional", on: true },
    { id: "cs_invoices", name: "invoice-check", description: "Checks an invoice", mode: "optional", on: false },
  ],
};

function render(
  props: { state?: SkillMenuState; choices: SkillChoice[]; total?: number; query?: string },
  locale: "en" | "pt-BR" = "en",
) {
  const noop = () => undefined;
  return renderToStaticMarkup(
    <MemoryRouter>
      <I18nProvider locale={locale}>
        <SkillMenu
          listId="skills"
          state={props.state ?? "ready"}
          total={props.total ?? props.choices.length}
          choices={props.choices}
          query={props.query ?? ""}
          active={0}
          onPick={noop}
          onHover={noop}
          onRetry={noop}
        />
      </I18nProvider>
    </MemoryRouter>,
  );
}

describe("the skills a slash offers", () => {
  it("lists personal skills and the company's turned on skills first, and the always-on ones after them", () => {
    const choices = skillChoices([ownSkill("renewal-email"), ownSkill("old-draft", { enabled: false })], northwind);
    expect(choices.map((choice) => [choice.name, choice.origin, choice.alwaysOn])).toEqual([
      ["contract-summary", "company", false],
      ["renewal-email", "own", false],
      ["brand-voice", "company", true],
      ["screen-layout", "company", true],
    ]);
  });

  it("offers only the company's skills when the company turns personal skills off", () => {
    const choices = skillChoices([ownSkill("renewal-email")], { ...northwind, ownSkills: false });
    expect(choices.map((choice) => choice.name)).toEqual(["contract-summary", "brand-voice", "screen-layout"]);
  });

  it("offers a company's always-on skills even when the person has none of their own", () => {
    const onlyAlways = { ...northwind, skills: northwind.skills.filter((skill) => skill.mode === "always") };
    expect(skillChoices([], onlyAlways).map((choice) => choice.name)).toEqual(["brand-voice", "screen-layout"]);
  });

  it("keeps the company's skill when a personal one has the same name", () => {
    const choices = skillChoices([ownSkill("Brand-Voice")], northwind);
    expect(choices.filter((choice) => choice.name.toLowerCase() === "brand-voice")).toHaveLength(1);
    expect(choices.find((choice) => choice.name === "brand-voice")?.origin).toBe("company");
  });

  it("works without a company", () => {
    expect(skillChoices([ownSkill("renewal-email")], null).map((choice) => choice.name)).toEqual(["renewal-email"]);
  });

  it("filters by name first and by description after", () => {
    const choices = skillChoices([ownSkill("renewal-email")], northwind);
    expect(filterSkillChoices(choices, "br").map((choice) => choice.name)).toEqual(["brand-voice"]);
    expect(filterSkillChoices(choices, "northwind").map((choice) => choice.name)).toEqual([
      "brand-voice",
      "screen-layout",
    ]);
    expect(filterSkillChoices(choices, "SUMM").map((choice) => choice.name)).toEqual(["contract-summary"]);
    expect(filterSkillChoices(choices, "")).toHaveLength(choices.length);
    expect(filterSkillChoices(choices, "zzz")).toEqual([]);
  });
});

describe("typing a slash", () => {
  it("opens at the start of the message or after a space, and not inside a word or a path", () => {
    expect(slashAt("/", 1)).toEqual({ start: 0, query: "" });
    expect(slashAt("Write this /bra", 15)).toEqual({ start: 11, query: "bra" });
    expect(slashAt("and/or", 6)).toBeNull();
    expect(slashAt("/usr/bin", 8)).toBeNull();
    expect(slashAt("/brand-voice ", 13)).toBeNull();
  });

  it("writes the picked skill in place of what was typed", () => {
    const match = slashAt("Draft it /con please", 13);
    expect(match).not.toBeNull();
    if (!match) return;
    expect(insertSkill("Draft it /con please", match, "contract-summary")).toEqual({
      text: "Draft it /contract-summary please",
      caret: 27,
    });
  });

  it("takes the slash out when the picked skill is already on", () => {
    const match = slashAt("Draft it /bra", 13);
    expect(match).not.toBeNull();
    if (!match) return;
    expect(removeSlash("Draft it /bra", match)).toEqual({ text: "Draft it ", caret: 9 });
  });
});

describe("the slash menu", () => {
  it("shows the company's skills, with the always-on ones tagged", () => {
    const html = render({ choices: skillChoices([ownSkill("renewal-email")], northwind) });
    expect(html).toContain('role="listbox"');
    expect(html).toContain("contract-summary");
    expect(html).toContain("renewal-email");
    expect(html).toContain("brand-voice");
    expect(html).toContain("Writes in the Northwind tone");
    expect(html.match(/Always on/g)).toHaveLength(2);
    expect(html).not.toContain("invoice-check");
  });

  it("tags the always-on skills in Portuguese", () => {
    const html = render({ choices: skillChoices([], northwind) }, "pt-BR");
    expect(html).toContain("Sempre ligada");
  });

  it("says there are no skills yet and links to the skills settings", () => {
    const html = render({ choices: [] }, "pt-BR");
    expect(html).toContain("Nenhuma skill ainda");
    expect(html).toContain('href="/settings/skills"');
    expect(html).toContain("Configurações → Skills");
  });

  it("says when nothing matches what was typed", () => {
    const html = render({ choices: [], total: 3, query: "zzz" });
    expect(html).toContain("No skill matches “zzz”");
  });

  it("has a loading and an error state", () => {
    expect(render({ state: "loading", choices: [] })).toContain("Loading skills");
    const failed = render({ state: "error", choices: [] });
    expect(failed).toContain("Couldn&#x27;t load your skills.");
    expect(failed).toContain("Try again");
  });
});
