import { useMemo } from "react";
import type { AgentSubject } from "@polen/shared";
import { nowByConversation } from "./subject-glance.ts";
import { SubjectRow } from "./subject-row.tsx";
import { nextBySubject } from "./subject-sections.ts";
import type { ReadyAgent } from "./with-agent.tsx";

export function SubjectRows({ agent, subjects }: { agent: ReadyAgent; subjects: AgentSubject[] }) {
  const nowIn = useMemo(() => nowByConversation(agent.now), [agent.now]);
  const next = useMemo(() => nextBySubject(agent.upcoming), [agent.upcoming]);
  return (
    <ul className="ph-chats">
      {subjects.map((subject) => (
        <SubjectRow
          key={subject.id}
          subject={subject}
          now={nowIn.get(subject.conversationId)}
          next={subject.state === "done" ? undefined : next.get(subject.id)}
          timeZone={agent.timeZone}
        />
      ))}
    </ul>
  );
}
