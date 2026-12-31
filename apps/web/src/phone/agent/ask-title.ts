import type { Approval } from "@polen/shared";
import type { MessageKey } from "@polen/shared/i18n";
import type { ApprovalDraft } from "../../screens/agents/personal/model.ts";

export type AskTitle = { key: MessageKey; vars?: { to: string } } | { text: string };

export function askTitle(
  approval: Pick<Approval, "place">,
  draft: Pick<ApprovalDraft, "kind" | "to" | "subject">,
  heading: { title: string; subtitle: string | null },
): AskTitle {
  const to = approval.place?.name || draft.to;
  if (draft.kind === "email")
    return to ? { key: "phoneScreens.agent.ask.emailTo", vars: { to } } : { key: "phoneScreens.agent.ask.email" };
  if (draft.kind === "message")
    return to ? { key: "phoneScreens.agent.ask.messageTo", vars: { to } } : { key: "phoneScreens.agent.ask.message" };
  if (draft.kind === "event" && draft.subject) return { text: draft.subject };
  return { text: heading.subtitle || heading.title };
}
