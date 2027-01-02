import { type Icon } from "@phosphor-icons/react";
import { CheckCircleIcon, ClockIcon, ProhibitIcon } from "../../components/icons.tsx";
import { useState, type ReactNode } from "react";
import type { AgentCardReaction, AgentDone } from "@polen/shared";
import { formatMessageTime, useI18n } from "../../lib/i18n.tsx";
import { approvalName, type ReactedCard } from "../../screens/agents/personal/use-agent-thread.tsx";
import { Sheet } from "../sheet.tsx";
import { feel } from "../touch.ts";

export function AgentLine({
  icon: LineIcon = CheckCircleIcon,
  tone = "done",
  line,
  children,
  end,
}: {
  icon?: Icon;
  tone?: "done" | "plain";
  line?: string;
  children: ReactNode;
  end?: ReactNode;
}) {
  return (
    <div className="ph-agent-line" data-tone={tone}>
      <LineIcon size={20} weight="fill" aria-hidden="true" />
      <span className="ph-grow">
        {children}
        {line ? <span className="ph-item-line">{line}</span> : null}
      </span>
      {end}
    </div>
  );
}

function UndoButton({ label, onUndo }: { label: string; onUndo: () => Promise<boolean> }) {
  const { t } = useI18n();
  const [asking, setAsking] = useState(false);
  return (
    <button
      type="button"
      className="ph-section-go"
      aria-label={label}
      disabled={asking}
      onClick={() => {
        setAsking(true);
        void onUndo().then((undone) => {
          feel(undone ? "done" : "wrong");
          setAsking(false);
        });
      }}
    >
      {t("personalAgent.undo")}
    </button>
  );
}

export function DoneRow({ entry, onUndo }: { entry: AgentDone; onUndo: (entry: AgentDone) => Promise<boolean> }) {
  const { t, locale } = useI18n();
  return (
    <li className="ph-done-row">
      <CheckCircleIcon size={22} weight="fill" aria-hidden="true" />
      <span className="ph-grow">
        {entry.text}
        <span className="ph-item-line">{formatMessageTime(locale, entry.at)}</span>
      </span>
      {entry.undoneAt ? (
        <span className="ph-done-undone">
          {t(entry.kind === "memory" ? "personalAgent.undoneMemory" : "personalAgent.undone")}
        </span>
      ) : (
        <UndoButton label={`${t("personalAgent.undo")}: ${entry.text}`} onUndo={() => onUndo(entry)} />
      )}
    </li>
  );
}

export type UndoDone = { undo: (entry: AgentDone) => Promise<boolean>; error: string | null };

export function DoneAlone({ done, undo }: { done: AgentDone[]; undo: UndoDone }) {
  const { t, plural } = useI18n();
  const [open, setOpen] = useState(false);
  const title = plural("personalAgent.did", done.length);
  return (
    <>
      <AgentLine
        end={
          <button
            type="button"
            className="ph-section-go"
            aria-haspopup="dialog"
            onClick={() => {
              feel("tap");
              setOpen(true);
            }}
            data-el="undo"
          >
            {t("personalAgent.didReview")}
          </button>
        }
      >
        {title}
      </AgentLine>
      {open ? (
        <Sheet title={title} onClose={() => setOpen(false)}>
          {undo.error ? (
            <p className="ph-error" role="alert">
              {undo.error}
            </p>
          ) : null}
          <ul className="ph-done">
            {done.map((entry) => (
              <DoneRow key={entry.id} entry={entry} onUndo={undo.undo} />
            ))}
          </ul>
        </Sheet>
      ) : null}
    </>
  );
}

export function KeptTheme({ entry, undo }: { entry: AgentDone; undo: UndoDone }) {
  const { t } = useI18n();
  return (
    <AgentLine
      end={
        entry.undoneAt ? (
          <span className="ph-done-undone">{t("personalAgent.undoneMemory")}</span>
        ) : (
          <UndoButton label={`${t("personalAgent.undo")}: ${entry.text}`} onUndo={() => undo.undo(entry)} />
        )
      }
    >
      {t("personalAgent.theme.saved", { name: entry.text })}
    </AgentLine>
  );
}

const answered: Record<AgentCardReaction, Icon> = { ok: CheckCircleIcon, later: ClockIcon, no: ProhibitIcon };

export function AnsweredCard({ card, briefTime }: { card: ReactedCard; briefTime: string }) {
  const { t, locale } = useI18n();
  const line =
    card.reaction === "ok"
      ? t("personalAgent.card.decided.ok", { time: formatMessageTime(locale, card.at) })
      : card.reaction === "later"
        ? t("personalAgent.card.decided.later", { time: briefTime })
        : t("personalAgent.card.decided.no");
  return (
    <AgentLine icon={answered[card.reaction]} tone={card.reaction === "ok" ? "done" : "plain"} line={line}>
      {approvalName(card.approval, t)}
    </AgentLine>
  );
}
