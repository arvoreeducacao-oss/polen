import { PlusIcon } from "@phosphor-icons/react";
import { LightningIcon, PencilSimpleIcon, UploadSimpleIcon } from "../../components/icons.tsx";
import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router";
import type { MyCompanySkill, Skill } from "@polen/shared";
import { useI18n } from "../../lib/i18n.tsx";
import {
  personalizeApi,
  useCompanySkills,
  useCompanySkillSwitch,
  useSkillChange,
  useSkills,
} from "../../screens/personalize/api.ts";
import { ImportSkillForm } from "../../screens/personalize/skills/import-skill-dialog.tsx";
import { NewSkillForm } from "../../screens/personalize/skills/new-skill-dialog.tsx";
import { companyOrder, sourceLabels } from "../../screens/personalize/skills/skill-words.ts";
import { MenuButton } from "../menu-button.tsx";
import { PageFailure } from "../page-parts.tsx";
import { PhoneRoom } from "../room.tsx";
import { useKeptScroll } from "../scroller.ts";
import { Sheet } from "../sheet.tsx";
import { PhoneBlank, PhoneListError, PhoneListSkeleton } from "../states.tsx";
import { feel } from "../touch.ts";
import { SettingsPart } from "./settings-part.tsx";
import { PhoneSkillScreen, skillPath } from "./skill-screen.tsx";
import "./settings.css";

function RowSwitch({
  name,
  on,
  disabled,
  onChange,
}: {
  name: string;
  on: boolean;
  disabled: boolean;
  onChange: () => void;
}) {
  const { t } = useI18n();
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={t("skills.enabled", { name })}
      className="ph-row-switch"
      disabled={disabled}
      onClick={() => {
        feel("pick");
        onChange();
      }}
    >
      <span className="ph-switch" data-on={on} aria-hidden="true" />
    </button>
  );
}

function CompanyRow({ skill, sought }: { skill: MyCompanySkill; sought: boolean }) {
  const { t } = useI18n();
  const change = useCompanySkillSwitch();
  const row = useRef<HTMLDivElement>(null);
  const always = skill.mode === "always";
  const on = always || (change.isPending ? change.variables.on : skill.on);
  const [open, setOpen] = useState(false);
  const stop = useCallback(() => setOpen(false), []);
  useEffect(() => {
    if (sought) row.current?.scrollIntoView({ block: "center" });
  }, [sought]);
  return (
    <div ref={row} className="ph-item ph-skill" aria-current={sought ? "true" : undefined}>
      <button
        type="button"
        className="ph-row-open"
        onClick={() => {
          feel("tap");
          setOpen(true);
        }}
      >
        <span className="ph-item-title ph-cut mono">{skill.name}</span>
        {skill.description ? <span className="ph-item-line ph-two">{skill.description}</span> : null}
        {always ? <span className="ph-item-line">{t("skills.alwaysOn")}</span> : null}
        {change.isError ? (
          <span className="ph-item-line ph-failed" role="alert">
            {t("prefs.saveFailed")}
          </span>
        ) : null}
      </button>
      {always ? null : (
        <RowSwitch
          name={skill.name}
          on={on}
          disabled={change.isPending}
          onChange={() => change.mutate({ id: skill.id, on: !on }, { onError: () => feel("wrong") })}
        />
      )}
      {open ? (
        <Sheet title={skill.name} sub={always ? t("skills.alwaysOn") : undefined} onClose={stop}>
          {skill.description ? <p className="ph-help">{skill.description}</p> : null}
        </Sheet>
      ) : null}
    </div>
  );
}

function OwnRow({ skill, off }: { skill: Skill; off: boolean }) {
  const { t } = useI18n();
  const toggle = useSkillChange((enabled: boolean) => personalizeApi.updateSkill(skill.id, { enabled }));
  return (
    <div className="ph-item ph-skill">
      <Link className="ph-row-open" to={skillPath(skill.id)} draggable={false} onClick={() => feel("tap")}>
        <span className="ph-item-title ph-cut mono">{skill.name}</span>
        <span className="ph-item-line ph-two">{skill.description}</span>
        <span className={toggle.isError ? "ph-item-line ph-failed" : "ph-item-line"}>
          {t(toggle.isError ? "prefs.saveFailed" : sourceLabels[skill.source])}
        </span>
      </Link>
      {off ? null : (
        <RowSwitch
          name={skill.name}
          on={toggle.isPending ? toggle.variables : skill.enabled}
          disabled={toggle.isPending}
          onChange={() => toggle.mutate(!skill.enabled, { onError: () => feel("wrong") })}
        />
      )}
    </div>
  );
}

export function PhoneSkillsScreen() {
  const { t } = useI18n();
  const [params, setParams] = useSearchParams();
  const skills = useSkills();
  const company = useCompanySkills();
  const [adding, setAdding] = useState<"new" | "import" | null>(null);
  const stop = useCallback(() => setAdding(null), []);
  const picked = params.get("selected");
  const loading = skills.isLoading || company.isLoading;
  const companyName = company.data?.companyName ?? null;
  const offAt = company.data?.ownSkills === false ? companyName : null;
  const shared = company.data?.skills ?? [];
  const own = skills.data?.skills ?? [];
  useKeptScroll("settings:skills", !loading && !picked);
  if (picked && !loading) return <PhoneSkillScreen id={picked} edits={params.has("edit")} offAt={offAt} />;
  const added = (id: string | null) => {
    if (!id) return;
    setAdding(null);
    setParams({ selected: id });
  };
  const list =
    own.length > 0 ? (
      <div>
        {own.map((skill) => (
          <OwnRow key={skill.id} skill={skill} off={offAt !== null} />
        ))}
      </div>
    ) : offAt ? null : (
      <PhoneBlank
        icon={<LightningIcon size={30} weight="bold" />}
        title={t("skills.emptyTitle")}
        text={t("skills.emptyHelp")}
      />
    );
  return (
    <PhoneRoom
      refreshes
      parent="/settings"
      actions={
        loading || offAt || !skills.data ? null : (
          <div className="ph-room-duo ph-glass">
            <MenuButton
              label={t("skills.newButton")}
              icon={PlusIcon}
              entries={[
                {
                  id: "new",
                  icon: PencilSimpleIcon,
                  label: t("skills.newButton"),
                  onSelect: () => setAdding("new"),
                },
                {
                  id: "import",
                  icon: UploadSimpleIcon,
                  label: t("skills.importButton"),
                  onSelect: () => setAdding("import"),
                },
              ]}
            />
          </div>
        )
      }
    >
      <h1 className="ph-room-name">{t("settings.skills")}</h1>
      {loading ? (
        <PhoneListSkeleton label={t("common.loading")} />
      ) : !skills.data ? (
        <PhoneListError
          error={skills.error}
          title={t("phoneScreens.settings.skillsFailed")}
          text={t("phoneScreens.agents.failedHelp")}
          onRetry={() => skills.refetch()}
        />
      ) : (
        <>
          {company.data ? null : (
            <PageFailure text={t("skills.companyFailed")} onRetry={() => void company.refetch()} />
          )}
          {companyName && shared.length > 0 ? (
            <SettingsPart
              title={t("company.member.fromCompany", { company: companyName })}
              help={t("skills.companyHelp")}
            >
              {companyOrder(shared).map((skill) => (
                <CompanyRow key={skill.id} skill={skill} sought={skill.id === params.get("company")} />
              ))}
            </SettingsPart>
          ) : null}
          {shared.length > 0 || offAt ? (
            <SettingsPart title={t("skills.yours")}>
              {offAt ? <p className="ph-help">{t("skills.ownOffHelp", { company: offAt })}</p> : null}
              {list}
            </SettingsPart>
          ) : (
            list
          )}
        </>
      )}
      {adding ? (
        <Sheet
          title={t(adding === "new" ? "skills.newTitle" : "skills.importTitle")}
          sub={adding === "import" ? t("skills.importHelp") : undefined}
          onClose={stop}
        >
          {(close) => (
            <div className="ph-settings ph-sheet-form">
              {adding === "new" ? (
                <NewSkillForm onClose={close} onCreated={added} />
              ) : (
                <ImportSkillForm
                  canReadFolders={skills.data?.canReadFolders ?? false}
                  onClose={close}
                  onImported={added}
                />
              )}
            </div>
          )}
        </Sheet>
      ) : null}
    </PhoneRoom>
  );
}
