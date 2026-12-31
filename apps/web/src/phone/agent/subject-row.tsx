import { useState } from "react";
import { Link } from "react-router";
import { agentSubjectLink, type AgentNow, type AgentSubject, type AgentUpcoming } from "@polen/shared";
import { useI18n } from "../../lib/i18n.tsx";
import { upcomingLabel } from "../../screens/agents/personal/model.ts";
import { SubjectIcon } from "../../screens/agents/personal/subject-icon.tsx";
import { heldRowOf, ItemMenu, type HeldRow } from "../item-menu.tsx";
import { useRowTouch } from "../row-touch.ts";
import { feel } from "../touch.ts";
import { GlanceLine } from "./glance-line.tsx";
import { subjectGlance } from "./subject-glance.ts";
import { markOf, useSubjectMark } from "./subject-marks.ts";

export function useWhen(timeZone: string): (item: Pick<AgentUpcoming, "at">) => string {
  const { t, locale } = useI18n();
  const now = new Date();
  return (item) =>
    upcomingLabel(item, { locale, timeZone, now, dayLabel: (day) => t("personalAgent.next.day", { day }) });
}

function RowFace({ subject, now, when }: { subject: AgentSubject; now: AgentNow | undefined; when: string | null }) {
  return (
    <>
      <span className="ph-tile" aria-hidden="true">
        <SubjectIcon icon={subject.icon} size={22} weight="fill" />
      </span>
      <span className="ph-grow">
        <span className="ph-item-title ph-cut">{subject.title}</span>
        <GlanceLine glance={subjectGlance(subject, now)} />
      </span>
      {when ? <span className="ph-chat-when num">{when}</span> : null}
    </>
  );
}

export function SubjectRow({
  subject,
  now,
  next,
  timeZone,
}: {
  subject: AgentSubject;
  now: AgentNow | undefined;
  next: AgentUpcoming | undefined;
  timeZone: string;
}) {
  const { t } = useI18n();
  const mark = useSubjectMark();
  const when = useWhen(timeZone);
  const [held, setHeld] = useState<HeldRow | null>(null);
  const touch = useRowTouch({
    onHold: (row) => setHeld(heldRowOf(row)),
    onSwipe: () => mark(subject),
    only: "left",
  });
  const { icon: MarkIcon, label } = markOf(subject);
  const face = <RowFace subject={subject} now={now} when={next ? when(next) : null} />;
  return (
    <>
      <li className="ph-chat ph-subject" {...touch} data-el={`subject-${subject.id}`}>
        <span className="ph-chat-under end" aria-hidden="true">
          <MarkIcon size={22} weight="bold" />
        </span>
        <Link className="ph-chat-link" to={agentSubjectLink(subject.id)} draggable={false} onClick={() => feel("tap")}>
          {face}
        </Link>
      </li>
      {held ? (
        <ItemMenu
          label={t("phoneScreens.agent.subjects.options")}
          row={held}
          lifted={
            <div className="ph-subject">
              <div className="ph-chat-link">{face}</div>
            </div>
          }
          entries={[{ id: "mark", icon: MarkIcon, label: t(label), onSelect: () => mark(subject) }]}
          onClose={() => setHeld(null)}
        />
      ) : null}
    </>
  );
}
