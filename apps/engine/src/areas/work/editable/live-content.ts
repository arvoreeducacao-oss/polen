import type { EditableContent, EditableKindSpec } from "@polen/shared";
import { isLiveRoomKind } from "@polen/shared/live-room";
import type { LiveDocumentSession, LiveFocus } from "./document/live-document.ts";
import type { EditOutcome, EditableKindContext } from "./kind-module.ts";

const liveStepMs = 120;
const maxAttemptsPerOperation = 3;

export type LiveContentKind<Content extends EditableContent, Operation> = {
  spec: EditableKindSpec<Content>;
  noun: string;
  apply: (
    content: Content,
    operations: Operation[],
    context: EditableKindContext,
  ) => EditOutcome<Content> | Promise<EditOutcome<Content>>;
  liveLabel?: (content: Content, operations: Operation[]) => string;
  liveFocus?: (content: Content, operation: Operation) => LiveFocus | null;
};

function plural(count: number, word: string): string {
  return `${count} ${word}${count === 1 ? "" : "s"}`;
}

function namesOf(names: readonly string[]): string {
  if (names.length <= 1) return names[0] ?? "";
  return `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
}

export async function applyLiveContent<Content extends EditableContent, Operation>(
  kind: LiveContentKind<Content, Operation>,
  live: LiveDocumentSession,
  operations: Operation[],
  context: EditableKindContext,
  model: string | null,
): Promise<EditOutcome<Content>> {
  const { noun, spec } = kind;
  const roomKind = spec.kind;
  const read = (): Content | null => {
    if (!isLiveRoomKind(roomKind)) return null;
    const room = live.liveContent();
    if (room?.kind !== roomKind) return null;
    const parsed = spec.content.safeParse(room.content);
    return parsed.success ? parsed.data : null;
  };
  const start = read();
  if (!start || !isLiveRoomKind(roomKind)) {
    await live.end(model);
    return { ok: false, message: `The ${noun} open in the Drive could not be read right now. Try again in a moment.` };
  }
  const whole = await kind.apply(start, operations, context);
  if (!whole.ok) {
    await live.end(model);
    return whole;
  }
  const halted = () => live.stopped() || context.signal.aborted;
  const writeOnLatest = async (operation: Operation): Promise<EditOutcome<Content> | null> => {
    for (let attempt = 0; attempt < maxAttemptsPerOperation; attempt += 1) {
      if (halted()) return null;
      const now = read();
      if (!now) return { ok: false, message: `the ${noun} open in the Drive could not be read.` };
      const outcome = await kind.apply(now, [operation], context);
      if (!outcome.ok)
        return { ok: false, message: outcome.message.replace(/^(?:Operation|Op) 1(?: \([^)]*\))?: /, "") };
      if (halted()) return null;
      const latest = read();
      if (latest && JSON.stringify(latest) === JSON.stringify(now)) {
        live.writeLiveContent(roomKind, outcome.content);
        if (kind.liveFocus) live.focus(kind.liveFocus(outcome.content, operation));
        return outcome;
      }
    }
    return { ok: false, message: `the ${noun} kept changing while this change was being made.` };
  };
  live.begin(kind.liveLabel?.(start, operations) ?? "", operations.length);
  let applied = 0;
  let failure: string | null = null;
  let written: Content = start;
  try {
    for (const operation of operations) {
      const outcome = await writeOnLatest(operation);
      if (!outcome) break;
      if (!outcome.ok) {
        failure = outcome.message;
        break;
      }
      written = outcome.content;
      applied += 1;
      live.step(applied);
      if (applied < operations.length) await new Promise((resolve) => setTimeout(resolve, liveStepMs));
    }
  } finally {
    await live.end(model);
  }
  if (applied === 0 && failure) return { ok: false, message: `Operation 1: ${failure}` };
  if (applied === 0) {
    return {
      ok: false,
      stopped: true,
      message: `Someone in the ${noun} pressed Stop before any change was written, so nothing was changed. Do not change the ${noun} again in this turn; tell the person.`,
    };
  }
  const present = live.others();
  const notes = [
    `Wrote ${applied} of ${plural(operations.length, "change")} into the shared ${noun} while it was open${present.length > 0 ? ` with ${namesOf(present)}` : ""}.`,
    failure
      ? `Operation ${applied + 1} failed: ${failure} The ${plural(applied, "change")} before it ${applied === 1 ? "is" : "are"} already in the ${noun}; send only the rest, against the ${noun} as it is now.`
      : "",
    live.stopped() && applied < operations.length
      ? `Someone in the ${noun} pressed Stop. Do not change the ${noun} again in this turn; tell the person what changed.`
      : "",
    applied === operations.length ? whole.summary : "",
  ];
  return { ok: true, content: read() ?? written, summary: notes.filter(Boolean).join(" ") };
}
