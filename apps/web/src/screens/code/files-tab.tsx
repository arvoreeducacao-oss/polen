import { CaretDownIcon, CaretRightIcon } from "@phosphor-icons/react";
import { ArrowsClockwiseIcon, FileIcon, FolderIcon, TreeStructureIcon } from "../../components/icons.tsx";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import type { FileEntry } from "@polen/shared";
import { EmptyState, ErrorState, Loading } from "../../components/states.tsx";
import { useI18n } from "../../lib/i18n.tsx";
import { codeApi, codeKeys } from "./api.ts";
import { highlight } from "./highlight.ts";

function TreeLevel({
  sessionId,
  path,
  depth,
  selected,
  onSelect,
  version,
}: {
  sessionId: string;
  path: string;
  depth: number;
  selected: string | null;
  onSelect: (path: string) => void;
  version: number;
}) {
  const { t } = useI18n();
  const entries = useQuery({
    queryKey: [...codeKeys.files(sessionId, path), version],
    queryFn: async () => (await codeApi.files(sessionId, path)).entries,
  });
  if (entries.isLoading) {
    return (
      <div className="code-tree-row faint" style={{ paddingLeft: 12 + depth * 14 }}>
        {t("common.loading")}
      </div>
    );
  }
  if (entries.error) {
    return (
      <div className="code-tree-row code-del" style={{ paddingLeft: 12 + depth * 14 }}>
        {t("code.files.failed")}
      </div>
    );
  }
  return (
    <>
      {(entries.data ?? []).map((entry) => (
        <TreeNode
          key={entry.path}
          sessionId={sessionId}
          entry={entry}
          depth={depth}
          selected={selected}
          onSelect={onSelect}
          version={version}
        />
      ))}
    </>
  );
}

function TreeNode({
  sessionId,
  entry,
  depth,
  selected,
  onSelect,
  version,
}: {
  sessionId: string;
  entry: FileEntry;
  depth: number;
  selected: string | null;
  onSelect: (path: string) => void;
  version: number;
}) {
  const [open, setOpen] = useState(false);
  if (entry.type === "directory") {
    return (
      <>
        <button
          type="button"
          className="code-tree-row"
          style={{ paddingLeft: 8 + depth * 14 }}
          aria-expanded={open}
          onClick={() => setOpen((value) => !value)}
        >
          {open ? <CaretDownIcon size={12} /> : <CaretRightIcon size={12} />}
          <FolderIcon size={15} className="muted" />
          <span className="code-ellipsis">{entry.name}</span>
        </button>
        {open ? (
          <TreeLevel
            sessionId={sessionId}
            path={entry.path}
            depth={depth + 1}
            selected={selected}
            onSelect={onSelect}
            version={version}
          />
        ) : null}
      </>
    );
  }
  return (
    <button
      type="button"
      className={`code-tree-row${selected === entry.path ? " on" : ""}`}
      style={{ paddingLeft: 20 + depth * 14 }}
      aria-current={selected === entry.path ? "true" : undefined}
      onClick={() => onSelect(entry.path)}
    >
      <FileIcon size={15} className="muted" />
      <span className="code-ellipsis">{entry.name}</span>
    </button>
  );
}

function Reader({ sessionId, path, version }: { sessionId: string; path: string; version: number }) {
  const { t } = useI18n();
  const file = useQuery({
    queryKey: [...codeKeys.file(sessionId, path), version],
    queryFn: async () => (await codeApi.file(sessionId, path)).file,
  });
  const [html, setHtml] = useState<string | null>(null);
  const dark = document.documentElement.dataset.theme === "dark";

  useEffect(() => {
    setHtml(null);
    const text = file.data?.text;
    if (text === null || text === undefined || text.length > 300_000) return;
    let cancelled = false;
    void highlight(text, path, dark)
      .then((result) => {
        if (!cancelled) setHtml(result);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [file.data, path, dark]);

  if (file.isLoading) return <Loading />;
  if (file.error || !file.data) return <ErrorState error={file.error} onRetry={() => void file.refetch()} />;
  if (file.data.binary) {
    return (
      <EmptyState icon={<FileIcon size={24} />} title={t("code.files.binary")}>
        <p className="sub2 mono">{file.data.path}</p>
      </EmptyState>
    );
  }
  return (
    <div className="code-reader">
      <div className="code-reader-head mono">
        {file.data.path}
        {file.data.truncated ? <span className="faint"> · {t("code.files.truncated")}</span> : null}
      </div>
      {html ? (
        <div className="code-reader-body code-shiki" dangerouslySetInnerHTML={{ __html: html }} />
      ) : (
        <pre className="code-reader-body">{file.data.text}</pre>
      )}
    </div>
  );
}

export function FilesTab({ sessionId, version }: { sessionId: string; version: number }) {
  const { t } = useI18n();
  const [selected, setSelected] = useState<string | null>(null);
  const [refresh, setRefresh] = useState(0);
  const combined = version + refresh;
  return (
    <div className="code-files">
      <nav className="code-tree" aria-label={t("code.tab.files")}>
        <div className="code-tree-head">
          <span className="faint">{t("code.files.title")}</span>
          <span className="sp" />
          <button
            className="ib"
            style={{ width: 26, height: 26 }}
            aria-label={t("code.files.refresh")}
            onClick={() => setRefresh((value) => value + 1)}
          >
            <ArrowsClockwiseIcon size={14} />
          </button>
        </div>
        <TreeLevel
          sessionId={sessionId}
          path=""
          depth={0}
          selected={selected}
          onSelect={setSelected}
          version={combined}
        />
      </nav>
      <div className="code-reader-wrap">
        {selected ? (
          <Reader sessionId={sessionId} path={selected} version={combined} />
        ) : (
          <EmptyState icon={<TreeStructureIcon size={24} />} title={t("code.files.pick")} />
        )}
      </div>
    </div>
  );
}
