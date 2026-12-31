import "./emoji-picker.css";
import { MagnifyingGlassIcon } from "@phosphor-icons/react";
import { useQuery } from "@tanstack/react-query";
import { useDeferredValue, useMemo, useRef, useState, type KeyboardEvent } from "react";
import type { MessageKey } from "@polen/shared/i18n";
import {
  emojiGroups,
  loadEmoji,
  recentEmoji,
  rememberEmoji,
  rememberTone,
  searchEmoji,
  storedTone,
  withTone,
  type EmojiEntry,
} from "../lib/emoji-data.ts";
import { useI18n } from "../lib/i18n.tsx";
import { usePhoneWidth } from "../lib/layout.tsx";
import { SkeletonText } from "./states.tsx";

const tones = ["✋", "✋🏻", "✋🏼", "✋🏽", "✋🏾", "✋🏿"];

type Cell = { key: string; emoji: string; label: string };

function cellOf(entry: EmojiEntry, tone: number): Cell {
  return { key: entry.emoji, emoji: withTone(entry, tone), label: entry.label };
}

function moveFocus(event: KeyboardEvent<HTMLDivElement>, columns: number): void {
  const steps: Partial<Record<string, number>> = {
    ArrowRight: 1,
    ArrowLeft: -1,
    ArrowDown: columns,
    ArrowUp: -columns,
  };
  const step = steps[event.key];
  if (!step) return;
  const cells = [...event.currentTarget.querySelectorAll<HTMLButtonElement>(".emoji-cell")];
  const at = cells.findIndex((cell) => cell === document.activeElement);
  const next = cells[Math.max(0, Math.min(cells.length - 1, at + step))];
  if (at < 0 || !next) return;
  event.preventDefault();
  next.focus();
}

export function EmojiPicker({
  value,
  onPick,
  autoFocus = false,
}: {
  value?: string;
  onPick: (emoji: string) => void;
  autoFocus?: boolean;
}) {
  const { t, locale } = useI18n();
  const phone = usePhoneWidth();
  const [query, setQuery] = useState("");
  const [tone, setTone] = useState(storedTone);
  const [recent] = useState(recentEmoji);
  const grid = useRef<HTMLDivElement>(null);
  const deferred = useDeferredValue(query);
  const data = useQuery({
    queryKey: ["emoji", locale],
    queryFn: () => loadEmoji(locale),
    staleTime: Infinity,
    retry: 1,
  });
  const groups = useMemo(() => {
    const entries = data.data ?? [];
    if (deferred.trim()) {
      const found = searchEmoji(entries, deferred).map((entry) => cellOf(entry, tone));
      return found.length > 0 ? [{ key: "found", title: null, cells: found }] : [];
    }
    const labels = new Map(
      entries.flatMap((entry) => [entry.emoji, ...entry.skins].map((emoji) => [emoji, entry.label] as const)),
    );
    const used = recent.map((emoji) => ({ key: emoji, emoji, label: labels.get(emoji) ?? emoji }));
    return [
      ...(used.length > 0 ? [{ key: "recent", title: t("emoji.group.recent"), cells: used }] : []),
      ...emojiGroups.map((group) => ({
        key: group,
        title: t(`emoji.group.${group}` as MessageKey),
        cells: entries.filter((entry) => entry.group === group).map((entry) => cellOf(entry, tone)),
      })),
    ];
  }, [data.data, deferred, recent, t, tone]);
  const pick = (emoji: string) => {
    rememberEmoji(emoji);
    onPick(emoji);
  };
  const first = groups[0]?.cells[0];
  return (
    <div className="emoji-picker" data-el="emoji-picker">
      <label className="emoji-search">
        <MagnifyingGlassIcon size={16} weight="bold" aria-hidden="true" />
        <input
          type="search"
          value={query}
          autoFocus={autoFocus}
          placeholder={t("emoji.search")}
          aria-label={t("emoji.search")}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              if (query.trim() && first) pick(first.emoji);
            }
            if (event.key === "ArrowDown") {
              event.preventDefault();
              grid.current?.querySelector<HTMLButtonElement>(".emoji-cell")?.focus();
            }
          }}
        />
      </label>
      {data.isError ? (
        <p className="emoji-empty" role="alert">
          {t("emoji.failed")}{" "}
          <button type="button" className="btn sm" onClick={() => void data.refetch()}>
            {t("emoji.retry")}
          </button>
        </p>
      ) : data.isLoading ? (
        <div className="emoji-scroll" aria-busy="true">
          <SkeletonText width={120} />
        </div>
      ) : groups.length === 0 ? (
        <p className="emoji-empty">{t("emoji.none")}</p>
      ) : (
        <div className="emoji-scroll" ref={grid} onKeyDown={(event) => moveFocus(event, phone ? 7 : 9)}>
          {groups.map((group, groupIndex) => (
            <section key={group.key} className="emoji-group" aria-label={group.title ?? t("emoji.found")}>
              {group.title ? <h3 className="emoji-group-title">{group.title}</h3> : null}
              <div className="emoji-grid">
                {group.cells.map((cell, index) => (
                  <button
                    key={cell.key}
                    type="button"
                    className={cell.emoji === value ? "emoji-cell on" : "emoji-cell"}
                    tabIndex={groupIndex === 0 && index === 0 ? 0 : -1}
                    aria-label={cell.label}
                    aria-pressed={cell.emoji === value}
                    title={cell.label}
                    onClick={() => pick(cell.emoji)}
                  >
                    {cell.emoji}
                  </button>
                ))}
              </div>
            </section>
          ))}
        </div>
      )}
      <div className="emoji-tones" role="radiogroup" aria-label={t("emoji.tone")}>
        {tones.map((sample, index) => (
          <button
            key={sample}
            type="button"
            role="radio"
            aria-checked={tone === index}
            aria-label={t(`emoji.tone.${index}` as MessageKey)}
            className={tone === index ? "emoji-tone on" : "emoji-tone"}
            onClick={() => {
              rememberTone(index);
              setTone(index);
            }}
          >
            {sample}
          </button>
        ))}
      </div>
    </div>
  );
}
