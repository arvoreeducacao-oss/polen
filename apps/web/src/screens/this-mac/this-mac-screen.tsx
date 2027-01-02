import { TrashIcon } from "@phosphor-icons/react";
import { FolderIcon } from "../../components/icons.tsx";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { executorOps, type ExecutorLogEntry, type ExecutorStatus } from "@polen/shared";
import type { MessageKey } from "@polen/shared/i18n";
import { SettingRow, SettingSection, SettingSwitch } from "../../components/setting-row.tsx";
import { ErrorState } from "../../components/states.tsx";
import { ApiError } from "../../lib/api.ts";
import { useI18n } from "../../lib/i18n.tsx";
import { keyboardPlatform } from "../../lib/keyboard.ts";
import { usePreferences } from "../../lib/queries.ts";
import { SettingsPage } from "../personalize/settings-layout.tsx";
import { QuickAskShortcutField } from "../quick/shortcut-field.tsx";
import { thisMacApi, thisMacKeys } from "./api.ts";
import "./this-mac.css";
import { SettingRowsSkeleton } from "../../components/row-skeletons.tsx";

const folderErrors = new Set(["folder_missing", "folder_not_directory", "folder_too_broad", "too_many_folders"]);

function stateKey(status: ExecutorStatus): MessageKey {
  if (!status.linked) return "executor.thisMac.state.notLinked";
  if (!status.enabled) return "executor.thisMac.state.off";
  return `executor.thisMac.state.${status.state}` as MessageKey;
}

const opLabels: Record<keyof typeof executorOps, MessageKey> = {
  files: "executor.thisMac.op.files",
  run: "executor.thisMac.op.run",
  terminal: "executor.thisMac.op.terminal",
  health: "executor.thisMac.op.health",
  worktree: "executor.thisMac.op.worktree",
  claude: "executor.thisMac.op.claude",
  codex: "executor.thisMac.op.codex",
  local: "executor.thisMac.op.local",
  browser: "executor.thisMac.op.browser",
  history: "executor.thisMac.op.history",
  cowork: "executor.thisMac.op.cowork",
  userBrowserStatus: "executor.thisMac.op.userBrowserStatus",
  userBrowserCall: "executor.thisMac.op.userBrowserCall",
  userBrowserSetup: "executor.thisMac.op.userBrowserSetup",
};

const opKeys = new Map<string, MessageKey>(
  Object.entries(executorOps).map(([name, op]) => [op, opLabels[name as keyof typeof executorOps]]),
);

export function opKey(op: string): MessageKey | null {
  return opKeys.get(op) ?? null;
}

function commandOf(detail: string | null): string | null {
  return detail ? detail.replace(/^(person|mode|engine): /, "") : null;
}

function outcomeKey(entry: ExecutorLogEntry): MessageKey {
  if (entry.outcome === "done") return "executor.thisMac.outcome.done";
  if (entry.outcome === "cancelled" || entry.outcome === "timed_out") return "executor.thisMac.outcome.stopped";
  return "executor.thisMac.outcome.refused";
}

function SwitchCard() {
  const { t } = useI18n();
  const client = useQueryClient();
  const status = useQuery({ queryKey: thisMacKeys.status, queryFn: thisMacApi.status, refetchInterval: 5000 });
  const toggle = useMutation({
    mutationFn: (enabled: boolean) => thisMacApi.setEnabled(enabled),
    onSuccess: (data) => client.setQueryData(thisMacKeys.status, data),
  });
  if (status.isLoading) {
    return (
      <SettingSection>
        <SettingRowsSkeleton rows={1} control="switch" />
      </SettingSection>
    );
  }
  if (status.isError || !status.data) {
    return (
      <SettingSection>
        <ErrorState error={status.error} onRetry={() => void status.refetch()} />
      </SettingSection>
    );
  }
  const executor = status.data.executor;
  const state = executor.enabled && executor.linked ? executor.state : "off";
  return (
    <SettingSection>
      <SettingRow
        label={t("executor.thisMac.switch")}
        hint={t("executor.thisMac.switchHelp")}
        control={
          <SettingSwitch
            label={t("executor.thisMac.switch")}
            checked={executor.enabled}
            disabled={toggle.isPending}
            onChange={(value) => toggle.mutate(value)}
          />
        }
      >
        <div className={`this-mac-state this-mac-state-${state}`} role="status">
          <span className="this-mac-dot" aria-hidden="true" />
          {t(stateKey(executor), { devices: t("devices.title") })}
        </div>
      </SettingRow>
    </SettingSection>
  );
}

function FoldersCard() {
  const { t } = useI18n();
  const client = useQueryClient();
  const [path, setPath] = useState("");
  const folders = useQuery({ queryKey: thisMacKeys.folders, queryFn: thisMacApi.folders });
  const refresh = () => void client.invalidateQueries({ queryKey: thisMacKeys.folders });
  const add = useMutation({
    mutationFn: (value: string) => thisMacApi.addFolder(value),
    onSuccess: () => {
      setPath("");
      refresh();
    },
  });
  const remove = useMutation({ mutationFn: (id: string) => thisMacApi.removeFolder(id), onSuccess: refresh });
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (path.trim()) add.mutate(path.trim());
  };
  const failure = add.error instanceof ApiError && folderErrors.has(add.error.code) ? add.error.code : "unknown";
  return (
    <SettingSection title={t("executor.thisMac.folders")} help={<p>{t("executor.thisMac.foldersHelp")}</p>}>
      {folders.isLoading ? <SettingRowsSkeleton rows={2} /> : null}
      {folders.isError ? <ErrorState error={folders.error} onRetry={() => void folders.refetch()} /> : null}
      {folders.data && folders.data.folders.length === 0 ? (
        <div className="set-row this-mac-empty">{t("executor.thisMac.foldersEmpty")}</div>
      ) : null}
      {(folders.data?.folders ?? []).map((folder) => (
        <div key={folder.id} className="set-row this-mac-folder">
          <FolderIcon size={18} className="faint" aria-hidden="true" />
          <div className="set-text">
            <div className="set-label">{folder.name}</div>
            <div className="set-hint this-mac-path">{folder.path}</div>
          </div>
          <button
            type="button"
            className="ib"
            aria-label={t("executor.thisMac.remove", { name: folder.name })}
            title={t("executor.thisMac.remove", { name: folder.name })}
            disabled={remove.isPending}
            onClick={() => remove.mutate(folder.id)}
          >
            <TrashIcon size={16} />
          </button>
        </div>
      ))}
      <form className="set-row this-mac-add" onSubmit={submit}>
        <div className={`field${add.isError ? " err" : ""}`}>
          <input
            value={path}
            onChange={(event) => setPath(event.target.value)}
            placeholder={t("executor.thisMac.addPlaceholder")}
            aria-label={t("executor.thisMac.addPlaceholder")}
          />
        </div>
        <button type="submit" className="btn p" disabled={!path.trim() || add.isPending}>
          {t("executor.thisMac.add")}
        </button>
        {add.isError ? (
          <div className="help err this-mac-error" role="alert">
            {t(`executor.thisMac.error.${failure}` as MessageKey)}
          </div>
        ) : null}
      </form>
    </SettingSection>
  );
}

function LogCard() {
  const { t, locale } = useI18n();
  const log = useQuery({ queryKey: thisMacKeys.log, queryFn: thisMacApi.log, refetchInterval: 10_000 });
  const time = new Intl.DateTimeFormat(locale, { dateStyle: "short", timeStyle: "short" });
  return (
    <SettingSection title={t("executor.thisMac.log")}>
      {log.isLoading ? <SettingRowsSkeleton rows={3} /> : null}
      {log.isError ? <ErrorState error={log.error} onRetry={() => void log.refetch()} /> : null}
      {log.data && log.data.entries.length === 0 ? (
        <div className="set-row this-mac-empty">{t("executor.thisMac.logEmpty")}</div>
      ) : null}
      {(log.data?.entries ?? []).map((entry) => {
        const key = opKey(entry.op);
        const command = commandOf(entry.detail);
        return (
          <div key={entry.id} className="set-row this-mac-entry">
            <div className="set-text">
              <div className="set-label">{key ? t(key) : entry.op}</div>
              {command ? <div className="set-hint this-mac-what">{command}</div> : null}
            </div>
            <span className="faint this-mac-when">{time.format(new Date(entry.at))}</span>
            <span className={`this-mac-outcome this-mac-outcome-${entry.outcome === "done" ? "done" : "other"}`}>
              {t(outcomeKey(entry))}
            </span>
          </div>
        );
      })}
    </SettingSection>
  );
}

function QuickQuestionCard() {
  const { t } = useI18n();
  const preferences = usePreferences();
  const platform = keyboardPlatform();
  if (!preferences.data) return null;
  return (
    <SettingSection>
      <SettingRow
        label={t("quick.settings.title")}
        hint={t("quick.settings.help")}
        control={<QuickAskShortcutField value={preferences.data.quickAskShortcut} platform={platform} />}
      />
    </SettingSection>
  );
}

export function ThisMacScreen() {
  const { t } = useI18n();
  return (
    <SettingsPage title={t("executor.thisMac.title")} help={<p>{t("executor.thisMac.intro")}</p>}>
      <div className="narrow">
        <SwitchCard />
        <QuickQuestionCard />
        <FoldersCard />
        <LogCard />
      </div>
    </SettingsPage>
  );
}
