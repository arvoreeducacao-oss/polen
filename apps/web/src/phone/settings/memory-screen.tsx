import { CaretRightIcon, PlusIcon } from "@phosphor-icons/react";
import { BrainIcon, DownloadSimpleIcon, SearchIcon, TrashIcon, TrayArrowDownIcon } from "../../components/icons.tsx";
import { useCallback, useId, useState, type FormEvent } from "react";
import type { Memory, MemoryPreferences, MemoryScope } from "@polen/shared";
import type { MessageKey } from "@polen/shared/i18n";
import { useI18n } from "../../lib/i18n.tsx";
import { exportUrl, personalizeApi, useMemory, useMemoryChange } from "../../screens/personalize/api.ts";
import { maxMemoryChars, memoryFacts, scopeChoices, scopeLabels } from "../../screens/personalize/memory/scopes.ts";
import { useBackCloses } from "../back-guard.tsx";
import { DeleteChoice } from "../chats/chat-actions.tsx";
import { FindLine } from "../find-line.tsx";
import { PhoneRoom } from "../room.tsx";
import { GoRow, OpenRow, SwitchRow } from "../rows.tsx";
import { useKeptScroll } from "../scroller.ts";
import { Segments } from "../segments.tsx";
import { useSheetPages } from "../sheet-pages.tsx";
import { Sheet } from "../sheet.tsx";
import { PhoneBlank, PhoneListError, PhoneListSkeleton } from "../states.tsx";
import { feel } from "../touch.ts";
import { SettingsPart } from "./settings-part.tsx";
import "./settings.css";

const switches: { key: "enabled" | "searchHistory"; title: MessageKey; help: MessageKey }[] = [
  { key: "enabled", title: "memory.rememberTitle", help: "memory.rememberHelp" },
  { key: "searchHistory", title: "memory.historySearchTitle", help: "memory.historySearchHelp" },
];

function Switches({ preferences }: { preferences: MemoryPreferences }) {
  const { t } = useI18n();
  const save = useMemoryChange((patch: Partial<MemoryPreferences>) => personalizeApi.saveMemoryPreferences(patch));
  const shown = save.isPending ? { ...preferences, ...save.variables } : preferences;
  return (
    <>
      <div className="ph-group">
        {switches.map(({ key, title, help }) => (
          <SwitchRow
            key={key}
            label={t(title)}
            line={t(help)}
            on={shown[key]}
            disabled={save.isPending}
            onChange={() => save.mutate({ [key]: !preferences[key] }, { onError: () => feel("wrong") })}
          />
        ))}
      </div>
      {save.isError ? (
        <p className="ph-help" role="alert">
          {t("prefs.saveFailed")}
        </p>
      ) : preferences.enabled ? null : (
        <p className="ph-help">{t("memory.offNote")}</p>
      )}
    </>
  );
}

function MemoryForm({ memory, onDone, onDelete }: { memory: Memory | null; onDone: () => void; onDelete: () => void }) {
  const { t } = useI18n();
  const field = useId();
  const [text, setText] = useState(memory?.text ?? "");
  const [scope, setScope] = useState<MemoryScope>(memory?.scope ?? "everywhere");
  const wanted = text.trim();
  const save = useMemoryChange(() =>
    memory
      ? personalizeApi.updateMemory(memory.id, { text: wanted, scope })
      : personalizeApi.createMemory({ text: wanted, scope, projectId: null }),
  );
  const same = memory !== null && wanted === memory.text && scope === memory.scope;
  const submit = (event: FormEvent) => {
    event.preventDefault();
    save.mutate(undefined, {
      onSuccess: () => {
        feel("done");
        onDone();
      },
      onError: () => feel("wrong"),
    });
  };
  return (
    <form onSubmit={submit}>
      <textarea
        id={field}
        className="ph-field ph-field-tall"
        data-first-focus={memory ? undefined : true}
        aria-label={t(memory ? "memory.editLabel" : "memory.addLabel")}
        placeholder={t("memory.addPlaceholder")}
        value={text}
        maxLength={maxMemoryChars}
        rows={4}
        onChange={(event) => setText(event.target.value)}
      />
      <p className="ph-page-group">{t("memory.scope")}</p>
      <Segments
        label={t("memory.scope")}
        options={scopeChoices(memory).map((value) => ({ value, label: t(scopeLabels[value]) }))}
        value={scope}
        onPick={setScope}
      />
      {save.isError ? (
        <p className="ph-error" role="alert">
          {t("prefs.saveFailed")}
        </p>
      ) : null}
      <button type="submit" className="ph-bt go full" disabled={!wanted || same || save.isPending}>
        {t(memory ? "common.save" : "memory.add")}
      </button>
      {memory ? <OpenRow icon={TrashIcon} label={t("chat.menu.delete")} acts danger onOpen={onDelete} /> : null}
    </form>
  );
}

function MemorySheet({ memory, onClose }: { memory: Memory | null; onClose: () => void }) {
  const { t } = useI18n();
  const { page, open, lead } = useSheetPages<"text" | "delete">("text");
  const remove = useMemoryChange((id: string) => personalizeApi.removeMemory(id));
  const deleting = page === "delete" && memory !== null;
  const title = deleting
    ? t("phoneScreens.settings.forgetQuestion")
    : t(memory ? "memory.editLabel" : "phoneScreens.settings.addMemory");
  return (
    <Sheet title={title} lead={lead} onClose={onClose}>
      {(close) =>
        deleting ? (
          <>
            <p className="ph-page-note">{memory.text}</p>
            <DeleteChoice
              onDone={close}
              onDelete={async () => {
                await remove.mutateAsync(memory.id);
              }}
            />
          </>
        ) : (
          <MemoryForm memory={memory} onDone={close} onDelete={() => open("delete")} />
        )
      }
    </Sheet>
  );
}

export function MemoryRow({ memory, onOpen }: { memory: Memory; onOpen: () => void }) {
  const { t } = useI18n();
  return (
    <button
      type="button"
      className="ph-item"
      aria-haspopup="dialog"
      onClick={() => {
        feel("tap");
        onOpen();
      }}
    >
      <span className="ph-grow">
        <span className="ph-item-title ph-memory-text">{memory.text}</span>
        <span className="ph-item-line">
          {memoryFacts(memory)
            .map((key) => t(key))
            .join(" · ")}
        </span>
      </span>
      <CaretRightIcon size={16} weight="bold" className="ph-faint" aria-hidden="true" />
    </button>
  );
}

function OtherWays() {
  const { t, locale } = useI18n();
  return (
    <SettingsPart title={t("memory.historyTitle")}>
      <div className="ph-group">
        <GoRow icon={TrayArrowDownIcon} label={t("bring.title")} to="/import" />
        <a
          className="ph-item ph-item-slim"
          href={exportUrl(locale)}
          download
          draggable={false}
          onClick={() => feel("tap")}
        >
          <DownloadSimpleIcon size={22} weight="bold" className="ph-item-icon" aria-hidden="true" />
          <span className="ph-grow ph-item-title ph-cut">{t("memory.downloadAll")}</span>
        </a>
      </div>
    </SettingsPart>
  );
}

function MemoryList({ memories, onOpen }: { memories: Memory[]; onOpen: (memory: Memory) => void }) {
  return (
    <div>
      {memories.map((memory) => (
        <MemoryRow key={memory.id} memory={memory} onOpen={() => onOpen(memory)} />
      ))}
    </div>
  );
}

export function PhoneMemoryScreen() {
  const { t } = useI18n();
  const memory = useMemory();
  const [query, setQuery] = useState<string | null>(null);
  const [opened, setOpened] = useState<Memory | "new" | null>(null);
  const finding = query !== null;
  const stopFinding = useCallback(() => setQuery(null), []);
  const close = useCallback(() => setOpened(null), []);
  useBackCloses(finding, stopFinding);
  useKeptScroll("settings:memory", memory.data !== undefined && !finding);
  const memories = memory.data?.memories ?? [];
  const sheet = opened ? <MemorySheet memory={opened === "new" ? null : opened} onClose={close} /> : null;
  if (finding) {
    const wanted = query.trim().toLowerCase();
    const found = memories.filter(({ text }) => text.toLowerCase().includes(wanted));
    return (
      <PhoneRoom
        key="find"
        top={<FindLine label={t("memory.search")} query={query} onQuery={setQuery} onClose={stopFinding} />}
      >
        <h1 className="sr-only">{t("settings.memory")}</h1>
        {found.length > 0 ? (
          <MemoryList memories={found} onOpen={setOpened} />
        ) : (
          <PhoneBlank
            title={t("phoneScreens.search.nothing", { query: query.trim() })}
            text={t("phoneScreens.search.nothingHelp")}
          />
        )}
        {sheet}
      </PhoneRoom>
    );
  }
  return (
    <PhoneRoom
      refreshes
      key="list"
      parent="/settings"
      actions={
        <div className="ph-room-duo ph-glass">
          <button
            type="button"
            aria-label={t("memory.search")}
            disabled={memories.length === 0}
            onClick={() => {
              feel("tap");
              setQuery("");
            }}
          >
            <SearchIcon size={22} weight="bold" aria-hidden="true" />
          </button>
          <button
            type="button"
            aria-label={t("phoneScreens.settings.addMemory")}
            aria-haspopup="dialog"
            disabled={!memory.data}
            onClick={() => {
              feel("tap");
              setOpened("new");
            }}
          >
            <PlusIcon size={22} weight="bold" aria-hidden="true" />
          </button>
        </div>
      }
    >
      <h1 className="ph-room-name">{t("settings.memory")}</h1>
      {memory.isLoading ? (
        <PhoneListSkeleton label={t("common.loading")} />
      ) : !memory.data ? (
        <PhoneListError
          error={memory.error}
          title={t("phoneScreens.settings.memoryFailed")}
          text={t("phoneScreens.settings.memoryFailedHelp")}
          onRetry={() => memory.refetch()}
        />
      ) : (
        <>
          <Switches preferences={memory.data.preferences} />
          <SettingsPart title={t("memory.listTitle")} count={memories.length}>
            {memories.length > 0 ? (
              <MemoryList memories={memories} onOpen={setOpened} />
            ) : (
              <PhoneBlank
                icon={<BrainIcon size={30} weight="bold" />}
                title={t("memory.emptyTitle")}
                text={t("memory.emptyHelp")}
              />
            )}
          </SettingsPart>
          <OtherWays />
        </>
      )}
      {sheet}
    </PhoneRoom>
  );
}
