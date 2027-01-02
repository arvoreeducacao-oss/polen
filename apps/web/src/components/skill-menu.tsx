import { CircleNotchIcon } from "@phosphor-icons/react";
import { LightningIcon, LockSimpleIcon, WarningCircleIcon } from "./icons.tsx";
import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { Link } from "react-router";
import { useI18n } from "../lib/i18n.tsx";
import { personalizeApi, personalizeKeys } from "../screens/personalize/api.ts";
import { skillChoices, type SkillChoice } from "./skill-slash.ts";

export type SkillMenuState = "loading" | "error" | "ready";

export function useSkillChoices(enabled: boolean): {
  state: SkillMenuState;
  choices: SkillChoice[];
  retry: () => void;
} {
  const own = useQuery({ queryKey: personalizeKeys.skills, queryFn: personalizeApi.skills, enabled });
  const company = useQuery({
    queryKey: personalizeKeys.companySkills,
    queryFn: personalizeApi.companySkills,
    enabled,
    retry: 1,
  });
  const choices = useMemo(() => skillChoices(own.data?.skills ?? [], company.data), [own.data, company.data]);
  const ownSettled = own.data !== undefined || own.isError;
  const companySettled = company.data !== undefined || company.isError;
  const failed = own.isError && company.isError;
  const state: SkillMenuState = failed ? "error" : ownSettled && companySettled ? "ready" : "loading";
  return {
    state,
    choices,
    retry: () => {
      void own.refetch();
      void company.refetch();
    },
  };
}

export function skillOptionId(listId: string, index: number): string {
  return `${listId}-${index}`;
}

export function SkillMenu({
  listId,
  state,
  total,
  choices,
  query,
  active,
  onPick,
  onHover,
  onRetry,
}: {
  listId: string;
  state: SkillMenuState;
  total: number;
  choices: readonly SkillChoice[];
  query: string;
  active: number;
  onPick: (choice: SkillChoice) => void;
  onHover: (index: number) => void;
  onRetry: () => void;
}) {
  const { t } = useI18n();
  const keepFocus = (event: { preventDefault: () => void }) => event.preventDefault();
  if (state === "loading") {
    return (
      <div className="skill-menu-note" role="status">
        <CircleNotchIcon size={14} className="spin" />
        {t("composer.skills.loading")}
      </div>
    );
  }
  if (state === "error") {
    return (
      <div className="skill-menu-note err" role="alert">
        <WarningCircleIcon size={14} />
        <span className="skill-menu-note-text">{t("composer.skills.failed")}</span>
        <button type="button" className="btn sm" onMouseDown={keepFocus} onClick={onRetry}>
          {t("common.retry")}
        </button>
      </div>
    );
  }
  if (total === 0) {
    return (
      <div className="skill-menu-empty" role="status">
        <LightningIcon size={18} className="faint" />
        <div className="skill-menu-empty-text">
          <div className="skill-menu-empty-title">{t("skills.emptyTitle")}</div>
          <Link to="/settings/skills" className="skill-menu-link" onMouseDown={keepFocus}>
            {t("composer.skills.addInSettings", { settings: t("settings.title"), skills: t("settings.skills") })}
          </Link>
        </div>
      </div>
    );
  }
  if (choices.length === 0) {
    return (
      <div className="skill-menu-note" role="status">
        {t("composer.skills.noMatch", { query })}
      </div>
    );
  }
  return (
    <ul id={listId} className="skill-menu-list" role="listbox" aria-label={t("composer.skills.list")}>
      {choices.map((choice, index) => (
        <li
          key={choice.key}
          id={skillOptionId(listId, index)}
          role="option"
          aria-selected={index === active}
          className={`skill-menu-row${index === active ? " on" : ""}`}
          data-origin={choice.origin}
          onMouseDown={keepFocus}
          onMouseMove={() => {
            if (index !== active) onHover(index);
          }}
          onClick={() => onPick(choice)}
        >
          <LightningIcon size={16} className={choice.alwaysOn ? "faint" : "accent"} />
          <span className="skill-menu-text">
            <span className="skill-menu-name mono">{choice.name}</span>
            {choice.description ? <span className="skill-menu-description">{choice.description}</span> : null}
          </span>
          {choice.alwaysOn ? (
            <span className="tag skill-menu-tag">
              <LockSimpleIcon size={11} />
              {t("skills.alwaysOn")}
            </span>
          ) : null}
        </li>
      ))}
    </ul>
  );
}
