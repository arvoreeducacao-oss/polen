import { MagnifyingGlassIcon } from "@phosphor-icons/react";
import { useEffect, useState } from "react";
import { useSearchParams } from "react-router";
import type { MessageKey } from "@polen/shared/i18n";
import { ErrorState, Loading } from "../../components/states.tsx";
import { useI18n } from "../../lib/i18n.tsx";
import { ChatList } from "./chat-list.tsx";
import { DriveResultRow, LocalResultRow } from "./search-result.tsx";
import { useSearch, type KindFilter } from "./use-search.ts";
import "./search.css";

const kindFilters: { value: KindFilter; label: MessageKey }[] = [
  { value: "all", label: "drive.search.kind.all" },
  { value: "conversation", label: "drive.search.kind.conversation" },
  { value: "artifact", label: "drive.search.kind.artifact" },
  { value: "project", label: "drive.search.kind.project" },
  { value: "file", label: "drive.search.kind.file" },
];

export function SearchScreen() {
  const { t, plural } = useI18n();
  const [text, setText] = useState("");
  const [query, setQuery] = useState("");
  const [params, setParams] = useSearchParams();
  const kind = kindFilters.find((option) => option.value === params.get("kind"))?.value ?? "all";
  const setKind = (next: KindFilter) => setParams(next === "all" ? {} : { kind: next }, { replace: true });

  useEffect(() => {
    const timer = setTimeout(() => setQuery(text.trim()), 200);
    return () => clearTimeout(timer);
  }, [text]);

  const { me, words, results, waiting, failed, driveFailed, error, retry } = useSearch(query, kind);

  return (
    <main className="main">
      <div className="col" style={{ paddingTop: 28, flex: 1, display: "flex", flexDirection: "column", minHeight: 0 }}>
        <div className="field" style={{ height: 44, fontSize: 15 }}>
          <MagnifyingGlassIcon size={18} className="faint" />
          <input
            autoFocus
            placeholder={t(me ? "drive.search.placeholder" : "search.placeholder")}
            aria-label={t(me ? "drive.search.placeholder" : "search.placeholder")}
            value={text}
            onChange={(event) => setText(event.target.value)}
          />
        </div>
        {me ? (
          <div className="search-filters">
            <div className="seg" role="radiogroup" aria-label={t("drive.search.kind.label")}>
              {kindFilters.map((option) => (
                <button
                  key={option.value}
                  role="radio"
                  aria-checked={option.value === kind}
                  className={option.value === kind ? "on" : ""}
                  onClick={() => setKind(option.value)}
                >
                  {t(option.label)}
                </button>
              ))}
            </div>
            {query && !waiting ? (
              <span className="search-count num" role="status">
                {plural("drive.search.count", results.length)}
              </span>
            ) : null}
          </div>
        ) : null}
        <div style={{ flex: 1, overflowY: "auto", overscrollBehaviorY: "none", marginTop: 14 }}>
          {!query && kind === "conversation" ? <ChatList /> : null}
          {!query && kind !== "conversation" ? (
            <p className="sub2">{t(me ? "drive.search.hint" : "search.hint")}</p>
          ) : null}
          {query && waiting && results.length === 0 ? <Loading /> : null}
          {query && failed ? <ErrorState error={error} onRetry={() => void retry()} /> : null}
          {query && driveFailed && !failed ? (
            <div className="notice search-notice" role="alert">
              {t("drive.search.driveFailed")}
            </div>
          ) : null}
          {query && !waiting && !failed && results.length === 0 ? (
            <p className="sub2">{me ? t("drive.search.empty", { query }) : t("search.empty")}</p>
          ) : null}
          {results.length > 0 ? (
            <div className="card list">
              {results.map((result) =>
                result.source === "drive" && me ? (
                  <DriveResultRow key={result.key} result={result.drive} me={me} words={words} />
                ) : result.source === "local" ? (
                  <LocalResultRow key={result.key} result={result.local} words={words} />
                ) : null,
              )}
            </div>
          ) : null}
        </div>
      </div>
    </main>
  );
}
