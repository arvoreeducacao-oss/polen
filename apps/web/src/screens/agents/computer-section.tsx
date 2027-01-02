import { PlusIcon, XIcon } from "@phosphor-icons/react";
import {
  GlobeIcon,
  HardDrivesIcon,
  IdentificationBadgeIcon,
  PackageIcon,
  ShareNetworkIcon,
  SparkleIcon,
  TerminalWindowIcon,
} from "../../components/icons.tsx";
import { useState, type FormEvent, type ReactNode } from "react";
import {
  WorkloadIdentityAudience,
  maxWorkloadIdentityAudiences,
  type AgentComputer,
  type AgentComputerChoices,
} from "@polen/shared";
import { SelectMenu } from "../../components/select-menu.tsx";
import { useI18n } from "../../lib/i18n.tsx";
import { AgentMark } from "../../phone/agent-mark.tsx";
import { useCompanyConnections } from "../company/queries.ts";
import { useAgentComputer, useAgentModels, usePutAgentComputer, useUpdateAgent } from "./api.ts";
import type { AgentView } from "./model.ts";
import { SaveFailed, SectionHead, Switch } from "./parts.tsx";

const groupsOnly = "groups-only";
const automaticModel = "automatic-model";
const defaultChoice = "default-choice";
const diskSteps = [10, 20, 50, 100, 200, 500, 1000, 2000];

function Line({
  icon,
  title,
  sub,
  trailing,
  failed,
}: {
  icon: ReactNode;
  title: string;
  sub: string;
  trailing: ReactNode;
  failed: boolean;
}) {
  const { t } = useI18n();
  return (
    <div className="ag-line ag-line-place">
      <span className="ag-line-icon" aria-hidden="true">
        {icon}
      </span>
      <span className="ag-line-text">
        <span className="ag-line-title">{title}</span>
        <span className="ag-line-sub">
          {sub}
          {failed ? (
            <>
              {" "}
              <SaveFailed text={t("prefs.saveFailed")} />
            </>
          ) : null}
        </span>
      </span>
      <span className="ag-line-trailing">{trailing}</span>
    </div>
  );
}

function BrowserLine({ agent, canEdit }: { agent: AgentView; canEdit: boolean }) {
  const { t } = useI18n();
  const update = useUpdateAgent(agent.id);
  const on =
    update.isPending && update.variables?.policy?.browser !== undefined
      ? update.variables.policy.browser
      : agent.policy.browser;
  return (
    <Line
      icon={<GlobeIcon size={16} />}
      title={t("agents.computer.browser")}
      sub={t("agents.computer.browserHelp")}
      failed={update.isError}
      trailing={
        <Switch
          on={on}
          label={t("agents.computer.browserFor", { name: agent.name })}
          disabled={!canEdit || update.isPending}
          onChange={(next) => update.mutate({ policy: { browser: next } })}
        />
      }
    />
  );
}

function CommandsLine({ agent, canEdit }: { agent: AgentView; canEdit: boolean }) {
  const { t } = useI18n();
  const update = useUpdateAgent(agent.id);
  const on =
    update.isPending && update.variables?.policy?.commands !== undefined
      ? update.variables.policy.commands
      : agent.policy.commands;
  return (
    <Line
      icon={<TerminalWindowIcon size={16} />}
      title={t("agents.computer.commands")}
      sub={t("agents.computer.commandsHelp")}
      failed={update.isError}
      trailing={
        <Switch
          on={on}
          label={t("agents.computer.commandsFor", { name: agent.name })}
          disabled={!canEdit || update.isPending}
          onChange={(next) => update.mutate({ policy: { commands: next } })}
        />
      }
    />
  );
}

function AiLine({ agent, canEdit }: { agent: AgentView; canEdit: boolean }) {
  const { t } = useI18n();
  const connections = useCompanyConnections(canEdit);
  const update = useUpdateAgent(agent.id);
  const options = [
    { value: groupsOnly, label: t("agents.ai.groupsOnly") },
    ...(connections.data?.connections ?? []).map((connection) => ({ value: connection.id, label: connection.label })),
  ];
  if (agent.connectionId && !options.some((option) => option.value === agent.connectionId)) {
    options.push({ value: agent.connectionId, label: agent.connectionId });
  }
  return (
    <Line
      icon={<AgentMark of="company" size={16} />}
      title={t("agents.ai.title")}
      sub={t("agents.ai.help")}
      failed={update.isError}
      trailing={
        canEdit ? (
          <SelectMenu<string>
            className="chip ag-chip ag-select-chip"
            label={t("agents.ai.for", { name: agent.name })}
            value={agent.connectionId ?? groupsOnly}
            disabled={update.isPending || connections.isLoading}
            groups={[{ options }]}
            onChange={(value) => update.mutate({ connectionId: value === groupsOnly ? null : value })}
          />
        ) : (
          <span className="ag-rule-value">
            {agent.connectionId ? t("agents.ai.chosen") : t("agents.ai.groupsOnly")}
          </span>
        )
      }
    />
  );
}

function ModelLine({ agent, canEdit, canPickAi }: { agent: AgentView; canEdit: boolean; canPickAi: boolean }) {
  const { t } = useI18n();
  const models = useAgentModels(agent);
  const update = useUpdateAgent(agent.id);
  const options = [
    { value: automaticModel, label: t("agents.model.auto") },
    ...(models.data ?? []).map((model) => ({ value: model.id, label: model.label })),
  ];
  if (agent.modelId && !options.some((option) => option.value === agent.modelId)) {
    options.push({ value: agent.modelId, label: agent.modelId });
  }
  return (
    <Line
      icon={<SparkleIcon size={16} />}
      title={t("agents.model.title")}
      sub={
        agent.connectionId
          ? t("agents.model.help")
          : t(canPickAi ? "agents.model.needsAi" : "agents.model.needsAiFromAdmin")
      }
      failed={update.isError}
      trailing={
        canEdit ? (
          <SelectMenu<string>
            className="chip ag-chip ag-select-chip"
            label={t("agents.model.for", { name: agent.name })}
            value={agent.modelId ?? automaticModel}
            disabled={!agent.connectionId || update.isPending || models.isLoading}
            groups={[{ options }]}
            onChange={(value) => update.mutate({ modelId: value === automaticModel ? null : value })}
          />
        ) : (
          <span className="ag-rule-value">{agent.modelId ?? t("agents.model.auto")}</span>
        )
      }
    />
  );
}

type SaveComputer = (change: Partial<AgentComputer>) => void;

function withCurrent(options: { value: string; label: string }[], value: string | null) {
  if (value && !options.some((option) => option.value === value)) options.push({ value, label: value });
  return options;
}

function ChoiceLine({
  icon,
  title,
  sub,
  label,
  value,
  keys,
  defaultLabel,
  busy,
  failed,
  onChange,
}: {
  icon: ReactNode;
  title: string;
  sub: string;
  label: string;
  value: string | null;
  keys: string[];
  defaultLabel: string;
  busy: boolean;
  failed: boolean;
  onChange: (value: string | null) => void;
}) {
  const options = withCurrent(
    [{ value: defaultChoice, label: defaultLabel }, ...keys.map((key) => ({ value: key, label: key }))],
    value,
  );
  return (
    <Line
      icon={icon}
      title={title}
      sub={sub}
      failed={failed}
      trailing={
        options.length > 1 ? (
          <SelectMenu<string>
            className="chip ag-chip ag-select-chip ag-mono-chip"
            label={label}
            value={value ?? defaultChoice}
            disabled={busy}
            groups={[{ options }]}
            onChange={(next) => onChange(next === defaultChoice ? null : next)}
          />
        ) : (
          <span className="ag-rule-value">{defaultLabel}</span>
        )
      }
    />
  );
}

function DiskLine({
  agent,
  computer,
  choices,
  busy,
  failed,
  save,
}: {
  agent: AgentView;
  computer: AgentComputer;
  choices: AgentComputerChoices;
  busy: boolean;
  failed: boolean;
  save: SaveComputer;
}) {
  const { t } = useI18n();
  const floor = computer.diskGi ?? choices.defaultDiskGi ?? 0;
  const sizes = [...new Set([...diskSteps, choices.maxDiskGi])].filter(
    (size) => size > floor && size <= choices.maxDiskGi,
  );
  const options = [
    computer.diskGi === null
      ? {
          value: defaultChoice,
          label: choices.defaultDiskGi
            ? t("agents.computer.diskDefault", { size: String(choices.defaultDiskGi) })
            : t("agents.computer.default"),
        }
      : { value: String(computer.diskGi), label: t("agents.computer.diskSize", { size: String(computer.diskGi) }) },
    ...sizes.map((size) => ({ value: String(size), label: t("agents.computer.diskSize", { size: String(size) }) })),
  ];
  return (
    <Line
      icon={<HardDrivesIcon size={16} />}
      title={t("agents.computer.disk")}
      sub={t("agents.computer.diskHelp")}
      failed={failed}
      trailing={
        <SelectMenu<string>
          className="chip ag-chip ag-select-chip"
          label={t("agents.computer.diskFor", { name: agent.name })}
          value={computer.diskGi === null ? defaultChoice : String(computer.diskGi)}
          disabled={busy || sizes.length === 0}
          groups={[{ options }]}
          onChange={(next) => {
            if (next !== defaultChoice) save({ diskGi: Number(next) });
          }}
        />
      }
    />
  );
}

function IdentityLine({
  agent,
  computer,
  busy,
  failed,
  save,
}: {
  agent: AgentView;
  computer: AgentComputer;
  busy: boolean;
  failed: boolean;
  save: SaveComputer;
}) {
  const { t } = useI18n();
  const [adding, setAdding] = useState(false);
  const [text, setText] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const audiences = computer.identityAudiences;
  const full = audiences.length >= maxWorkloadIdentityAudiences;
  const close = () => {
    setAdding(false);
    setText("");
    setProblem(null);
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const parsed = WorkloadIdentityAudience.safeParse(text);
    if (!parsed.success) return setProblem(t("agents.computer.identityInvalid"));
    if (audiences.includes(parsed.data)) return setProblem(t("agents.computer.identityRepeated"));
    save({ identityAudiences: [...audiences, parsed.data] });
    close();
  };
  return (
    <div className="ag-line ag-line-tall">
      <span className="ag-line-icon" aria-hidden="true">
        <IdentificationBadgeIcon size={16} />
      </span>
      <span className="ag-line-text">
        <span className="ag-line-title">{t("agents.computer.identity")}</span>
        <span className="ag-line-sub">
          {t("agents.computer.identityHelp")}
          {failed ? (
            <>
              {" "}
              <SaveFailed text={t("prefs.saveFailed")} />
            </>
          ) : null}
        </span>
        <span className="ag-ids">
          {audiences.map((audience) => (
            <span key={audience} className="ag-id">
              {audience}
              <button
                type="button"
                className="ag-id-remove"
                aria-label={t("agents.computer.identityRemove", { name: audience })}
                disabled={busy}
                onClick={() => save({ identityAudiences: audiences.filter((item) => item !== audience) })}
              >
                <XIcon size={11} />
              </button>
            </span>
          ))}
          {adding ? (
            <form className="ag-id-form" onSubmit={submit}>
              <input
                className="field ag-id-input"
                value={text}
                autoFocus
                maxLength={128}
                aria-label={t("agents.computer.identityName")}
                placeholder={t("agents.computer.identityName")}
                onChange={(event) => {
                  setText(event.target.value);
                  setProblem(null);
                }}
                onKeyDown={(event) => {
                  if (event.key === "Escape") close();
                }}
                onBlur={() => {
                  if (!text.trim()) close();
                }}
              />
            </form>
          ) : (
            <button
              type="button"
              className="ag-id-add"
              disabled={busy || full}
              aria-label={`${t("agents.computer.identityAdd")} · ${t("agents.computer.identity")} · ${agent.name}`}
              onClick={() => setAdding(true)}
            >
              <PlusIcon size={12} />
              {t("agents.computer.identityAdd")}
            </button>
          )}
        </span>
        {problem ? <SaveFailed text={problem} /> : null}
        {full ? (
          <span className="help">
            {t("agents.computer.identityFull", { count: String(maxWorkloadIdentityAudiences) })}
          </span>
        ) : null}
      </span>
      <span />
    </div>
  );
}

function MachineLines({ agent }: { agent: AgentView }) {
  const { t } = useI18n();
  const answer = useAgentComputer(agent.id, true);
  const put = usePutAgentComputer(agent.id);
  if (answer.isPending) {
    return (
      <Line
        icon={<PackageIcon size={16} />}
        title={t("agents.computer.image")}
        sub={t("agents.computer.loading")}
        failed={false}
        trailing={null}
      />
    );
  }
  if (answer.isError) {
    return (
      <Line
        icon={<PackageIcon size={16} />}
        title={t("agents.computer.image")}
        sub={t("agents.computer.loadFailed")}
        failed={false}
        trailing={
          <button type="button" className="btn sm" onClick={() => void answer.refetch()}>
            {t("common.retry")}
          </button>
        }
      />
    );
  }
  const { choices } = answer.data;
  const computer = put.isPending && put.variables ? put.variables : answer.data.computer;
  const busy = put.isPending;
  const failed = put.isError;
  const save: SaveComputer = (change) => put.mutate({ ...computer, ...change });
  return (
    <>
      <ChoiceLine
        icon={<PackageIcon size={16} />}
        title={t("agents.computer.image")}
        sub={t("agents.computer.imageHelp")}
        label={t("agents.computer.imageFor", { name: agent.name })}
        value={computer.imageKey}
        keys={choices.images}
        defaultLabel={t("agents.computer.default")}
        busy={busy}
        failed={failed}
        onChange={(imageKey) => save({ imageKey })}
      />
      <ChoiceLine
        icon={<ShareNetworkIcon size={16} />}
        title={t("agents.computer.network")}
        sub={t("agents.computer.networkHelp")}
        label={t("agents.computer.networkFor", { name: agent.name })}
        value={computer.networkProfile}
        keys={choices.networkProfiles}
        defaultLabel={t("agents.computer.networkDefault")}
        busy={busy}
        failed={failed}
        onChange={(networkProfile) => save({ networkProfile })}
      />
      <DiskLine agent={agent} computer={computer} choices={choices} busy={busy} failed={failed} save={save} />
      <IdentityLine agent={agent} computer={computer} busy={busy} failed={failed} save={save} />
    </>
  );
}

export function ComputerSection({
  agent,
  canEdit,
  canManage,
}: {
  agent: AgentView;
  canEdit: boolean;
  canManage: boolean;
}) {
  const { t } = useI18n();
  return (
    <section className="ag-sec" data-section="computer" aria-labelledby="ag-sec-computer">
      <SectionHead id="ag-sec-computer" title={t("agents.section.computer")} />
      <div className="card ag-lines">
        <BrowserLine agent={agent} canEdit={canManage} />
        <CommandsLine agent={agent} canEdit={canManage} />
        {canManage ? <MachineLines agent={agent} /> : null}
        <AiLine agent={agent} canEdit={canManage} />
        <ModelLine agent={agent} canEdit={canEdit} canPickAi={canManage} />
      </div>
    </section>
  );
}
