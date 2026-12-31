export const subjectsPath = "/agents/me/subjects";
export const settingsPath = "/agents/me/connectors";

export function livePath(conversationId: string): string {
  return `/agents/me/live/${encodeURIComponent(conversationId)}`;
}
