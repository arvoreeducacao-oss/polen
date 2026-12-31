import { LightningIcon } from "@phosphor-icons/react";
import { Link } from "react-router";
import type { MessagePart, SkillPart } from "@polen/shared";
import { useI18n } from "../lib/i18n.tsx";

export function skillHref(part: SkillPart): string {
  const key = part.source === "own" ? "selected" : "company";
  return `/settings/skills?${new URLSearchParams({ [key]: part.skillId }).toString()}`;
}

export function SkillUses({ parts }: { parts: MessagePart[] }) {
  const { t } = useI18n();
  const skills = parts.filter((part): part is SkillPart => part.type === "skill");
  if (skills.length === 0) return null;
  return (
    <div className="skill-uses">
      {skills.map((part) => (
        <Link
          key={`${part.source}:${part.skillId}`}
          className="chip skill-use"
          to={skillHref(part)}
          title={t("chat.openSkill", { name: part.name })}
        >
          <LightningIcon size={12} />
          {t("chat.usedSkill", { name: part.name })}
        </Link>
      ))}
    </div>
  );
}
