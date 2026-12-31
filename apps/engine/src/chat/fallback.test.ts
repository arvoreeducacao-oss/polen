import type { ModelOption } from "@polen/shared";
import { describe, expect, it } from "vitest";
import { pickFallback } from "./fallback.ts";

function model(connectionId: string, modelId: string, recommended = false): ModelOption {
  return {
    connectionId,
    provider: "anthropic",
    modelId,
    label: modelId,
    contextTokens: null,
    inputPerMillionUsd: null,
    outputPerMillionUsd: null,
    efforts: [],
    defaultEffort: null,
    supportsImages: false,
    supportsTools: true,
    recommended,
  };
}

const models = [
  model("plan", "opus", true),
  model("northwind-key", "sonnet", true),
  model("northwind-key", "haiku"),
  model("local", "llama", true),
];

const connections = [
  { id: "plan", status: "ready" as const },
  { id: "northwind-key", status: "ready" as const },
  { id: "local", status: "ready" as const },
];

describe("pickFallback", () => {
  it("tries the project's choice before the global order", () => {
    const next = pickFallback({
      currentConnectionId: "plan",
      preferred: [{ connectionId: "local", modelId: "llama" }],
      connections,
      models,
    });
    expect(next?.modelId).toBe("llama");
  });

  it("keeps the exact model the project chose", () => {
    const next = pickFallback({
      currentConnectionId: "plan",
      preferred: [{ connectionId: "northwind-key", modelId: "haiku" }],
      connections,
      models,
    });
    expect(next?.modelId).toBe("haiku");
  });

  it("skips a project choice that is the connection that ran out", () => {
    const next = pickFallback({
      currentConnectionId: "plan",
      preferred: [{ connectionId: "plan", modelId: "opus" }],
      connections,
      models,
    });
    expect(next?.connectionId).toBe("northwind-key");
  });

  it("skips a project choice whose connection is not ready", () => {
    const next = pickFallback({
      currentConnectionId: "plan",
      preferred: [{ connectionId: "local", modelId: "llama" }],
      connections: connections.map((connection) =>
        connection.id === "local" ? { ...connection, status: "limited" as const } : connection,
      ),
      models,
    });
    expect(next?.connectionId).toBe("northwind-key");
  });

  it("falls back to the global order without a project choice", () => {
    const next = pickFallback({ currentConnectionId: "plan", preferred: [], connections, models });
    expect(next?.modelId).toBe("sonnet");
  });

  it("keeps a strong model when the first ready connection recommends a fast one", () => {
    const options = [
      model("quick", "haiku", true),
      model("northwind-key", "haiku", true),
      model("northwind-key", "sonnet"),
    ];
    const ready = ["plan", "quick", "northwind-key"].map((id) => ({ id, status: "ready" as const }));
    const input = { currentConnectionId: "plan", preferred: [], connections: ready, models: options };
    expect(pickFallback({ ...input, currentModelId: "opus" })?.modelId).toBe("sonnet");
    expect(pickFallback({ ...input, currentModelId: "haiku" })?.connectionId).toBe("quick");
    expect(pickFallback({ ...input, currentModelId: "opus", models: options.slice(0, 1) })?.modelId).toBe("haiku");
  });

  it("returns nothing when no other connection is ready", () => {
    const next = pickFallback({
      currentConnectionId: "plan",
      preferred: [],
      connections: [{ id: "plan", status: "ready" as const }],
      models,
    });
    expect(next).toBeNull();
  });
});
