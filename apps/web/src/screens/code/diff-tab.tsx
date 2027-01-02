import { CaretDownIcon, CaretRightIcon } from "@phosphor-icons/react";
import { GitDiffIcon } from "../../components/icons.tsx";
import { useQuery } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import type { DiffFile, DiffHunk, DiffLine, SessionDiff } from "@polen/shared";
import type { MessageKey } from "@polen/shared/i18n";
import { EmptyState, ErrorState, Loading } from "../../components/states.tsx";
import { useI18n } from "../../lib/i18n.tsx";
import { codeApi, codeKeys } from "./api.ts";

type Mode = "unified" | "split";

export function useSessionDiff(sessionId: string, version: number, running: boolean) {
  return useQuery({
    queryKey: [...codeKeys.diff(sessionId), version],
    queryFn: async () => (await codeApi.diff(sessionId)).diff,
    refetchInterval: running ? 4000 : false,
    placeholderData: (previous) => previous,
  });
}

function UnifiedHunk({ hunk }: { hunk: DiffHunk }) {
  return (
    <>
      <div className="code-diff-row h">
        <span className="ln" />
        <span className="tx">{hunk.header}</span>
      </div>
      {hunk.lines.map((line, index) => (
        <div key={index} className={`code-diff-row ${line.kind === "add" ? "a" : line.kind === "del" ? "d" : ""}`}>
          <span className="ln">{line.newNumber ?? line.oldNumber}</span>
          <span className="tx">
            {line.kind === "add" ? "+" : line.kind === "del" ? "-" : " "}
            {line.text}
          </span>
        </div>
      ))}
    </>
  );
}

type SplitRow = { left: DiffLine | null; right: DiffLine | null };

export function splitRows(lines: DiffLine[]): SplitRow[] {
  const rows: SplitRow[] = [];
  let index = 0;
  while (index < lines.length) {
    const line = lines[index];
    if (!line) break;
    if (line.kind === "context") {
      rows.push({ left: line, right: line });
      index += 1;
      continue;
    }
    const removed: DiffLine[] = [];
    const added: DiffLine[] = [];
    while (lines[index]?.kind === "del") removed.push(lines[index++] as DiffLine);
    while (lines[index]?.kind === "add") added.push(lines[index++] as DiffLine);
    for (let row = 0; row < Math.max(removed.length, added.length); row += 1) {
      rows.push({ left: removed[row] ?? null, right: added[row] ?? null });
    }
  }
  return rows;
}

function SplitHunk({ hunk }: { hunk: DiffHunk }) {
  const cell = (line: DiffLine | null, side: "left" | "right"): ReactNode => {
    if (!line) return <div className="code-diff-row empty" />;
    const changed = side === "left" ? line.kind === "del" : line.kind === "add";
    return (
      <div className={`code-diff-row ${changed ? (side === "left" ? "d" : "a") : ""}`}>
        <span className="ln">{side === "left" ? line.oldNumber : line.newNumber}</span>
        <span className="tx">{line.text}</span>
      </div>
    );
  };
  return (
    <>
      <div className="code-diff-row h">
        <span className="ln" />
        <span className="tx">{hunk.header}</span>
      </div>
      {splitRows(hunk.lines).map((row, index) => (
        <div key={index} className="code-diff-split">
          {cell(row.left, "left")}
          {cell(row.right, "right")}
        </div>
      ))}
    </>
  );
}

function FileBlock({
  file,
  mode,
  open,
  onToggle,
}: {
  file: DiffFile;
  mode: Mode;
  open: boolean;
  onToggle: () => void;
}) {
  const { t } = useI18n();
  return (
    <section className="code-diff-file">
      <button type="button" className="row code-diff-head" aria-expanded={open} onClick={onToggle}>
        {open ? <CaretDownIcon size={12} className="faint" /> : <CaretRightIcon size={12} className="faint" />}
        <span className="mono code-ellipsis" title={file.oldPath ? `${file.oldPath} → ${file.path}` : file.path}>
          {file.oldPath ? `${file.oldPath} → ${file.path}` : file.path}
        </span>
        {file.status !== "modified" ? (
          <span className="tag">{t(`code.diff.status.${file.status}` as MessageKey)}</span>
        ) : null}
        <span className="accent mono code-count">+{file.additions}</span>
        <span className="mono code-count code-del">-{file.deletions}</span>
      </button>
      {open ? (
        <div className="code-diff">
          {file.binary ? (
            <div className="code-diff-note faint">{t("code.diff.binary")}</div>
          ) : file.hunks.length === 0 ? (
            <div className="code-diff-note faint">{t("code.diff.noLines")}</div>
          ) : (
            file.hunks.map((hunk, index) =>
              mode === "split" ? <SplitHunk key={index} hunk={hunk} /> : <UnifiedHunk key={index} hunk={hunk} />,
            )
          )}
          {file.truncated ? <div className="code-diff-note faint">{t("code.diff.truncated")}</div> : null}
        </div>
      ) : null}
    </section>
  );
}

export function DiffTab({
  diff,
  isLoading,
  error,
  onRetry,
}: {
  diff: SessionDiff | undefined;
  isLoading: boolean;
  error: unknown;
  onRetry: () => void;
}) {
  const { t } = useI18n();
  const [mode, setMode] = useState<Mode>("unified");
  const [toggled, setToggled] = useState<Record<string, boolean>>({});

  if (isLoading && !diff) return <Loading />;
  if (error && !diff) return <ErrorState error={error} onRetry={onRetry} />;
  if (!diff) return null;
  if (!diff.available) {
    return (
      <EmptyState
        icon={<GitDiffIcon size={24} />}
        title={t(`code.diff.unavailable.${diff.reason ?? "not_git"}` as MessageKey)}
      >
        <p className="sub2">{t("code.diff.unavailableHelp")}</p>
      </EmptyState>
    );
  }
  if (diff.files.length === 0) {
    return (
      <EmptyState icon={<GitDiffIcon size={24} />} title={t("code.diff.empty")}>
        <p className="sub2">{t("code.diff.emptyHelp", { base: diff.baseBranch ?? "" })}</p>
      </EmptyState>
    );
  }
  const isOpen = (file: DiffFile, index: number) => toggled[file.path] ?? index < 3;
  return (
    <div className="code-diff-wrap">
      <div className="row code-diff-toolbar">
        <span className="faint">{t("code.diff.against", { base: diff.baseBranch ?? "" })}</span>
        <span className="sp" />
        <div className="seg" role="tablist" aria-label={t("code.diff.view")}>
          {(["unified", "split"] as const).map((value) => (
            <button
              key={value}
              type="button"
              role="tab"
              aria-selected={mode === value}
              className={mode === value ? "on" : undefined}
              onClick={() => setMode(value)}
            >
              {t(`code.diff.${value}` as MessageKey)}
            </button>
          ))}
        </div>
      </div>
      {diff.files.map((file, index) => (
        <FileBlock
          key={file.path}
          file={file}
          mode={mode}
          open={isOpen(file, index)}
          onToggle={() => setToggled((current) => ({ ...current, [file.path]: !isOpen(file, index) }))}
        />
      ))}
    </div>
  );
}
