import {
  ArrowDownIcon,
  ArrowLeftIcon,
  ArrowSquareOutIcon,
  ArrowsClockwiseIcon,
  CalendarBlankIcon,
  CheckIcon,
  CircleNotchIcon,
  DownloadSimpleIcon,
  FileZipIcon,
  FolderOpenIcon,
  LightningIcon,
  ListBulletsIcon,
  MonitorIcon,
  QuestionIcon,
  TrayArrowDownIcon,
  WarningCircleIcon,
} from "@phosphor-icons/react";
import { ChatIcon, ProjectsIcon } from "../../../components/icons.tsx";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useRef, useState, type DragEvent, type ReactNode } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import { HistorySource, type HistoryExportPart, type HistoryImportResult } from "@polen/shared";
import type { MessageKey } from "@polen/shared/i18n";
import { ProviderLogo } from "../../../components/brand.tsx";
import { HelpTip } from "../../../components/help-tip.tsx";
import { chatsPath } from "../../../components/sidebar.tsx";
import { ApiError, api } from "../../../lib/api.ts";
import { useI18n } from "../../../lib/i18n.tsx";
import { PlainScreen } from "../../../phone/plain-screen.tsx";
import { keys } from "../../../lib/queries.ts";
import { runningDesktop } from "../../desktop-release/release.ts";
import { useMacs } from "../../this-mac/api.ts";
import { personalizeApi, personalizeKeys } from "../api.ts";
import { emphasisParts } from "../memory/emphasis.ts";
import { ImportGuideDialog } from "../memory/import-guide.tsx";
import "./bring.css";

const sourceNames: Record<HistorySource, string> = { claude: "Claude", chatgpt: "ChatGPT" };
const sourceLogos: Record<HistorySource, "claude_code" | "openai"> = { claude: "claude_code", chatgpt: "openai" };
const sourceSites: Record<HistorySource, string> = {
  claude: "https://claude.ai/settings/data-privacy-controls",
  chatgpt: "https://chatgpt.com/#settings/DataControls",
};
const historyErrors = new Set(["too_large", "unreadable", "no_chats", "export_manifest", "missing_file"]);
const coworkErrors = new Set(["denied_on_mac", "mac_outdated", "mac_unavailable"]);
const skillErrors = new Set([
  "too_large",
  "unreadable",
  "no_skill",
  "bad_frontmatter",
  "name_taken",
  "company_blocked",
]);
const maxHistoryFiles = 20;

type FileRow = {
  id: number;
  name: string;
  kind: "history" | "skill";
  state: "running" | "done" | "parts" | "failed";
  detail: string | null;
  parts: HistoryExportPart[];
};

type Totals = { chats: number; skipped: number; projects: number; cowork: number; skills: number };

type CoworkState =
  { state: "idle" } | { state: "running" } | { state: "done"; count: number } | { state: "failed"; code: string };

type PillState = "todo" | "here" | "running" | "parts" | "done" | "failed";

const emptyTotals: Totals = { chats: 0, skipped: 0, projects: 0, cowork: 0, skills: 0 };

function Emphasized({ text }: { text: string }) {
  return (
    <>
      {emphasisParts(text).map((part, index) =>
        part.strong ? <b key={index}>{part.text}</b> : <span key={index}>{part.text}</span>,
      )}
    </>
  );
}

function errorCode(error: unknown): string {
  return error instanceof ApiError ? error.code : "failed";
}

function isSkillFile(file: File): boolean {
  return /\.skill$/i.test(file.name);
}

function Pill({ state, children }: { state: PillState; children: ReactNode }) {
  const tone =
    state === "done" ? "ok" : state === "running" || state === "parts" ? "run" : state === "failed" ? "bad" : "todo";
  return (
    <span className={`bring-pill ${tone}`}>
      {state === "done" ? <CheckIcon size={12} weight="bold" aria-hidden="true" /> : null}
      {state === "running" ? <CircleNotchIcon size={12} className="spin" aria-hidden="true" /> : null}
      {children}
    </span>
  );
}

function ChecklistRow({
  icon,
  tone,
  title,
  pill,
  children,
}: {
  icon: ReactNode;
  tone: "sky" | "lilac" | "water";
  title: string;
  pill: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="bring-row">
      <span className={`bring-tile ${tone}`} aria-hidden="true">
        {icon}
      </span>
      <div className="bring-row-text">
        <div className="bring-row-title">
          {title}
          {pill}
        </div>
        {children}
      </div>
    </div>
  );
}

export function BringScreen() {
  const { t, plural, number } = useI18n();
  const navigate = useNavigate();
  const client = useQueryClient();
  const [params, setParams] = useSearchParams();
  const parsedSource = HistorySource.safeParse(params.get("from"));
  const source: HistorySource = parsedSource.success ? parsedSource.data : "claude";
  const sourceName = sourceNames[source];
  const picker = useRef<HTMLInputElement>(null);
  const nextId = useRef(0);
  const [rows, setRows] = useState<FileRow[]>([]);
  const [totals, setTotals] = useState<Totals>(emptyTotals);
  const [cowork, setCowork] = useState<CoworkState>({ state: "idle" });
  const [dragging, setDragging] = useState(false);
  const [guide, setGuide] = useState({ open: false, session: 0 });
  const me = useQuery({ queryKey: keys.me, queryFn: api.me, retry: false });
  const macs = useMacs(source === "claude");
  const local = me.data?.mode === "local";
  const linkedMacs = me.data?.mode === "server" ? (macs.data ?? []) : [];
  const insideDesktop = runningDesktop() !== null;

  const update = (id: number, patch: Partial<FileRow>) =>
    setRows((current) => current.map((row) => (row.id === id ? { ...row, ...patch } : row)));
  const add = (row: Omit<FileRow, "id">) => {
    const id = nextId.current++;
    setRows((current) => [...current, { ...row, id }]);
    return id;
  };
  const addResult = (result: HistoryImportResult) => {
    setTotals((current) => ({
      ...current,
      chats: current.chats + Math.max(0, result.imported + (result.updated ?? 0) - (result.cowork ?? 0)),
      skipped: current.skipped + result.skipped,
      projects: current.projects + (result.projects ?? 0),
      cowork: current.cowork + (result.cowork ?? 0),
    }));
    void client.invalidateQueries({ queryKey: ["conversations"] });
    if (result.projects) void client.invalidateQueries({ queryKey: ["projects"] });
    void client.invalidateQueries({ queryKey: ["data-summary"] });
  };

  const bringSkills = async (files: File[]) => {
    for (const file of files) {
      const id = add({ name: file.name, kind: "skill", state: "running", detail: null, parts: [] });
      try {
        const result = await personalizeApi.importSkillZip(file);
        const names = result.skills.map((skill) => skill.name);
        if (names.length === 0) {
          const problem = result.skipped[0]?.problem;
          update(id, {
            state: "failed",
            detail:
              problem && problem !== "no_skill"
                ? t(`skills.problem.${problem}` as MessageKey, { path: file.name })
                : t("bring.file.notSkill"),
          });
          continue;
        }
        update(id, { state: "done", detail: names.map((name) => t("bring.file.skill", { name })).join(" · ") });
        setTotals((current) => ({ ...current, skills: current.skills + names.length }));
      } catch (error) {
        const code = errorCode(error);
        update(id, {
          state: "failed",
          detail: t((skillErrors.has(code) ? `skills.error.${code}` : "prefs.saveFailed") as MessageKey),
        });
      }
    }
    void client.invalidateQueries({ queryKey: personalizeKeys.skills });
  };

  const bringHistory = async (files: File[]) => {
    const chosen = files.slice(0, maxHistoryFiles);
    const name = chosen.map((file) => file.name).join(", ");
    const id = add({ name, kind: "history", state: "running", detail: null, parts: [] });
    try {
      const result = await personalizeApi.importHistory(source, chosen);
      if (result.exportParts?.length) {
        update(id, {
          state: "parts",
          detail: plural("bring.file.manifest", result.exportParts.length),
          parts: result.exportParts,
        });
        return;
      }
      addResult(result);
      update(id, { state: "done", detail: t("bring.file.history", { source: sourceName }) });
    } catch (error) {
      const code = errorCode(error);
      update(id, {
        state: "failed",
        detail: t((historyErrors.has(code) ? `memory.importError.${code}` : "prefs.saveFailed") as MessageKey),
      });
    }
  };

  const receive = (list: FileList | File[] | null) => {
    const files = Array.from(list ?? []);
    if (files.length === 0) return;
    const skills = files.filter(isSkillFile);
    const history = files.filter((file) => !isSkillFile(file));
    if (skills.length > 0) void bringSkills(skills);
    if (history.length > 0) void bringHistory(history);
  };

  const bringCowork = async (deviceId: string | null) => {
    setCowork({ state: "running" });
    try {
      const result = deviceId
        ? await personalizeApi.importCoworkFrom(deviceId)
        : await personalizeApi.importCoworkHere();
      addResult(result);
      setCowork({ state: "done", count: result.cowork ?? 0 });
    } catch (error) {
      setCowork({ state: "failed", code: errorCode(error) });
    }
  };

  const onDrop = (event: DragEvent) => {
    event.preventDefault();
    setDragging(false);
    receive(event.dataTransfer.files);
  };

  const running = rows.some((row) => row.state === "running") || cowork.state === "running";
  const pendingParts = rows.filter((row) => row.state === "parts").flatMap((row) => row.parts);
  const chatsIn = totals.chats + totals.skipped + totals.projects;
  const finished = chatsIn > 0 && !running && pendingParts.length === 0;
  const historyRunning = rows.some((row) => row.kind === "history" && row.state === "running");
  const skillsRunning = rows.some((row) => row.kind === "skill" && row.state === "running");

  const chatsPill: PillState = historyRunning
    ? "running"
    : chatsIn > 0
      ? "done"
      : pendingParts.length > 0
        ? "parts"
        : "todo";
  const canBringCowork = local || linkedMacs.length > 0;
  const coworkPill: PillState =
    cowork.state === "running"
      ? "running"
      : cowork.state === "failed"
        ? "failed"
        : cowork.state === "done" || totals.cowork > 0
          ? "done"
          : canBringCowork
            ? "here"
            : "todo";
  const skillsPill: PillState = skillsRunning ? "running" : totals.skills > 0 ? "done" : "todo";

  const pillText = (state: PillState, parts = 0) =>
    state === "parts" ? plural("bring.state.parts", parts) : t(`bring.state.${state}` as MessageKey);

  const counts = [
    { key: "chats", value: totals.chats, label: "bring.count.chats" },
    { key: "projects", value: totals.projects, label: "bring.count.projects" },
    { key: "cowork", value: totals.cowork, label: "bring.count.cowork" },
    { key: "skills", value: totals.skills, label: "bring.count.skills" },
  ] as const;

  const coworkButtons = local ? (
    <button type="button" className="btn sm p" disabled={running} onClick={() => void bringCowork(null)}>
      <ArrowDownIcon size={14} weight="bold" aria-hidden="true" />
      {t("bring.cowork.bringHere")}
    </button>
  ) : (
    linkedMacs.map((mac) => (
      <button
        key={mac.id}
        type="button"
        className="btn sm p"
        disabled={running}
        onClick={() => void bringCowork(mac.id)}
      >
        <ArrowDownIcon size={14} weight="bold" aria-hidden="true" />
        {insideDesktop && linkedMacs.length === 1
          ? t("bring.cowork.bringHere")
          : t("bring.cowork.bringFrom", { name: mac.name })}
      </button>
    ))
  );

  const sourceSwitch = (
    <div className="bring-seg" role="radiogroup" aria-label={t("bring.source")}>
      {(["claude", "chatgpt"] as const).map((item) => (
        <button
          key={item}
          type="button"
          role="radio"
          aria-checked={item === source}
          className={item === source ? "on" : undefined}
          disabled={running}
          onClick={() => setParams({ from: item }, { replace: true })}
        >
          <span className={item === "claude" ? "claude-tint" : undefined}>
            <ProviderLogo provider={sourceLogos[item]} size={16} />
          </span>
          {sourceNames[item]}
        </button>
      ))}
    </div>
  );

  return (
    <PlainScreen className="bring-main" title={t("bring.title")} parent="/settings">
      <div className="top b bring-top">
        <button type="button" className="ib" aria-label={t("bring.back")} onClick={() => navigate(-1)}>
          <ArrowLeftIcon size={18} />
        </button>
        <h1 className="bring-title">{t("bring.title")}</h1>
        <span className="sp" />
        {sourceSwitch}
      </div>
      <input
        ref={picker}
        type="file"
        className="sr-only"
        accept=".zip,.json,.skill,application/zip,application/json"
        multiple
        aria-label={t("bring.drop.label", { source: sourceName })}
        onChange={(event) => {
          receive(event.target.files);
          event.target.value = "";
        }}
      />
      <div className="bring-grid">
        <div
          className={`bring-left${dragging ? " dragging" : ""}`}
          onDragOver={(event) => {
            event.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={onDrop}
        >
          {finished ? (
            <>
              <section className="bring-done" aria-live="polite">
                <span className="bring-done-check" aria-hidden="true">
                  <CheckIcon size={26} weight="bold" />
                </span>
                <h2>{t("bring.summary.title", { source: sourceName })}</h2>
                <p className="bring-sub">{t("bring.summary.text")}</p>
                <div className="bring-counts">
                  {counts
                    .filter((count) => count.value > 0)
                    .map((count) => (
                      <div key={count.key} className="bring-count">
                        <b>{number(count.value)}</b>
                        <span>{plural(count.label, count.value)}</span>
                      </div>
                    ))}
                </div>
                <div className="bring-acts">
                  <Link className="btn p" to={chatsPath}>
                    <ChatIcon size={16} aria-hidden="true" />
                    {t("bring.summary.openChats")}
                  </Link>
                  {totals.projects > 0 ? (
                    <Link className="btn" to="/projects">
                      <ProjectsIcon size={16} aria-hidden="true" />
                      {t("bring.summary.openProjects")}
                    </Link>
                  ) : null}
                </div>
              </section>
              <p className="bring-note">
                <CalendarBlankIcon size={16} aria-hidden="true" />
                <span>{t("bring.later")}</span>
              </p>
            </>
          ) : rows.length === 0 ? (
            <section className="bring-drop">
              <span className="bring-drop-icon" aria-hidden="true">
                <TrayArrowDownIcon size={26} weight="bold" />
              </span>
              <h2>{t("bring.drop.title", { source: sourceName })}</h2>
              <p>{t(source === "claude" ? "bring.drop.textClaude" : "bring.drop.textChatgpt")}</p>
              <button type="button" className="btn" onClick={() => picker.current?.click()}>
                <FolderOpenIcon size={16} aria-hidden="true" />
                {t("bring.drop.pick")}
              </button>
            </section>
          ) : (
            <>
              <div className="bring-strip">
                <TrayArrowDownIcon size={18} weight="bold" aria-hidden="true" />
                <span>{t("bring.drop.more")}</span>
                <span className="sp" />
                <button type="button" className="btn sm" onClick={() => picker.current?.click()}>
                  {t("bring.drop.pick")}
                </button>
              </div>
              <ul className="bring-files" aria-live="polite">
                {rows.map((row) => (
                  <li key={row.id} className="bring-file">
                    <span className="bring-file-icon" aria-hidden="true">
                      {row.kind === "skill" ? (
                        <LightningIcon size={18} weight="bold" />
                      ) : row.state === "parts" ? (
                        <ListBulletsIcon size={18} weight="bold" />
                      ) : (
                        <FileZipIcon size={18} weight="bold" />
                      )}
                    </span>
                    <div className="bring-file-text">
                      <div className="bring-file-name">{row.name}</div>
                      {row.detail ? (
                        <div className="bring-file-detail">
                          <Emphasized text={row.detail} />
                        </div>
                      ) : null}
                      {row.parts.length > 0 ? (
                        <div className="bring-file-parts">
                          {row.parts.map((part) => (
                            <a
                              key={part.url}
                              className="btn sm"
                              href={part.url}
                              target="_blank"
                              rel="noopener noreferrer"
                            >
                              <DownloadSimpleIcon size={14} aria-hidden="true" />
                              {part.filename}
                            </a>
                          ))}
                        </div>
                      ) : null}
                    </div>
                    <Pill state={row.state}>{pillText(row.state, row.parts.length)}</Pill>
                  </li>
                ))}
              </ul>
            </>
          )}
          {finished ? null : (
            <p className="bring-note">
              <ArrowsClockwiseIcon size={16} aria-hidden="true" />
              <span>{t("bring.again", { source: sourceName })}</span>
            </p>
          )}
        </div>
        <section className="bring-what" aria-labelledby="bring-what-title">
          <div className="bring-what-head">
            <h2 id="bring-what-title">{t("bring.checklist", { source: sourceName })}</h2>
            <button
              type="button"
              className="ib"
              aria-label={t("bring.how", { source: sourceName })}
              title={t("bring.how", { source: sourceName })}
              aria-haspopup="dialog"
              onClick={() => setGuide((current) => ({ open: true, session: current.session + 1 }))}
            >
              <QuestionIcon size={16} />
            </button>
          </div>
          <ChecklistRow
            icon={<ChatIcon size={19} weight="fill" />}
            tone="sky"
            title={t(source === "claude" ? "bring.chats.titleClaude" : "bring.chats.titleChatgpt")}
            pill={<Pill state={chatsPill}>{pillText(chatsPill, pendingParts.length)}</Pill>}
          >
            {chatsPill === "done" ? (
              <p className="bring-row-how">{historyText(totals, plural)}</p>
            ) : chatsPill === "parts" ? (
              <p className="bring-row-how">{t("bring.chats.parts")}</p>
            ) : (
              <>
                <p className="bring-row-how">
                  <Emphasized text={t(source === "claude" ? "bring.chats.howClaude" : "bring.chats.howChatgpt")} />
                </p>
                <div className="bring-row-acts">
                  <a className="btn sm" href={sourceSites[source]} target="_blank" rel="noopener noreferrer">
                    <ArrowSquareOutIcon size={14} aria-hidden="true" />
                    {t("bring.chats.open", { source: sourceName })}
                  </a>
                </div>
              </>
            )}
          </ChecklistRow>
          {source === "claude" ? (
            <>
              <ChecklistRow
                icon={<MonitorIcon size={19} weight="fill" />}
                tone="lilac"
                title={t("bring.cowork.title")}
                pill={<Pill state={coworkPill}>{pillText(coworkPill)}</Pill>}
              >
                {coworkPill === "done" ? (
                  <p className="bring-row-how">
                    {totals.cowork > 0 ? plural("bring.cowork.done", totals.cowork) : t("bring.cowork.none")}
                  </p>
                ) : cowork.state === "running" ? (
                  <p className="bring-row-how" role="status">
                    {t("bring.cowork.asking")}
                  </p>
                ) : (
                  <>
                    {cowork.state === "failed" ? (
                      <p className="bring-row-how err" role="alert">
                        <WarningCircleIcon size={14} aria-hidden="true" />
                        {t(
                          (coworkErrors.has(cowork.code)
                            ? `bring.cowork.error.${cowork.code}`
                            : "bring.cowork.error.other") as MessageKey,
                        )}
                      </p>
                    ) : null}
                    <p className="bring-row-how">
                      {t(
                        local
                          ? "bring.cowork.howHere"
                          : canBringCowork
                            ? "bring.cowork.howLinked"
                            : "bring.cowork.howBrowser",
                      )}
                    </p>
                    <div className="bring-row-acts">
                      {canBringCowork ? (
                        coworkButtons
                      ) : (
                        <>
                          <Link className="btn sm" to="/settings/devices">
                            <DownloadSimpleIcon size={14} aria-hidden="true" />
                            {t("bring.cowork.app")}
                          </Link>
                          <button type="button" className="bring-link" onClick={() => picker.current?.click()}>
                            {t("bring.cowork.folder")}
                          </button>
                          <HelpTip label={t("bring.cowork.folder")}>
                            <p>{t("bring.cowork.folderHelp")}</p>
                          </HelpTip>
                        </>
                      )}
                    </div>
                  </>
                )}
              </ChecklistRow>
              <ChecklistRow
                icon={<LightningIcon size={19} weight="fill" />}
                tone="water"
                title={t("bring.skills.title")}
                pill={<Pill state={skillsPill}>{pillText(skillsPill)}</Pill>}
              >
                {skillsPill === "done" ? (
                  <p className="bring-row-how">
                    {plural("bring.skills.done", totals.skills)}{" "}
                    <button type="button" className="bring-link" onClick={() => picker.current?.click()}>
                      {t("bring.skills.more")}
                    </button>
                  </p>
                ) : (
                  <p className="bring-row-how">{t("bring.skills.how")}</p>
                )}
              </ChecklistRow>
            </>
          ) : null}
        </section>
      </div>
      <ImportGuideDialog
        key={guide.session}
        open={guide.open}
        initial={source}
        busy={running}
        onImport={() => {
          picker.current?.click();
          setGuide((current) => ({ ...current, open: false }));
        }}
        onClose={() => setGuide((current) => ({ ...current, open: false }))}
      />
    </PlainScreen>
  );
}

type Plural = ReturnType<typeof useI18n>["plural"];

function historyText(totals: Totals, plural: Plural): string {
  return [
    totals.chats > 0 ? plural("memory.importedChats", totals.chats) : "",
    totals.skipped > 0 ? plural("memory.skippedChats", totals.skipped) : "",
    totals.projects > 0 ? plural("memory.importedProjects", totals.projects) : "",
  ]
    .filter(Boolean)
    .join(" ");
}
