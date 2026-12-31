import { MagnifyingGlassIcon, XCircleIcon } from "@phosphor-icons/react";
import { useEffect, useRef, useState, type RefObject } from "react";
import { useI18n } from "../lib/i18n.tsx";

const typingMs = 200;

export function useTypedQuery(query: string, settle: (query: string) => void): [string, (text: string) => void] {
  const [text, setText] = useState(query);
  const latest = useRef(settle);
  latest.current = settle;
  useEffect(() => {
    if (text.trim() === query) return;
    const timer = window.setTimeout(() => latest.current(text.trim()), typingMs);
    return () => window.clearTimeout(timer);
  }, [text, query]);
  return [text, setText];
}

export function FindField({
  label,
  query,
  autoFocus = true,
  box,
  onQuery,
  onClose,
}: {
  label: string;
  query: string;
  autoFocus?: boolean;
  box?: RefObject<HTMLInputElement | null>;
  onQuery: (query: string) => void;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const own = useRef<HTMLInputElement>(null);
  const input = box ?? own;
  return (
    <div className="ph-find-line">
      <div className="ph-find">
        <MagnifyingGlassIcon size={20} weight="bold" aria-hidden="true" />
        <input
          ref={input}
          type="search"
          autoFocus={autoFocus}
          autoComplete="off"
          autoCorrect="off"
          enterKeyHint="search"
          value={query}
          aria-label={label}
          placeholder={label}
          onChange={(event) => onQuery(event.target.value)}
        />
        {query ? (
          <button
            type="button"
            className="ph-hit"
            aria-label={t("phoneScreens.search.clear")}
            onClick={() => {
              onQuery("");
              input.current?.focus();
            }}
          >
            <XCircleIcon size={20} weight="fill" className="ph-faint" aria-hidden="true" />
          </button>
        ) : null}
      </div>
      <button type="button" className="ph-find-cancel" onClick={onClose}>
        {t("common.cancel")}
      </button>
    </div>
  );
}

export function FindLine({
  label,
  query,
  onQuery,
  onClose,
}: {
  label: string;
  query: string;
  onQuery: (query: string) => void;
  onClose: () => void;
}) {
  return (
    <div className="ph-find-top ph-find-room" role="search">
      <FindField label={label} query={query} onQuery={onQuery} onClose={onClose} />
    </div>
  );
}
