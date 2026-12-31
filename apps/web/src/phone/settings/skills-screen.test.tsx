import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { describe, expect, it } from "vitest";
import type { MyCompanySkills, SkillDetail } from "@polen/shared";
import { ApiError } from "../../lib/api.ts";
import { I18nProvider } from "../../lib/i18n.tsx";
import { personalizeKeys } from "../../screens/personalize/api.ts";
import { companyOrder, saveProblem, skillBody } from "../../screens/personalize/skills/skill-words.ts";
import { PhoneSkillsScreen } from "./skills-screen.tsx";

const skill: SkillDetail = {
  id: "skill_mail",
  name: "renewal-email",
  description: "Writes the renewal e-mail",
  source: "url",
  sourceRef: "https://skills.northwind.test/renewal",
  enabled: true,
  hasScripts: true,
  files: Array.from({ length: 14 }, (_, index) => `part-${index}.md`),
  createdAt: "2026-03-01T09:00:00.000Z",
  updatedAt: "2026-03-01T09:00:00.000Z",
  content: "---\nname: renewal-email\ndescription: x\n---\nBe short and warm.",
};

const company: MyCompanySkills = {
  companyName: "Northwind",
  ownSkills: true,
  skills: [
    { id: "sums", name: "contract-summary", description: "Sums up a contract", mode: "optional", on: false },
    { id: "voice", name: "brand-voice", description: "The tone of Northwind", mode: "always", on: true },
  ],
};

function render(path: string, options: { own?: SkillDetail[] | null; company?: Partial<MyCompanySkills> } = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retryOnMount: false } } });
  const own = options.own === undefined ? [skill] : options.own;
  if (own) client.setQueryData(personalizeKeys.skills, { skills: own, canReadFolders: false });
  else
    client
      .getQueryCache()
      .build(client, { queryKey: personalizeKeys.skills })
      .setState({ status: "error", error: new Error("no answer"), fetchStatus: "idle" });
  client.setQueryData(personalizeKeys.companySkills, { ...company, ...options.company });
  client.setQueryData(personalizeKeys.skill(skill.id), skill);
  return renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <I18nProvider locale="en">
          <PhoneSkillsScreen />
        </I18nProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const path = "/settings/skills";

describe("the words both screens share", () => {
  it("leaves the top of the file out of the preview", () => {
    expect(skillBody(skill.content)).toBe("Be short and warm.");
  });

  it("puts what is always on first", () => {
    expect(companyOrder(company.skills).map(({ id }) => id)).toEqual(["voice", "sums"]);
  });

  it("names the problems it knows", () => {
    expect(saveProblem(new ApiError(409, "name_taken"))).toBe("skills.error.name_taken");
    expect(saveProblem(new Error("no answer"))).toBe("prefs.saveFailed");
  });
});

describe("the skills on the phone", () => {
  it("lists the ones of the company and then the person's own, each with its switch", () => {
    const html = render(path);
    expect(html.indexOf("brand-voice")).toBeLessThan(html.indexOf("contract-summary"));
    expect(html.indexOf("contract-summary")).toBeLessThan(html.indexOf("renewal-email"));
    expect(html).toContain("Always on");
    expect(html.match(/role="switch"/g)).toHaveLength(2);
    expect(html).toContain('href="/settings/skills?selected=skill_mail"');
  });

  it("cuts what a skill of the company does to two lines, and a touch opens the rest", () => {
    const html = render(path);
    expect(html).toMatch(
      /<button[^>]*class="ph-row-open"[^>]*><span[^>]*>brand-voice<\/span><span class="ph-item-line ph-two">/,
    );
    expect(html).toMatch(/class="ph-item-line ph-two">Sums up a contract/);
  });

  it("keeps the person's own off, with no way to add, when the company does not allow them", () => {
    const html = render(path, { company: { ownSkills: false } });
    expect(html).toContain("allow skills people add");
    expect(html.match(/role="switch"/g)).toHaveLength(1);
    expect(html).not.toContain("New skill");
  });

  it("opens one, with what it says, its files and the way to edit it", () => {
    const html = render(`${path}?selected=skill_mail`);
    expect(html).toContain("Be short and warm.");
    expect(html).toContain("part-11.md");
    expect(html).not.toContain("part-12.md");
    expect(html).toContain('href="/settings/skills?selected=skill_mail&amp;edit=1"');
    expect(html).not.toContain("brand-voice");
  });

  it("edits the whole file, and saves only after a change", () => {
    const html = render(`${path}?selected=skill_mail&edit=1`);
    expect(html).toContain("description: x");
    expect(html).toMatch(/type="submit"[^>]*disabled=""/);
  });

  it("has words for no skill and for a list that did not load", () => {
    expect(render(path, { own: [], company: { skills: [] } })).toContain("No skills yet");
    expect(render(path, { own: null })).toContain("The skills did not open");
  });
});
