import { describe, expect, it } from "vitest";
import type { CompanyAuditEvent, CompanyChatEntry } from "@polen/shared";
import { translate, type MessageKey } from "@polen/shared/i18n";
import { auditActionText, canOpenChat, eventOwner, eventTarget, touchesKey } from "./audit.ts";

const event = (action: CompanyAuditEvent["action"], detail: CompanyAuditEvent["detail"] = {}): CompanyAuditEvent => ({
  seq: 1,
  at: "2026-11-25T12:00:00.000Z",
  category: "settings",
  actor: { kind: "person", id: "per-iara00", name: "Iara Teles" },
  action,
  object: { kind: "connection", id: "con-openai00", label: "OpenAI" },
  detail,
  from: { kind: "computer", name: null },
});

const entry = (incognito: boolean, content: CompanyChatEntry["content"]): CompanyChatEntry => ({
  id: "chat-harbor",
  startedAt: "2026-11-25T11:00:00.000Z",
  at: "2026-11-25T12:00:00.000Z",
  person: { id: "per-bruno0", name: "Bruno Sato", email: "bruno.sato@northwind.example.com" },
  device: { kind: "computer", name: "Cloud computer" },
  title: incognito ? null : "Proposal for Harbor Schools",
  place: null,
  messages: 4,
  files: 0,
  engine: "moss",
  model: { label: "GPT-5.5", source: "company" },
  costMicros: 710_000,
  incognito,
  content,
});

describe("audit helpers", () => {
  it("marks the actions that handle a key", () => {
    expect(touchesKey(event("connection_key_replaced"))).toBe(true);
    expect(touchesKey(event("connection_added"))).toBe(true);
    expect(touchesKey(event("connection_removed"))).toBe(false);
  });

  it("reads the owner from the detail only when it is text", () => {
    expect(eventOwner(event("device_removed", { owner: "Bruno Sato" }))).toBe("Bruno Sato");
    expect(eventOwner(event("device_removed", { owner: 3 }))).toBeNull();
    expect(eventOwner(event("device_removed"))).toBeNull();
  });

  it("opens only kept, non incognito chats", () => {
    expect(canOpenChat(entry(false, "kept"))).toBe(true);
    expect(canOpenChat(entry(true, "none"))).toBe(false);
    expect(canOpenChat(entry(false, "expired"))).toBe(false);
  });
});

describe("eventTarget", () => {
  const portuguese = (key: MessageKey) => translate("pt-BR", key);

  it("names the kind of request a company AI choice was changed for", () => {
    const changed = {
      ...event("ai_tasks_changed"),
      object: { kind: "ai_task", id: "slides_design", label: "slides_design" },
    };
    expect(eventTarget(changed, portuguese)).toBe("slides e design");
    expect(
      translate("pt-BR", "company.audit.action.ai_tasks_changed", { target: eventTarget(changed, portuguese) }),
    ).toBe("Mudou qual IA faz slides e design");
  });

  it("keeps the label of anything else", () => {
    expect(eventTarget(event("connection_added"), portuguese)).toBe("OpenAI");
  });

  it("names a connector that was added", () => {
    const added = {
      ...event("connector_added"),
      object: { kind: "managed_connector", id: "address-northwind-hub", label: "Northwind Hub" },
    };
    const target = eventTarget(added, portuguese);
    expect(translate("pt-BR", auditActionText[added.action], { target })).toBe("Adicionou o conector Northwind Hub");
    expect(translate("en", auditActionText[added.action], { target })).toBe("Added the Northwind Hub connector");
  });

  it("names the connector whose tool an admin reviewed", () => {
    const reviewed = {
      ...event("connector_tool_reviewed", { tool: "export_customers", kind: "write", from: "new" }),
      object: { kind: "managed_connector", id: "address-northwind-hub", label: "Northwind Hub" },
    };
    const target = eventTarget(reviewed, portuguese);
    expect(translate("en", auditActionText[reviewed.action], { target })).toBe(
      "Reviewed a tool of the Northwind Hub connector",
    );
    expect(translate("pt-BR", auditActionText[reviewed.action], { target })).toBe(
      "Revisou uma ferramenta do conector Northwind Hub",
    );
  });
});
