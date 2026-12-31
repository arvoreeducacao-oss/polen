import type { MyCompanySkills, Skill } from "@polen/shared";

export type SkillChoice = {
  key: string;
  name: string;
  description: string;
  origin: "own" | "company";
  alwaysOn: boolean;
};

export type SlashMatch = { start: number; query: string };

const typingSlash = /(^|\s)\/([^\s/]{0,64})$/;

export function slashAt(text: string, caret: number): SlashMatch | null {
  const found = typingSlash.exec(text.slice(0, caret));
  if (!found) return null;
  const query = found[2] ?? "";
  return { start: caret - query.length - 1, query };
}

function byName(a: SkillChoice, b: SkillChoice): number {
  return a.name.localeCompare(b.name);
}

export function skillChoices(own: readonly Skill[], company: MyCompanySkills | null | undefined): SkillChoice[] {
  const fromCompany: SkillChoice[] = (company?.skills ?? [])
    .filter((skill) => skill.mode === "always" || skill.on)
    .map((skill) => ({
      key: `company:${skill.id}`,
      name: skill.name,
      description: skill.description,
      origin: "company",
      alwaysOn: skill.mode === "always",
    }));
  const companyNames = new Set(fromCompany.map((choice) => choice.name.toLowerCase()));
  const ownAllowed = company?.ownSkills ?? true;
  const fromOwn: SkillChoice[] = ownAllowed
    ? own
        .filter((skill) => skill.enabled && !companyNames.has(skill.name.toLowerCase()))
        .map((skill) => ({
          key: `own:${skill.id}`,
          name: skill.name,
          description: skill.description,
          origin: "own",
          alwaysOn: false,
        }))
    : [];
  const invocable = [...fromCompany.filter((choice) => !choice.alwaysOn), ...fromOwn].sort(byName);
  const alwaysOn = fromCompany.filter((choice) => choice.alwaysOn).sort(byName);
  return [...invocable, ...alwaysOn];
}

function matchRank(choice: SkillChoice, needle: string): number {
  const name = choice.name.toLocaleLowerCase();
  if (name.startsWith(needle)) return 0;
  if (name.includes(needle)) return 1;
  if (choice.description.toLocaleLowerCase().includes(needle)) return 2;
  return -1;
}

export function filterSkillChoices(choices: readonly SkillChoice[], query: string): SkillChoice[] {
  const needle = query.trim().toLocaleLowerCase();
  if (!needle) return [...choices];
  return choices
    .map((choice) => ({ choice, rank: matchRank(choice, needle) }))
    .filter((item) => item.rank >= 0)
    .sort((a, b) => a.rank - b.rank)
    .map((item) => item.choice);
}

function replaceSlash(text: string, match: SlashMatch, inserted: string): { text: string; caret: number } {
  const end = match.start + 1 + match.query.length;
  const after = text.slice(end).replace(/^\S*\s*/, "");
  return { text: `${text.slice(0, match.start)}${inserted}${after}`, caret: match.start + inserted.length };
}

export function insertSkill(text: string, match: SlashMatch, name: string): { text: string; caret: number } {
  return replaceSlash(text, match, `/${name} `);
}

export function removeSlash(text: string, match: SlashMatch): { text: string; caret: number } {
  return replaceSlash(text, match, "");
}
