import { XIcon } from "@phosphor-icons/react";
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { useSearchParams } from "react-router";
import type { MessageKey } from "@polen/shared/i18n";
import { SearchIcon } from "../../components/icons.tsx";
import { EmptyState, ErrorState } from "../../components/states.tsx";
import { useI18n } from "../../lib/i18n.tsx";
import { ResultsProblem } from "../files/results-problem.tsx";
import { resultGroups, shownInGroup, type ResultGroup } from "./groups.ts";
import type { MergedResult } from "./merge.ts";
import { Recents } from "./recents.tsx";
import { RowGroup, RowsSkeleton } from "./row-group.tsx";
import { DriveResultRow, LocalResultRow } from "./search-result.tsx";
import { useSearch, type KindFilter, type SearchState } from "./use-search.ts";
import "../files/files.css";
import "./search.css";

const kindFilters: { value: KindFilter; label: MessageKey }[] = [
  { value: "all", label: "drive.search.kind.all" },
  { value: "conversation", label: "drive.search.kind.conversation" },
  { value: "artifact", label: "drive.search.kind.artifact" },
  { value: "project", label: "drive.search.kind.project" },
  { value: "file", label: "drive.search.kind.file" },
];

const typingPauseMs = 200;

function isTypedKey(event: KeyboardEvent): boolean {
  return event.key.length === 1 && event.key !== " " && !event.metaKey && !event.ctrlKey && !event.altKey;
}

function ResultRow({
  result,
  me,
  words,
}: Pick<SearchState, "me"> & { result: MergedResult; words: readonly string[] }) {
  const { t } = useI18n();
  if (result.source === "local") {
    return <LocalResultRow result={result.local} words={words} place={me ? t("drive.search.local") : undefined} />;
  }
  return me ? <DriveResultRow result={result.drive} me={me} words={words} /> : null;
}

function Results({
  search,
  groups,
  label,
  onKind,
}: {
  search: SearchState;
  groups: readonly ResultGroup[] | null;
  label: string;
  onKind: (kind: KindFilter) => void;
}) {
  const { t } = useI18n();
  const { me, words, results } = search;
  const rows = (shown: readonly MergedResult[]) =>
    shown.map((result) => <ResultRow key={result.key} result={result} me={me} words={words} />);
  if (!groups) {
    return (
      <div className="search-group" role="list" aria-label={label}>
        {rows(results)}
      </div>
    );
  }
  return groups.map((group) => {
    const { results: shown, cut } = shownInGroup(group, groups.length > 1);
    const { id, label } = group;
    return (
      <RowGroup
        key={id}
        title={t(label)}
        action={
          cut && id !== "more" ? (
            <button
              type="button"
              className="search-see-all"
              aria-label={t("search.seeAllOf", { group: t(label) })}
              onClick={() => onKind(id)}
            >
              {t("search.seeAll")}
            </button>
          ) : null
        }
      >
        {rows(shown)}
      </RowGroup>
    );
  });
}

export function SearchScreen() {
  const { t, plural } = useI18n();
  const [text, setText] = useState("");
  const [query, setQuery] = useState("");
  const [params, setParams] = useSearchParams();
  const field = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const kind = kindFilters.find((option) => option.value === params.get("kind"))?.value ?? "all";
  const typed = text.trim();

  useEffect(() => {
    const timer = setTimeout(() => setQuery(typed), typed ? typingPauseMs : 0);
    return () => clearTimeout(timer);
  }, [typed]);

  useEffect(() => {
    list.current?.scrollTo({ top: 0 });
  }, [query, kind]);

  const search = useSearch(query, kind, { keepPrevious: true });
  const { me, results, waiting, stale, failed, driveFailed, error, retry } = search;
  const answered = query.length > 0 && !waiting && !failed;
  const ready = answered && !stale && typed === query && results.length > 0;
  const groups = me && kind === "all" ? resultGroups(results) : null;
  const first = (groups ? groups[0]?.results : results)?.[0];
  const firstTitle = first?.source === "local" ? first.local.conversation.title : first?.drive.item.title;
  const listKind = me ? kind : "conversation";
  const listLabel = kindFilters.find((option) => option.value === listKind)?.label ?? "drive.search.kind.all";
  const placeholder = t(me ? "drive.search.placeholder" : "search.placeholder");

  const setKind = (next: KindFilter) => setParams(next === "all" ? {} : { kind: next }, { replace: true });
  const openKind = (next: KindFilter) => {
    setKind(next);
    field.current?.focus();
  };
  const clear = () => {
    setText("");
    setQuery("");
    field.current?.focus();
  };
  const links = () => [...(list.current?.querySelectorAll<HTMLAnchorElement>("a.search-row-link") ?? [])];

  const onFieldKey = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Escape" && text) {
      event.preventDefault();
      clear();
    } else if (event.key === "ArrowDown") {
      const rows = links();
      const next = rows[ready ? 1 : 0] ?? rows[0];
      if (!next) return;
      event.preventDefault();
      next.focus();
    } else if (event.key === "Enter" && typed) {
      event.preventDefault();
      if (ready) links()[0]?.click();
      else setQuery(typed);
    }
  };

  const onListKey = (event: KeyboardEvent<HTMLDivElement>) => {
    const target = event.target;
    if (!(target instanceof HTMLAnchorElement) || !target.matches("a.search-row-link")) return;
    if (event.key === "Escape" || isTypedKey(event)) {
      field.current?.focus();
      return;
    }
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    event.preventDefault();
    const rows = links();
    const next = rows.indexOf(target) + (event.key === "ArrowDown" ? 1 : -1);
    if (next < 0) field.current?.focus();
    else rows[next]?.focus();
  };

  return (
    <main className="main search-screen">
      <h1 className="sr-only">{t("search.title")}</h1>
      <div className="search-col search-head">
        <div className="field search-field">
          <SearchIcon size={18} className="faint" />
          <input
            ref={field}
            autoFocus
            autoComplete="off"
            spellCheck={false}
            placeholder={placeholder}
            aria-label={placeholder}
            value={text}
            onChange={(event) => setText(event.target.value)}
            onKeyDown={onFieldKey}
          />
          {text ? (
            <button
              type="button"
              className="ib search-clear"
              aria-label={t("search.clear")}
              title={t("search.clear")}
              onClick={clear}
            >
              <XIcon size={14} weight="bold" />
            </button>
          ) : null}
        </div>
        {me || query ? (
          <div className="search-filters">
            {me ? (
              <div className="search-kinds" role="group" aria-label={t("drive.search.kind.label")}>
                {kindFilters.map((option) => (
                  <button
                    key={option.value}
                    type="button"
                    className={`chip${option.value === kind ? " on" : ""}`}
                    aria-pressed={option.value === kind}
                    onClick={() => setKind(option.value)}
                  >
                    {t(option.label)}
                  </button>
                ))}
              </div>
            ) : null}
            <span className={results.length > 0 ? "search-count num" : "sr-only"} role="status">
              {answered ? plural("drive.search.count", results.length) : null}{" "}
              {ready ? (
                <span className="sr-only">{t("search.enterOpens", { title: firstTitle || t("chat.untitled") })}</span>
              ) : null}
            </span>
          </div>
        ) : null}
      </div>
      <div className="search-list drive-page" ref={list} onKeyDown={onListKey}>
        <div className={`search-col search-rows${ready ? " ready" : ""}${stale ? " stale" : ""}`} aria-busy={stale}>
          {!query ? <Recents kind={kind} hasDrive={me !== null} /> : null}
          {query && failed ? <ErrorState error={error} onRetry={() => void retry()} /> : null}
          {query && driveFailed && !failed ? (
            <ResultsProblem text={t("drive.search.driveFailed")} onRetry={() => void retry()} />
          ) : null}
          {query && waiting && results.length === 0 ? <RowsSkeleton /> : null}
          {answered && results.length === 0 ? (
            <EmptyState icon={<SearchIcon size={22} />} title={t("search.empty", { query })}>
              <p className="sub2">{t("search.emptyHelp")}</p>
              <div className="row search-empty-actions">
                {kind !== "all" && me ? (
                  <button type="button" className="btn" onClick={() => openKind("all")}>
                    {t("search.everywhere")}
                  </button>
                ) : null}
                <button type="button" className="btn" onClick={clear}>
                  {t("search.clear")}
                </button>
              </div>
            </EmptyState>
          ) : null}
          {query && results.length > 0 ? (
            <Results search={search} groups={groups} label={t(listLabel)} onKind={openKind} />
          ) : null}
        </div>
      </div>
      <div className="search-keys">
        <span>
          <kbd className="kbd">↑</kbd>
          <kbd className="kbd">↓</kbd>
          {t("search.keys.choose")}
        </span>
        <span>
          <kbd className="kbd">↵</kbd>
          {t("search.keys.open")}
        </span>
        <span>
          <kbd className="kbd">esc</kbd>
          {t("search.keys.clear")}
        </span>
      </div>
    </main>
  );
}
