import { isMessageKey, type MessageKey } from "@polen/shared/i18n";

export function sessionProblemKey(code: string): MessageKey {
  const key = `code.error.${code}`;
  return isMessageKey(key) ? key : "work.artifact.sessionFailedHelp";
}
