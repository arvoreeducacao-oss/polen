import type { z } from "zod";
import { mediaModelById, type MediaKind, type MediaModel } from "@polen/shared";
import type { CompanyClient } from "./client.ts";

export type OpenMedia = { orgConnectionId: string; model: MediaModel };

export class MediaFailure extends Error {
  override name = "MediaFailure";
}

const timeoutMs = 5 * 60_000;

export class CompanyMedia {
  private readonly client: Pick<CompanyClient, "me" | "proxyToken" | "revokeToken">;
  private readonly isIncognito: (conversationId: string) => Promise<boolean>;
  private readonly fetch: typeof fetch;

  constructor(options: {
    client: Pick<CompanyClient, "me" | "proxyToken" | "revokeToken">;
    isIncognito: (conversationId: string) => Promise<boolean>;
    fetch?: typeof fetch;
  }) {
    this.client = options.client;
    this.isIncognito = options.isIncognito;
    this.fetch = options.fetch ?? fetch;
  }

  async open(): Promise<OpenMedia[]> {
    const listed = (await this.client.me())?.media ?? [];
    return listed.flatMap(({ connectionId, models }) =>
      models.flatMap((id) => {
        const model = mediaModelById(id);
        return model ? [{ orgConnectionId: connectionId, model }] : [];
      }),
    );
  }

  async first(kind: MediaKind): Promise<OpenMedia | null> {
    return (await this.open()).find(({ model }) => model.kind === kind) ?? null;
  }

  async ask<T extends z.ZodType>(input: {
    from: OpenMedia;
    path: string;
    body: Record<string, unknown>;
    answer: T;
    conversationId: string;
    signal: AbortSignal;
  }): Promise<z.infer<T>> {
    const incognito = await this.isIncognito(input.conversationId);
    const token = await this.client
      .proxyToken({
        engine: "chat",
        connectionId: input.from.orgConnectionId,
        sessionId: input.conversationId.slice(0, 100),
        ...(incognito ? { incognitoId: input.conversationId } : {}),
      })
      .catch(() => {
        throw new MediaFailure("The company key is not available right now.");
      });
    try {
      const response = await this.fetch(`${token.baseUrl.replace(/\/v1\/?$/, "")}${input.path}`, {
        method: "POST",
        headers: { authorization: `Bearer ${token.token}`, "content-type": "application/json" },
        body: JSON.stringify({ ...input.body, model: input.from.model.id }),
        signal: AbortSignal.any([input.signal, AbortSignal.timeout(timeoutMs)]),
      });
      const said: unknown = await response.json().catch(() => null);
      if (!response.ok) throw new MediaFailure(reasonIn(said) ?? `The company key answered ${response.status}.`);
      const parsed = input.answer.safeParse(said);
      if (!parsed.success) throw new MediaFailure("The answer came in a form that cannot be read.");
      return parsed.data;
    } catch (error) {
      if (error instanceof MediaFailure || input.signal.aborted) throw error;
      throw new MediaFailure("The company key did not answer.");
    } finally {
      void this.client.revokeToken(token.id).catch(() => undefined);
    }
  }
}

function reasonIn(said: unknown): string | null {
  if (typeof said !== "object" || said === null || !("error" in said)) return null;
  const { error } = said;
  if (typeof error !== "object" || error === null || !("message" in error)) return null;
  return typeof error.message === "string" ? error.message.slice(0, 400) : null;
}
