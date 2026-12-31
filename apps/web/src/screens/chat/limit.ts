import type { Connection, ModelOption } from "@polen/shared";

function sharesLimit(failed: Connection | undefined, other: Connection): boolean {
  return failed?.kind === "company" && other.kind === "company";
}

export function limitFallbacks(
  models: readonly ModelOption[],
  connections: readonly Connection[],
  failedConnectionId: string | null,
): ModelOption[] {
  const failed = connections.find((connection) => connection.id === failedConnectionId);
  return connections
    .filter(
      (connection) =>
        connection.id !== failedConnectionId && connection.status === "ready" && !sharesLimit(failed, connection),
    )
    .flatMap((connection) => {
      const own = models.filter((option) => option.connectionId === connection.id);
      const chosen = own.find((option) => option.recommended) ?? own[0];
      return chosen ? [chosen] : [];
    });
}

export function limitResetsAt(
  noticeResetsAt: string | null,
  failed: Connection | undefined,
  companyResetsAt: string | null,
): string | null {
  if (noticeResetsAt) return noticeResetsAt;
  if (failed?.limitResetsAt) return failed.limitResetsAt;
  return failed?.kind === "company" ? companyResetsAt : null;
}
