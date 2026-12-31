import {
  agentMessageTriggerOf,
  agentSentText,
  agentStandingParts,
  agentStartTitle,
  agentToolNames,
  agentRunOf,
  isAgentOwnRun,
  unansweredPersonMessages,
  type AgentDone,
  type AgentNote,
  type AgentPerson,
  type AgentSubject,
  type AgentTheme,
  type AgentUpcoming,
  type Approval,
  type Message,
  type MessagePart,
} from "@polen/shared";

export type SubjectGroups = {
  needsYou: AgentSubject[];
  moving: AgentSubject[];
  done: AgentSubject[];
};

function newestFirst(a: AgentSubject, b: AgentSubject): number {
  return b.updatedAt.localeCompare(a.updatedAt);
}

export type SubjectTone = "need" | "busy" | "done" | "plain";

export type SubjectStatus = {
  tone: SubjectTone;
  label:
    | "personalAgent.state.needs_you"
    | "personalAgent.state.working"
    | "personalAgent.state.idle"
    | "personalAgent.state.waiting"
    | "personalAgent.state.done";
  statusLine: string | null;
};

export function subjectStatus(subject: AgentSubject, running: boolean): SubjectStatus {
  const line = subject.statusLine || null;
  if (subject.state === "done") return { tone: "done", label: "personalAgent.state.done", statusLine: line };
  if (subject.state === "needs_you" || subject.waitingApprovals > 0)
    return { tone: "need", label: "personalAgent.state.needs_you", statusLine: line };
  if (running) return { tone: "busy", label: "personalAgent.state.working", statusLine: null };
  if (subject.state === "working") return { tone: "plain", label: "personalAgent.state.idle", statusLine: line };
  return { tone: "plain", label: "personalAgent.state.waiting", statusLine: line };
}

export function runningConversations(now: { conversationId: string }[]): ReadonlySet<string> {
  return new Set(now.map((item) => item.conversationId));
}

function validZone(timeZone: string): string | undefined {
  try {
    new Intl.DateTimeFormat("en", { timeZone });
    return timeZone;
  } catch {
    return undefined;
  }
}

function dayKey(date: Date, zone: string | undefined): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" }).format(
    date,
  );
}

export function isToday(at: string, options: { now: Date; timeZone: string }): boolean {
  const date = new Date(at);
  if (Number.isNaN(date.getTime())) return false;
  const zone = validZone(options.timeZone);
  return dayKey(date, zone) === dayKey(options.now, zone);
}

export function subjectGroups(subjects: AgentSubject[], today?: { now: Date; timeZone: string }): SubjectGroups {
  return {
    needsYou: subjects
      .filter((subject) => subject.state === "needs_you" || subject.waitingApprovals > 0)
      .filter((subject) => subject.state !== "done")
      .sort(newestFirst),
    moving: subjects
      .filter(
        (subject) => (subject.state === "working" || subject.state === "waiting") && subject.waitingApprovals === 0,
      )
      .sort(newestFirst),
    done: subjects
      .filter((subject) => subject.state === "done")
      .filter((subject) => !today || isToday(subject.doneAt ?? subject.updatedAt, today))
      .sort(newestFirst),
  };
}

export type ThemeGroup = { theme: AgentTheme; subjects: AgentSubject[]; waiting: number };

function waits(subject: AgentSubject): boolean {
  return subject.state !== "done" && (subject.state === "needs_you" || subject.waitingApprovals > 0);
}

function waitingFirst(a: AgentSubject, b: AgentSubject): number {
  return Number(waits(b)) - Number(waits(a)) || newestFirst(a, b);
}

export function themeGroups(
  themes: AgentTheme[],
  subjects: AgentSubject[],
): { themes: ThemeGroup[]; loose: AgentSubject[] } {
  const open = subjects.filter((subject) => subject.state !== "done").sort(waitingFirst);
  const known = new Set(themes.map((theme) => theme.id));
  return {
    themes: themes
      .map((theme) => {
        const own = open.filter((subject) => subject.themeId === theme.id);
        return { theme, subjects: own, waiting: own.filter(waits).length };
      })
      .sort((a, b) => Number(b.waiting > 0) - Number(a.waiting > 0) || a.theme.position - b.theme.position),
    loose: open.filter((subject) => !subject.themeId || !known.has(subject.themeId)),
  };
}

export function themePeople(subjects: AgentSubject[]): AgentPerson[] {
  const people = new Map<string, AgentPerson>();
  for (const person of subjects.flatMap((subject) => subject.people))
    if (!people.has(person.name)) people.set(person.name, person);
  return [...people.values()];
}

export type ThreadItem =
  | { kind: "started"; id: string; at: string; title: string }
  | { kind: "user"; id: string; at: string; message: Message }
  | { kind: "assistant"; id: string; at: string; message: Message; own: boolean }
  | { kind: "note"; id: string; at: string; note: AgentNote }
  | { kind: "did"; id: string; at: string; done: AgentDone[] }
  | { kind: "theme"; id: string; at: string; entry: AgentDone };

function messageText(message: Message): string {
  return message.parts
    .filter((part) => part.type === "text")
    .map((part) => (part.type === "text" ? part.text : ""))
    .join("\n");
}

function shownVersions(messages: Message[]): Message[] {
  return messages.filter((message) => !(message.compareGroup && message.chosen === false));
}

const ownRunKinds: ReadonlySet<MessagePart["type"]> = new Set(["artifact", "screens", "question_answers"]);

function ownRunMessage(message: Message, latest: boolean): Message | null {
  if (message.status === "error" && latest && !message.parts.some((part) => agentSentText(part) !== null))
    return { ...message, parts: message.parts.filter((part) => part.type === "notice") };
  const live = message.status === "streaming";
  const parts = message.parts.filter(
    (part) => agentSentText(part) !== null || ownRunKinds.has(part.type) || (part.type === "text" && !live),
  );
  const spoke = parts.some((part) => part.type === "text" || agentSentText(part) !== null);
  return spoke ? { ...message, status: "done", errorCode: null, parts } : null;
}

export function worksOnItsOwn(messages: Message[]): boolean {
  const shown = shownVersions(messages);
  const last = shown.findLast((message) => message.role === "assistant");
  if (last?.status === "streaming") return isAgentOwnRun(agentRunOf(shown, last.id));
  const asked = unansweredPersonMessages(shown);
  return asked.length > 0 && asked.every((message) => isAgentOwnRun(agentMessageTriggerOf(messageText(message))));
}

export function threadItems(messages: Message[], notes: AgentNote[], done: AgentDone[]): ThreadItem[] {
  const items: ThreadItem[] = [];
  const shown = shownVersions(messages);
  const latestId = shown.findLast((message) => message.role === "assistant")?.id;
  for (const message of shown) {
    if (message.role === "user") {
      const text = messageText(message);
      const title = agentStartTitle(text);
      if (title !== null) items.push({ kind: "started", id: message.id, at: message.createdAt, title });
      else if (agentMessageTriggerOf(text) === null)
        items.push({ kind: "user", id: message.id, at: message.createdAt, message });
      continue;
    }
    const own = isAgentOwnRun(agentRunOf(shown, message.id));
    const said = own ? ownRunMessage(message, message.id === latestId) : message;
    if (said) items.push({ kind: "assistant", id: message.id, at: message.createdAt, message: said, own });
  }
  for (const note of notes) items.push({ kind: "note", id: note.id, at: note.at, note });
  items.sort((a, b) => a.at.localeCompare(b.at));
  const sortedDone = [...done].sort((a, b) => a.at.localeCompare(b.at));
  const merged: ThreadItem[] = [];
  let cursor = 0;
  const flushDone = (before: string | null) => {
    const group: AgentDone[] = [];
    while (cursor < sortedDone.length) {
      const entry = sortedDone[cursor];
      if (!entry || (before !== null && entry.at >= before)) break;
      group.push(entry);
      cursor += 1;
    }
    const alone = group.filter((entry) => entry.kind !== "theme");
    const last = alone[alone.length - 1];
    if (last) merged.push({ kind: "did", id: `did-${alone[0]?.id ?? last.id}`, at: last.at, done: alone });
    for (const entry of group)
      if (entry.kind === "theme") merged.push({ kind: "theme", id: `theme-${entry.id}`, at: entry.at, entry });
  };
  for (const item of items) {
    if (item.kind === "user" || item.kind === "started" || (item.kind === "assistant" && item.own)) flushDone(item.at);
    merged.push(item);
  }
  flushDone(null);
  return merged;
}

export type DraftKind = "email" | "event" | "message" | "other";

export type DraftField = { label: string; value: string };

export type ApprovalDraft = {
  kind: DraftKind;
  to: string | null;
  subject: string | null;
  body: string | null;
  when: string | null;
  fields: DraftField[];
};

const toKeys = ["to", "recipient", "recipients", "attendees", "emails", "email", "channel", "channel_id", "user"];
const subjectKeys = ["subject", "summary", "title", "name"];
const bodyKeys = ["body", "text", "message", "content", "description", "markdown", "html"];
const whenKeys = ["start", "start_time", "startTime", "start_date", "when", "date", "time", "datetime"];

function readable(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value === "string") return value.trim() || null;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (Array.isArray(value)) {
    const parts = value.map(readable).filter((part): part is string => Boolean(part));
    return parts.length > 0 ? parts.join(", ") : null;
  }
  if (typeof value === "object") {
    const record = value as Record<string, unknown>;
    for (const key of ["name", "displayName", "email", "address", "dateTime", "date", "value"]) {
      const found = readable(record[key]);
      if (found) return found;
    }
  }
  return null;
}

function stripHtml(text: string): string {
  if (!/<[a-z][\s\S]*>/i.test(text)) return text;
  return text
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/p>/gi, "\n\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function pick(record: Record<string, unknown>, keys: string[], used: Set<string>): string | null {
  for (const key of keys) {
    if (!(key in record)) continue;
    const value = readable(record[key]);
    if (value) {
      used.add(key);
      return value;
    }
  }
  return null;
}

function draftKind(approval: Approval, record: Record<string, unknown>, when: string | null): DraftKind {
  const label = `${approval.source} ${approval.title}`.toLowerCase();
  if (/calendar|agenda|event|invite|meeting|convite/.test(label) || (when && "attendees" in record)) return "event";
  if (/mail|gmail|outlook/.test(label)) return "email";
  if (/slack|teams|chat|message|whatsapp|post/.test(label) || "channel" in record) return "message";
  if ("subject" in record && ("to" in record || "recipients" in record)) return "email";
  return "other";
}

function prettyKey(key: string): string {
  const spaced = key
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[_-]+/g, " ")
    .trim();
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

export function approvalDraft(approval: Approval): ApprovalDraft {
  let record: Record<string, unknown> = {};
  try {
    const parsed: unknown = JSON.parse(approval.detail);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) record = parsed as Record<string, unknown>;
  } catch {
    record = {};
  }
  const used = new Set<string>();
  const to = pick(record, toKeys, used);
  const subject = pick(record, subjectKeys, used);
  const rawBody = pick(record, bodyKeys, used);
  const when = pick(record, whenKeys, used);
  for (const key of [
    "end",
    "end_time",
    "endTime",
    "end_date",
    "timeZone",
    "time_zone",
    "id",
    "calendar_id",
    "calendarId",
  ])
    used.add(key);
  const fields = Object.entries(record)
    .filter(([key]) => !used.has(key))
    .map(([key, value]) => ({ label: prettyKey(key), value: readable(value) }))
    .filter((field): field is DraftField => Boolean(field.value) && (field.value?.length ?? 0) <= 200)
    .slice(0, 4);
  const body = rawBody ? stripHtml(rawBody) : null;
  return { kind: draftKind(approval, record, when), to, subject, body, when, fields };
}

export function upcomingLabel(
  upcoming: Pick<AgentUpcoming, "at">,
  options: { locale: string; timeZone: string; now: Date; dayLabel: (day: string) => string },
): string {
  const at = new Date(upcoming.at);
  const zone = validZone(options.timeZone);
  const clock = new Intl.DateTimeFormat(options.locale, { timeZone: zone, hour: "2-digit", minute: "2-digit" }).format(
    at,
  );
  if (dayKey(at, zone) === dayKey(options.now, zone)) return clock;
  const days = (at.getTime() - options.now.getTime()) / 86_400_000;
  if (days < 6) {
    const weekday = new Intl.DateTimeFormat(options.locale, { timeZone: zone, weekday: "short" })
      .format(at)
      .replace(/\.$/, "");
    return `${weekday.charAt(0).toUpperCase()}${weekday.slice(1)} ${clock}`;
  }
  const day = new Intl.DateTimeFormat(options.locale, { timeZone: zone, day: "numeric" }).format(at);
  return options.dayLabel(day);
}

export function nextRunAt(upcoming: AgentUpcoming[]): AgentUpcoming | null {
  return upcoming.find((item) => item.kind === "brief" || item.kind === "check") ?? null;
}

export function initials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  const first = words[0]?.charAt(0) ?? "";
  const last = words.length > 1 ? (words[words.length - 1]?.charAt(0) ?? "") : "";
  return `${first}${last}`.toUpperCase() || "?";
}

export function waitingFor(approvals: Approval[], ids: ReadonlySet<string>, conversationId: string): Approval[] {
  return approvals.filter((approval) => approval.conversationId === conversationId || ids.has(approval.id));
}

function isChatTool(part: MessagePart): boolean {
  return part.type === "tool" && (part.name === agentToolNames.message || part.name === agentToolNames.react);
}

export function chatMessage(message: Message): Message {
  if (message.role !== "assistant") return message;
  const live = message.status === "streaming";
  if (!live && !message.parts.some(isChatTool)) return message;
  const sends = live || message.parts.some((part) => agentSentText(part) !== null);
  const parts: MessagePart[] = [];
  for (const part of agentStandingParts(message.parts)) {
    if (part.type === "text" && sends) continue;
    const text = agentSentText(part);
    if (text !== null) parts.push({ type: "text", text });
    else if (!isChatTool(part)) parts.push(part);
  }
  return { ...message, parts };
}

export function agentReactions(messages: Message[]): Map<string, string> {
  const reactions = new Map<string, string>();
  for (const message of messages) {
    if (message.role !== "assistant") continue;
    for (const part of message.parts) {
      if (part.type !== "tool" || part.name !== agentToolNames.react || part.status !== "done" || !part.output)
        continue;
      const input = part.input as Record<string, unknown> | null;
      const emoji = input && typeof input.emoji === "string" ? input.emoji : null;
      try {
        const output = JSON.parse(part.output) as { reacted_to?: unknown };
        if (emoji && typeof output.reacted_to === "string") reactions.set(output.reacted_to, emoji);
      } catch {
        continue;
      }
    }
  }
  return reactions;
}

export type Receipt = { messageId: string; seen: boolean };

export function latestReceipt(messages: Message[], running: boolean): Receipt | null {
  const shown = shownVersions(messages);
  let lastUser = -1;
  shown.forEach((message, index) => {
    if (message.role !== "user") return;
    const text = message.parts.map((part) => (part.type === "text" ? part.text : "")).join("");
    if (!agentMessageTriggerOf(text)) lastUser = index;
  });
  const person = shown[lastUser];
  if (!person) return null;
  const answered = shown.slice(lastUser + 1).some((message) => message.role === "assistant");
  return { messageId: person.id, seen: answered || running };
}

const visibleKinds: ReadonlySet<MessagePart["type"]> = new Set([
  "text",
  "artifact",
  "attachment",
  "screens",
  "notice",
  "question_answers",
]);

export function showsToPerson(message: Message): boolean {
  if (message.status !== "done") return true;
  return message.parts.some((part) => visibleKinds.has(part.type) || (part.type === "tool" && Boolean(part.app)));
}
