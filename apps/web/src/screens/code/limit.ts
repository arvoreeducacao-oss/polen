import { enginesForConnection, type CodeEngine, type Connection, type ModelOption } from "@polen/shared";
import { limitFallbacks } from "../chat/limit.ts";

export type CodeFallback = { option: ModelOption; engine: CodeEngine };

export function codeLimitFallbacks(
  models: readonly ModelOption[],
  connections: readonly Connection[],
  failedConnectionId: string | null,
  usable: (engine: CodeEngine) => boolean,
): CodeFallback[] {
  return limitFallbacks(models, connections, failedConnectionId).flatMap((option) => {
    const connection = connections.find((item) => item.id === option.connectionId);
    const engine = connection ? enginesForConnection(connection).find(usable) : undefined;
    return engine ? [{ option, engine }] : [];
  });
}
