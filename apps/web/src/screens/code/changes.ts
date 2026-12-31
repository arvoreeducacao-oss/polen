import type { Message, SessionDiff, ToolPart } from "@polen/shared";
import { toolKind } from "./code-message.tsx";

export type SessionChanges = { count: number; visible: boolean };

function pathsOf(input: unknown): string[] {
  if (!input || typeof input !== "object") return [];
  const fields = input as Record<string, unknown>;
  const listed = Array.isArray(fields.paths)
    ? fields.paths.filter((path): path is string => typeof path === "string" && path.length > 0)
    : [];
  if (listed.length > 0) return listed;
  const single = ["file_path", "path", "notebook_path"]
    .map((name) => fields[name])
    .find((value): value is string => typeof value === "string" && value.length > 0);
  return single ? [single] : [];
}

export function sessionChanges(input: {
  diff: SessionDiff | undefined;
  messages: Message[];
  hasPullRequest: boolean;
}): SessionChanges {
  const tools = input.messages.flatMap((message) =>
    message.parts.filter((part): part is ToolPart => part.type === "tool" && part.status === "done"),
  );
  const edited = new Set(
    tools.filter((part) => ["edit", "write"].includes(toolKind(part))).flatMap((part) => pathsOf(part.input)),
  );
  const count = input.diff?.available ? input.diff.files.length : edited.size;
  const server = tools.some((part) => toolKind(part) === "server");
  return { count, visible: count > 0 || server || input.hasPullRequest };
}
