import { describe, expect, it } from "vitest";
import { translate } from "./i18n/index.ts";
import { serviceStepText } from "./service-step.ts";

type Part = Parameters<typeof serviceStepText>[0];

const step = (name: string, extra: Partial<Part> = {}, people: Record<string, string> = {}) =>
  serviceStepText(
    { name, label: null, input: {}, output: null, status: "running", ...extra },
    (key, vars) => translate("pt-BR", key, vars),
    (id) => people[id] ?? null,
  );

describe("steps in other services, in words", () => {
  it("names the person of a mail conversation and never its id", () => {
    const part = { label: "Gmail · get thread", input: { threadId: "t_teresa" } };
    expect(step("gmail__get_thread", part, { t_teresa: "Teresa Moura" })).toBe("Lendo a conversa com Teresa Moura");
    expect(step("mcp__moss__gmail__get_thread", part)).toBe("Lendo a conversa no Gmail");
    const output = JSON.stringify({
      messages: [
        { sender: "Teresa Moura <teresa@example.org>", labelIds: ["INBOX"] },
        { sender: "Marina <marina@example.com>", labelIds: ["SENT"] },
      ],
    });
    expect(step("gmail__get_thread", { ...part, output, status: "done" })).toBe("Leu a conversa com Teresa Moura");
  });

  it("covers the actions of any service", () => {
    expect(step("gmail__search_threads", { input: { query: "in:inbox newer_than:14d" } })).toBe(
      "Buscando as conversas no Gmail",
    );
    expect(step("google_drive__search_files", { input: { query: "renovação 2027" }, status: "done" })).toBe(
      "Buscou os arquivos por “renovação 2027”",
    );
    expect(step("google_calendar__list_events", { status: "done" })).toBe("Buscou os eventos no Google Calendar");
    expect(step("slack__slack_search_public", { label: "Slack · slack search public" })).toBe("Buscando no Slack");
    expect(step("crm__getContact", { label: "CRM · getContact", input: { id: "c_9" } })).toBe("Lendo o contato no CRM");
    expect(step("gmail__apply_labels")).toBe("Usando o Gmail");
  });

  it("does not claim a change that waits for an OK or did not happen", () => {
    expect(step("slack__send_message")).toBe("Prestes a enviar a mensagem no Slack");
    expect(step("slack__send_message", { status: "denied" })).toBe("Não enviou a mensagem no Slack");
    expect(step("gmail__create_draft", { status: "done" })).toBe("Criou o rascunho no Gmail");
  });

  it("leaves a name the service wrote for people, and tools that are not from a service", () => {
    expect(step("northwind__query_crm", { label: "Northwind · Consultar o CRM" })).toBeNull();
    expect(step("web_search")).toBeNull();
  });
});
