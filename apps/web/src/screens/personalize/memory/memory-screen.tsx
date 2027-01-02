import {
  BrainIcon,
  CheckIcon,
  CircleNotchIcon,
  PencilSimpleIcon,
  PlusIcon,
  TrashIcon,
  XIcon,
} from "@phosphor-icons/react";
import { SearchIcon } from "../../../components/icons.tsx";
import { useState } from "react";
import type { Memory, MemoryPreferences, MemoryScope } from "@polen/shared";
import type { MessageKey } from "@polen/shared/i18n";
import { EmptyState, ErrorState } from "../../../components/states.tsx";
import { useI18n } from "../../../lib/i18n.tsx";
import { personalizeApi, useMemory, useMemoryChange } from "../api.ts";
import { SettingsPage } from "../settings-layout.tsx";
import { HistoryImport } from "./history-import.tsx";
import { maxMemoryChars, scopeChoices, scopeLabels } from "./scopes.ts";
import { SelectMenu } from "../../../components/select-menu.tsx";
import { SettingRow, SettingSection, SettingSwitch } from "../../../components/setting-row.tsx";
import { MemorySkeleton } from "../settings-skeletons.tsx";

function Toggles({ preferences }: { preferences: MemoryPreferences }) {
  const { t } = useI18n();
  const save = useMemoryChange((patch: Partial<MemoryPreferences>) => personalizeApi.saveMemoryPreferences(patch));
  const rows: { key: "enabled" | "searchHistory"; title: MessageKey; help: MessageKey }[] = [
    { key: "enabled", title: "memory.rememberTitle", help: "memory.rememberHelp" },
    { key: "searchHistory", title: "memory.historySearchTitle", help: "memory.historySearchHelp" },
  ];
  return (
    <SettingSection>
      {rows.map((row) => (
        <SettingRow
          key={row.key}
          label={t(row.title)}
          hint={t(row.help)}
          control={
            <SettingSwitch
              label={t(row.title)}
              checked={preferences[row.key]}
              disabled={save.isPending}
              onChange={(value) => save.mutate({ [row.key]: value })}
            />
          }
        />
      ))}
    </SettingSection>
  );
}

function ScopeSelect({
  value,
  choices,
  onChange,
}: {
  value: MemoryScope;
  choices: MemoryScope[];
  onChange: (scope: MemoryScope) => void;
}) {
  const { t } = useI18n();
  return (
    <SelectMenu
      value={value}
      label={t("memory.scope")}
      style={{ height: 30, minWidth: 150 }}
      groups={[{ options: choices.map((choice) => ({ value: choice, label: t(scopeLabels[choice]) })) }]}
      onChange={onChange}
    />
  );
}

function MemoryRow({ memory }: { memory: Memory }) {
  const { t } = useI18n();
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(memory.text);
  const [scope, setScope] = useState<MemoryScope>(memory.scope);
  const save = useMemoryChange(() => personalizeApi.updateMemory(memory.id, { text: text.trim(), scope }));
  const remove = useMemoryChange(() => personalizeApi.removeMemory(memory.id));

  if (editing) {
    return (
      <div className="li" style={{ flexWrap: "wrap" }}>
        <div className="field" style={{ flex: 1, minWidth: 220 }}>
          <input
            aria-label={t("memory.editLabel")}
            value={text}
            maxLength={maxMemoryChars}
            autoFocus
            onChange={(event) => setText(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && text.trim()) save.mutate(undefined, { onSuccess: () => setEditing(false) });
              if (event.key === "Escape") setEditing(false);
            }}
          />
        </div>
        <ScopeSelect value={scope} onChange={setScope} choices={scopeChoices(memory)} />
        <button
          className="ib"
          style={{ width: 28, height: 28 }}
          aria-label={t("common.save")}
          disabled={!text.trim() || save.isPending}
          onClick={() => save.mutate(undefined, { onSuccess: () => setEditing(false) })}
        >
          {save.isPending ? <CircleNotchIcon size={15} className="spin" /> : <CheckIcon size={15} />}
        </button>
        <button
          className="ib"
          style={{ width: 28, height: 28 }}
          aria-label={t("common.cancel")}
          onClick={() => setEditing(false)}
        >
          <XIcon size={15} />
        </button>
      </div>
    );
  }

  return (
    <div className="li">
      <div style={{ flex: 1, minWidth: 0, fontSize: 13.5 }}>{memory.text}</div>
      {memory.source === "agent" ? (
        <span className="tag">{t(memory.layer === "pending" ? "memory.pending" : "memory.fromAgent")}</span>
      ) : null}
      <span className="tag">{t(scopeLabels[memory.scope])}</span>
      <button
        className="ib"
        style={{ width: 28, height: 28 }}
        aria-label={t("memory.edit", { text: memory.text.slice(0, 40) })}
        onClick={() => {
          setText(memory.text);
          setScope(memory.scope);
          setEditing(true);
        }}
      >
        <PencilSimpleIcon size={15} />
      </button>
      <button
        className="ib"
        style={{ width: 28, height: 28 }}
        aria-label={t("memory.remove", { text: memory.text.slice(0, 40) })}
        disabled={remove.isPending}
        onClick={() => remove.mutate(undefined)}
      >
        {remove.isPending ? <CircleNotchIcon size={15} className="spin" /> : <TrashIcon size={15} />}
      </button>
    </div>
  );
}

function AddMemory() {
  const { t } = useI18n();
  const [text, setText] = useState("");
  const [scope, setScope] = useState<MemoryScope>("everywhere");
  const create = useMemoryChange(() => personalizeApi.createMemory({ text: text.trim(), scope, projectId: null }));
  const submit = () => create.mutate(undefined, { onSuccess: () => setText("") });
  return (
    <div className="li" style={{ flexWrap: "wrap" }}>
      <div className="field" style={{ flex: 1, minWidth: 220 }}>
        <PlusIcon size={14} className="faint" />
        <input
          aria-label={t("memory.addLabel")}
          placeholder={t("memory.addPlaceholder")}
          value={text}
          maxLength={maxMemoryChars}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && text.trim()) submit();
          }}
        />
      </div>
      <ScopeSelect value={scope} onChange={setScope} choices={scopeChoices(null)} />
      <button className="btn sm" disabled={!text.trim() || create.isPending} onClick={submit}>
        {create.isPending ? <CircleNotchIcon size={14} className="spin" /> : null}
        {t("memory.add")}
      </button>
    </div>
  );
}

export function MemoryScreen() {
  const { t, plural } = useI18n();
  const memory = useMemory();
  const [query, setQuery] = useState("");

  return (
    <SettingsPage title={t("settings.memory")}>
      {memory.isLoading ? (
        <MemorySkeleton />
      ) : memory.error || !memory.data ? (
        <ErrorState error={memory.error} onRetry={() => void memory.refetch()} />
      ) : (
        <div className="narrow">
          <Toggles preferences={memory.data.preferences} />
          <div className="row" style={{ marginBottom: 8, flexWrap: "wrap" }}>
            <h2 className="h2">{t("memory.listTitle")}</h2>
            <span className="faint" style={{ fontSize: 12.5 }}>
              {plural("memory.count", memory.data.memories.length)}
            </span>
            <span className="sp" />
            <div className="field" style={{ height: 30, width: 200 }}>
              <SearchIcon size={14} className="faint" />
              <input
                aria-label={t("memory.search")}
                placeholder={t("memory.search")}
                value={query}
                onChange={(event) => setQuery(event.target.value)}
              />
            </div>
          </div>
          <div className="card list">
            <AddMemory />
            {memory.data.memories.length === 0 ? (
              <EmptyState icon={<BrainIcon size={24} />} title={t("memory.emptyTitle")}>
                <p className="sub2">{t("memory.emptyHelp")}</p>
              </EmptyState>
            ) : (
              memory.data.memories
                .filter((item) => item.text.toLowerCase().includes(query.trim().toLowerCase()))
                .map((item) => <MemoryRow key={item.id} memory={item} />)
            )}
          </div>
          {!memory.data.preferences.enabled ? (
            <p className="faint" style={{ fontSize: 12.5, marginTop: 8 }}>
              {t("memory.offNote")}
            </p>
          ) : null}
          <HistoryImport />
        </div>
      )}
    </SettingsPage>
  );
}
