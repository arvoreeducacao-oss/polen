import type { MyCompanySkill, SkillSource } from "@polen/shared";
import type { MessageKey } from "@polen/shared/i18n";
import { ApiError } from "../../../lib/api.ts";

export const sourceLabels: Record<SkillSource, MessageKey> = {
  created: "skills.sourceCreated",
  zip: "skills.sourceImported",
  folder: "skills.sourceImported",
  url: "skills.sourceLink",
  claude: "skills.sourceClaude",
};

export function skillBody(content: string): string {
  return content.replace(/^\uFEFF?---\r?\n[\s\S]*?\r?\n---\r?\n?/, "");
}

export function companyOrder(skills: MyCompanySkill[]): MyCompanySkill[] {
  return [...skills].sort((a, b) => Number(b.mode === "always") - Number(a.mode === "always"));
}

const saveProblems: Record<string, MessageKey> = {
  bad_frontmatter: "skills.error.bad_frontmatter",
  name_changed: "skills.error.name_changed",
  name_taken: "skills.error.name_taken",
  company_blocked: "skills.error.company_blocked",
};

export function saveProblem(error: unknown): MessageKey {
  return (error instanceof ApiError ? saveProblems[error.code] : undefined) ?? "prefs.saveFailed";
}
