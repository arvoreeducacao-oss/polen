import type { Design } from "@polen/shared";
import { ArrowDownIcon, ArrowElbowDownLeftIcon, ArrowUpIcon } from "@phosphor-icons/react";
import { AppsIcon, SearchIcon } from "../../../../components/icons.tsx";
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { useI18n } from "../../../../lib/i18n.tsx";
import { DeviceIcon } from "./device-icon.tsx";
import { goToResults, type TextMatch } from "./go-to.ts";

export type GoToPick = { kind: "frame"; id: string } | { kind: "section"; id: string };

function Marked({ text, match }: { text: string; match: TextMatch | null }): ReactNode {
  if (!match) return text;
  const pieces: ReactNode[] = [];
  let at = 0;
  for (const [start, end] of match) {
    if (start > at) pieces.push(text.slice(at, start));
    pieces.push(<mark key={start}>{text.slice(start, end)}</mark>);
    at = end;
  }
  if (at < text.length) pieces.push(text.slice(at));
  return <>{pieces}</>;
}

export function GoToPalette({
  design,
  onPick,
  onClose,
}: {
  design: Pick<Design, "frames" | "sections">;
  onPick: (pick: GoToPick) => void;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const list = useRef<HTMLDivElement>(null);
  const results = useMemo(() => goToResults(design, query), [design, query]);
  const picks: GoToPick[] = useMemo(
    () => [
      ...results.frames.map((hit) => ({ kind: "frame" as const, id: hit.frame.id })),
      ...results.sections.map((hit) => ({ kind: "section" as const, id: hit.id })),
    ],
    [results],
  );
  const current = Math.min(active, Math.max(0, picks.length - 1));

  useEffect(() => {
    list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" });
  }, [current]);

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (picks.length === 0) return;
      const step = event.key === "ArrowDown" ? 1 : -1;
      setActive((current + step + picks.length) % picks.length);
    } else if (event.key === "Enter") {
      event.preventDefault();
      const pick = picks[current];
      if (pick) onPick(pick);
    } else if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      onClose();
    }
  };

  const row = (index: number) => ({
    role: "option" as const,
    "aria-selected": index === current,
    className: `design-go-to-row${index === current ? " on" : ""}`,
    onPointerMove: () => setActive(index),
    onClick: () => {
      const pick = picks[index];
      if (pick) onPick(pick);
    },
  });

  return (
    <div
      className="dialog-scrim design-go-to-scrim"
      onMouseDown={(event) => event.target === event.currentTarget && onClose()}
    >
      <div className="design-go-to" role="dialog" aria-modal="true" aria-label={t("design.goTo")}>
        <label className="design-go-to-input">
          <SearchIcon size={18} aria-hidden="true" />
          <input
            autoFocus
            value={query}
            placeholder={t("design.goTo")}
            aria-label={t("design.goTo")}
            aria-controls="design-go-to-list"
            onChange={(event) => {
              setQuery(event.target.value);
              setActive(0);
            }}
            onKeyDown={onKeyDown}
          />
          <kbd>Esc</kbd>
        </label>
        <div
          className="design-go-to-list"
          id="design-go-to-list"
          role="listbox"
          ref={list}
          aria-label={t("design.goTo")}
        >
          {picks.length === 0 ? <p className="design-go-to-empty">{t("design.goTo.none")}</p> : null}
          {results.frames.length > 0 ? (
            <div role="group" aria-label={t("design.frames")}>
              <div className="design-go-to-group">{t("design.frames")}</div>
              {results.frames.map((hit, index) => (
                <button key={hit.frame.id} type="button" {...row(index)}>
                  <span className="design-go-to-number">{hit.number}</span>
                  <DeviceIcon device={hit.frame.device} size={15} />
                  <span className="design-go-to-name">
                    <Marked text={hit.frame.name} match={hit.name} />
                  </span>
                  <span className="design-go-to-section">{hit.section ?? ""}</span>
                  <span className="design-go-to-route">
                    {hit.frame.route ? <Marked text={hit.frame.route} match={hit.route} /> : null}
                  </span>
                </button>
              ))}
            </div>
          ) : null}
          {results.sections.length > 0 ? (
            <div role="group" aria-label={t("design.goTo.sections")}>
              <div className="design-go-to-group">{t("design.goTo.sections")}</div>
              {results.sections.map((hit, position) => (
                <button key={hit.id} type="button" {...row(results.frames.length + position)}>
                  <span className="design-go-to-number" />
                  <AppsIcon size={15} />
                  <span className="design-go-to-name">
                    <Marked text={hit.name} match={hit.match} />
                  </span>
                  <span className="design-go-to-section">
                    {hit.count === 1 ? t("design.goTo.oneFrame") : t("design.goTo.frameCount", { count: hit.count })}
                  </span>
                  <span className="design-go-to-route" />
                </button>
              ))}
            </div>
          ) : null}
        </div>
        <div className="design-go-to-help" aria-hidden="true">
          <span>
            <kbd>
              <ArrowUpIcon size={11} />
            </kbd>
            <kbd>
              <ArrowDownIcon size={11} />
            </kbd>
            {t("design.goTo.choose")}
          </span>
          <span>
            <kbd>
              <ArrowElbowDownLeftIcon size={11} />
            </kbd>
            {t("design.goTo.go")}
          </span>
          <span className="design-go-to-hint">{t("design.goTo.hint")}</span>
        </div>
      </div>
    </div>
  );
}
