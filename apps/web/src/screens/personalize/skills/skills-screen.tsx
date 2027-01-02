import {
  CircleNotchIcon,
  FileCodeIcon,
  LightningIcon,
  LockSimpleIcon,
  PlusIcon,
  TerminalIcon,
  TrashIcon,
  UploadSimpleIcon,
  WarningCircleIcon,
} from "@phosphor-icons/react";
import { FolderIcon } from "../../../components/icons.tsx";
import { useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router";
import type { MyCompanySkill, MyCompanySkills, Skill, SkillDetail } from "@polen/shared";
import { Markdown } from "../../../components/markdown.tsx";
import { EmptyState, ErrorState, LoadingNote } from "../../../components/states.tsx";
import { useI18n } from "../../../lib/i18n.tsx";
import {
  personalizeApi,
  useCompanySkills,
  useCompanySkillSwitch,
  useSkill,
  useSkillChange,
  useSkills,
} from "../api.ts";
import { SettingsPage } from "../settings-layout.tsx";
import { ImportSkillDialog } from "./import-skill-dialog.tsx";
import { NewSkillDialog } from "./new-skill-dialog.tsx";
import { companyOrder, saveProblem, skillBody, sourceLabels } from "./skill-words.ts";
import { PanelSkeleton } from "../../../components/row-skeletons.tsx";
import { SkillsSkeleton } from "../settings-skeletons.tsx";

function SkillEditor({ skill, onDone }: { skill: SkillDetail; onDone: () => void }) {
  const { t } = useI18n();
  const [content, setContent] = useState(skill.content);
  const save = useSkillChange((text: string) => personalizeApi.updateSkill(skill.id, { content: text }));
  return (
    <div style={{ padding: "14px 16px", display: "flex", flexDirection: "column", gap: 10, flex: 1, minHeight: 0 }}>
      <textarea
        className="settings-textarea mono"
        style={{ flex: 1, minHeight: 320 }}
        spellCheck={false}
        aria-label={t("skills.editLabel", { name: skill.name })}
        value={content}
        onChange={(event) => setContent(event.target.value)}
      />
      {save.isError ? (
        <div className="help err" role="alert">
          <WarningCircleIcon size={14} />
          {t(saveProblem(save.error))}
        </div>
      ) : null}
      <div className="row" style={{ gap: 8 }}>
        <span className="sp" />
        <button className="btn sm" onClick={onDone}>
          {t("common.cancel")}
        </button>
        <button
          className="btn sm p"
          disabled={save.isPending || content === skill.content}
          onClick={() => save.mutate(content, { onSuccess: onDone })}
        >
          {save.isPending ? <CircleNotchIcon size={14} className="spin" /> : null}
          {t("common.save")}
        </button>
      </div>
    </div>
  );
}

function SkillPanel({ id, offAt, onRemoved }: { id: string; offAt: string | null; onRemoved: () => void }) {
  const { t } = useI18n();
  const skill = useSkill(id);
  const [editing, setEditing] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const toggle = useSkillChange((enabled: boolean) => personalizeApi.updateSkill(id, { enabled }));
  const remove = useSkillChange(() => personalizeApi.removeSkill(id));

  if (skill.isLoading)
    return (
      <>
        <PanelSkeleton lines={6} />
        <LoadingNote />
      </>
    );
  if (skill.error || !skill.data)
    return (
      <div className="card" style={{ minHeight: 240, display: "flex" }}>
        <ErrorState error={skill.error} onRetry={() => void skill.refetch()} />
      </div>
    );
  const data = skill.data;

  return (
    <div className="card" style={{ display: "flex", flexDirection: "column", overflow: "hidden" }}>
      <div className="row" style={{ padding: "12px 16px", borderBottom: "1px solid var(--line2)", gap: 10 }}>
        <span
          className="mono"
          style={{ fontSize: 13, flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis" }}
        >
          {data.name} / SKILL.md
        </span>
        <div className="seg" role="tablist">
          <button
            role="tab"
            aria-selected={!editing}
            className={!editing ? "on" : ""}
            onClick={() => setEditing(false)}
          >
            {t("skills.preview")}
          </button>
          <button role="tab" aria-selected={editing} className={editing ? "on" : ""} onClick={() => setEditing(true)}>
            {t("common.edit")}
          </button>
        </div>
        {offAt ? (
          <span className="tag">
            <LockSimpleIcon size={12} />
            {t("skills.ownOff", { company: offAt })}
          </span>
        ) : (
          <button
            className="tog"
            role="switch"
            aria-checked={data.enabled}
            aria-label={t("skills.enabled", { name: data.name })}
            disabled={toggle.isPending}
            onClick={() => toggle.mutate(!data.enabled)}
          />
        )}
      </div>
      {editing ? (
        <SkillEditor key={data.updatedAt} skill={data} onDone={() => setEditing(false)} />
      ) : (
        <div style={{ padding: "18px 22px", fontSize: 13.5, lineHeight: 1.6 }}>
          <p className="muted" style={{ margin: "0 0 12px" }}>
            {data.description}
          </p>
          <Markdown text={skillBody(data.content)} />
          {data.files.length > 0 ? (
            <div className="row" style={{ gap: 6, marginTop: 16, flexWrap: "wrap" }}>
              {data.files.slice(0, 12).map((file) => (
                <span key={file} className="tag">
                  {file.includes("/") ? <FolderIcon size={12} /> : <FileCodeIcon size={12} />}
                  {file}
                </span>
              ))}
              {data.files.length > 12 ? (
                <span className="tag">{t("skills.moreFiles", { count: data.files.length - 12 })}</span>
              ) : null}
            </div>
          ) : null}
          {data.hasScripts ? (
            <div className="notice" style={{ marginTop: 16 }}>
              <TerminalIcon size={18} />
              <div className="nx" style={{ fontSize: 13 }}>
                {t("skills.scriptsNote")}
              </div>
            </div>
          ) : null}
          <div className="row" style={{ marginTop: 18 }}>
            {data.sourceRef ? (
              <span
                className="faint"
                style={{ fontSize: 12, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}
              >
                {t("skills.from", { source: data.sourceRef })}
              </span>
            ) : null}
            <span className="sp" />
            <button
              className="btn sm danger"
              disabled={remove.isPending}
              onClick={() =>
                confirmRemove ? remove.mutate(undefined, { onSuccess: onRemoved }) : setConfirmRemove(true)
              }
            >
              <TrashIcon size={14} />
              {confirmRemove ? t("skills.removeConfirm") : t("common.remove")}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

function SkillRow({ skill, picked, off, onPick }: { skill: Skill; picked: boolean; off: boolean; onPick: () => void }) {
  const { t } = useI18n();
  const lit = skill.enabled && !off;
  return (
    <button className={`li${picked ? " picked" : ""}`} aria-pressed={picked} onClick={onPick}>
      <LightningIcon size={16} className={lit ? "accent" : "faint"} />
      <div className="skill-row-text">
        <div className={`tt mono${lit ? "" : " faint"}`}>{skill.name}</div>
        <div className="dd">{skill.description}</div>
      </div>
      {off ? null : <span className="tag">{skill.enabled ? t(sourceLabels[skill.source]) : t("skills.off")}</span>}
    </button>
  );
}

function CompanySkillRow({ skill, highlighted }: { skill: MyCompanySkill; highlighted: boolean }) {
  const { t } = useI18n();
  const change = useCompanySkillSwitch();
  const row = useRef<HTMLDivElement>(null);
  const always = skill.mode === "always";
  const on = always || (change.isPending ? change.variables.on : skill.on);
  useEffect(() => {
    if (highlighted) row.current?.scrollIntoView({ block: "center" });
  }, [highlighted]);
  return (
    <div ref={row} className={`li${highlighted ? " picked" : ""}`} aria-current={highlighted ? "true" : undefined}>
      <LightningIcon size={16} className={on ? "accent" : "faint"} />
      <div className="skill-row-text">
        <div className={`tt mono${on ? "" : " faint"}`}>{skill.name}</div>
        {skill.description ? <div className="dd skill-row-wrap">{skill.description}</div> : null}
        {change.isError ? (
          <div className="help err" role="alert">
            <WarningCircleIcon size={14} />
            {t("prefs.saveFailed")}
          </div>
        ) : null}
      </div>
      {always ? (
        <span className="tag skills-managed">
          <LockSimpleIcon size={12} />
          {t("skills.alwaysOn")}
        </span>
      ) : (
        <button
          type="button"
          className="tog"
          role="switch"
          aria-checked={on}
          aria-label={t("skills.enabled", { name: skill.name })}
          disabled={change.isPending}
          onClick={() => change.mutate({ id: skill.id, on: !on })}
        />
      )}
    </div>
  );
}

function CompanySkillsSection({
  data,
  company,
  highlightedId,
}: {
  data: MyCompanySkills;
  company: string;
  highlightedId: string | null;
}) {
  const { t } = useI18n();
  const skills = companyOrder(data.skills);
  return (
    <section aria-labelledby="company-skills-title">
      <div className="skills-section-head">
        <h2 className="h2" id="company-skills-title">
          {t("company.member.fromCompany", { company })}
        </h2>
        <span className="tag skills-managed">
          <LockSimpleIcon size={12} />
          {t("company.member.managed")}
        </span>
      </div>
      <div className="card list">
        {skills.map((skill) => (
          <CompanySkillRow key={skill.id} skill={skill} highlighted={skill.id === highlightedId} />
        ))}
      </div>
      <p className="faint skills-section-help">{t("skills.companyHelp")}</p>
    </section>
  );
}

export function SkillsScreen() {
  const { t } = useI18n();
  const skills = useSkills();
  const company = useCompanySkills();
  const [params, setParams] = useSearchParams();
  const [dialog, setDialog] = useState<"import" | "new" | null>(null);
  const list = skills.data?.skills ?? [];
  const selectedId = params.get("selected");
  const selected = list.find((skill) => skill.id === selectedId) ?? list[0] ?? null;
  const pick = (id: string | null) => setParams(id ? { selected: id } : {}, { replace: true });
  const companyName = company.data?.companyName ?? null;
  const offAt = company.data?.ownSkills === false && companyName ? companyName : null;
  const fromCompany = companyName && company.data && company.data.skills.length > 0 ? company.data : null;
  const headed = Boolean(fromCompany || offAt);

  const actions = (
    <>
      <button className="btn sm" onClick={() => setDialog("import")}>
        <UploadSimpleIcon size={14} />
        {t("skills.importButton")}
      </button>
      <button className="btn p sm" onClick={() => setDialog("new")}>
        <PlusIcon size={14} />
        {t("skills.newButton")}
      </button>
    </>
  );

  return (
    <SettingsPage title={t("settings.skills")} help={<p>{t("skills.intro")}</p>} actions={offAt ? undefined : actions}>
      {skills.isLoading || company.isLoading ? (
        <SkillsSkeleton />
      ) : skills.error || !skills.data ? (
        <ErrorState error={skills.error} onRetry={() => void skills.refetch()} />
      ) : (
        <div className="skills-grid">
          <div className="skills-column">
            {company.error && !company.data ? (
              <div className="help err skills-company-error" role="alert">
                <WarningCircleIcon size={14} />
                {t("skills.companyFailed")}
                <button type="button" className="btn sm" onClick={() => void company.refetch()}>
                  {t("common.retry")}
                </button>
              </div>
            ) : null}
            {fromCompany && companyName ? (
              <CompanySkillsSection data={fromCompany} company={companyName} highlightedId={params.get("company")} />
            ) : null}
            <section aria-labelledby={headed ? "own-skills-title" : undefined}>
              {headed ? (
                <div className="skills-section-head">
                  <h2 className="h2" id="own-skills-title">
                    {t("skills.yours")}
                  </h2>
                  {offAt ? (
                    <span className="tag">
                      <LockSimpleIcon size={12} />
                      {t("skills.ownOff", { company: offAt })}
                    </span>
                  ) : null}
                </div>
              ) : null}
              {list.length === 0 ? (
                offAt ? null : (
                  <div className="card">
                    <EmptyState icon={<LightningIcon size={24} />} title={t("skills.emptyTitle")}>
                      <p className="sub2">{t("skills.emptyHelp")}</p>
                    </EmptyState>
                  </div>
                )
              ) : (
                <div className={`card list${offAt ? " skills-off" : ""}`}>
                  {list.map((skill) => (
                    <SkillRow
                      key={skill.id}
                      skill={skill}
                      picked={skill.id === selected?.id}
                      off={Boolean(offAt)}
                      onPick={() => pick(skill.id)}
                    />
                  ))}
                </div>
              )}
              {offAt ? <p className="faint skills-section-help">{t("skills.ownOffHelp", { company: offAt })}</p> : null}
            </section>
          </div>
          {selected ? (
            <div style={{ minWidth: 0 }}>
              <SkillPanel key={selected.id} id={selected.id} offAt={offAt} onRemoved={() => pick(null)} />
            </div>
          ) : null}
        </div>
      )}
      {dialog === "import" ? (
        <ImportSkillDialog
          canReadFolders={skills.data?.canReadFolders ?? false}
          onClose={() => setDialog(null)}
          onImported={(id) => {
            if (id) pick(id);
          }}
        />
      ) : null}
      {dialog === "new" ? (
        <NewSkillDialog
          onClose={() => setDialog(null)}
          onCreated={(id) => {
            setDialog(null);
            pick(id);
          }}
        />
      ) : null}
    </SettingsPage>
  );
}
