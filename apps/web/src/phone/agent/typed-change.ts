import type { AgentBrowserInput } from "@polen/shared";

export const typingMark = "\u200b";

const longestText = 2000;

export function typedInputs(sent: string, value: string): AgentBrowserInput[] {
  const before = Array.from(sent);
  const after = Array.from(value);
  let same = 0;
  while (same < before.length && before[same] === after[same]) same += 1;
  const erased = Array.from({ length: before.length - same }, (): AgentBrowserInput => ({
    kind: "key",
    key: "Backspace",
  }));
  const text = after.slice(same).join("");
  const written: AgentBrowserInput[] = [];
  for (let at = 0; at < text.length; at += longestText)
    written.push({ kind: "text", text: text.slice(at, at + longestText) });
  return [...erased, ...written];
}
