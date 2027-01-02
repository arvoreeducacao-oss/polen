import "./motion.css";
import { GitDiffIcon } from "../../../components/icons.tsx";
import { useMemo, useState } from "react";
import { Loading } from "../../../components/states.tsx";
import { useI18n } from "../../../lib/i18n.tsx";
import { changedLineCount, collapseUnchanged, diffText, type DiffLine } from "./text-diff.ts";

export function ChangesToggle({ showing, onToggle }: { showing: boolean; onToggle: () => void }) {
  const { t } = useI18n();
  const label = showing ? t("motion.changes.hide") : t("motion.changes.show");
  return (
    <button
      className={`ib changes-toggle${showing ? " on" : ""}`}
      aria-pressed={showing}
      aria-label={label}
      title={label}
      onClick={onToggle}
    >
      <GitDiffIcon size={17} />
    </button>
  );
}

function LineView({ line }: { line: DiffLine }) {
  const { t } = useI18n();
  if (line.type === "same") return <div className="diff-line">{line.text || " "}</div>;
  const Mark = line.type === "added" ? "ins" : "del";
  return (
    <div className={`diff-line ${line.type}`}>
      <span className="sr-only">{t(line.type === "added" ? "motion.changes.added" : "motion.changes.removed")}</span>
      {line.tokens.length === 0 ? " " : null}
      {line.tokens.map((token, index) =>
        token.change === "same" ? <span key={index}>{token.text}</span> : <Mark key={index}>{token.text}</Mark>,
      )}
    </div>
  );
}

export function ArtifactChanges({
  before,
  after,
  from,
  to,
  mono = false,
}: {
  before: string | null;
  after: string;
  from: number;
  to: number;
  mono?: boolean;
}) {
  const { t, plural } = useI18n();
  const lines = useMemo(() => (before === null ? [] : diffText(before, after)), [before, after]);
  const rows = useMemo(() => collapseUnchanged(lines), [lines]);
  const [opened, setOpened] = useState<ReadonlySet<number>>(new Set());
  if (before === null) return <Loading label={t("motion.changes.loading")} />;
  const count = changedLineCount(lines);
  return (
    <section className="artifact-changes" aria-label={t("motion.changes.title", { from, to })}>
      <header className="artifact-changes-head">
        <span className="artifact-changes-title">{t("motion.changes.title", { from, to })}</span>
        {count > 0 ? <span className="faint">{plural("motion.changes.lines", count)}</span> : null}
      </header>
      {count === 0 ? (
        <p className="artifact-changes-none">{t("motion.changes.none")}</p>
      ) : (
        <div className={mono ? "artifact-changes-body mono" : "artifact-changes-body"}>
          {rows.map((row, index) =>
            row.type === "line" ? (
              <LineView key={index} line={row.line} />
            ) : opened.has(index) ? (
              row.lines.map((line, offset) => <LineView key={`${index}-${offset}`} line={line} />)
            ) : (
              <button
                key={index}
                className="diff-gap"
                onClick={() => setOpened((current) => new Set([...current, index]))}
              >
                {plural("motion.changes.unchanged", row.lines.length)}
              </button>
            ),
          )}
        </div>
      )}
    </section>
  );
}
