import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { Message } from "@polen/shared";
import { UserMessage } from "../../../components/message-view.tsx";
import { I18nProvider } from "../../../lib/i18n.tsx";
import { pastedKey } from "./api.ts";
import { HiddenCount, HiddenText, hiddenCountOf, plainHiddenText } from "./hidden-text.tsx";

const marker = "[hidden secret #sec_k7f3a9c21e5b84d0 openai]";

function render(node: ReactNode, client = new QueryClient()): string {
  return renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <I18nProvider locale="pt-BR">{node}</I18nProvider>
    </QueryClientProvider>,
  );
}

function userMessage(text: string): Message {
  return {
    id: "msg_1",
    conversationId: "chat_1",
    role: "user",
    parts: [{ type: "text", text }],
    model: null,
    modelLabel: null,
    connectionLabel: null,
    status: "done",
    errorCode: null,
    usage: null,
    compareGroup: null,
    chosen: null,
    feedback: null,
    createdAt: "2026-12-07T10:00:00.000Z",
    finishedAt: "2026-12-07T10:00:00.000Z",
  };
}

describe("hidden keys in the conversation", () => {
  it("shows a pasted key as a chip and never the marker", () => {
    const html = render(<HiddenText text={`usa essa chave ${marker} pra resumir`} variant="message" />);

    expect(html).toContain("chave escondida");
    expect(html).toContain('data-el="hidden-key"');
    expect(html).not.toContain("sec_k7f3a9c21e5b84d0");
    expect(html).toContain("usa essa chave ");
  });

  it("shows a vault value in command output by its name and others as hidden", () => {
    const html = render(
      <HiddenText
        text={"DATABASE_URL=postgres://app:[hidden secret]@db\nKEY=[hidden secret NORTHWIND_CRM_KEY]"}
        variant="output"
      />,
    );

    expect(html).toContain("escondida");
    expect(html).toContain("NORTHWIND_CRM_KEY");
    expect(html).not.toContain("[hidden secret");
  });

  it("counts hidden values across the outputs of a step", () => {
    const count = hiddenCountOf(["a [hidden secret] b [hidden secret X_KEY]", null, "c [hidden secret]"]);

    expect(count).toBe(3);
    expect(render(<HiddenCount count={2} />)).toContain("2 valores escondidos antes de ir ao modelo");
    expect(render(<HiddenCount count={1} />)).toContain("1 valor escondido antes de ir ao modelo");
    expect(render(<HiddenCount count={0} />)).toBe("");
  });

  it("keeps summaries readable", () => {
    expect(plainHiddenText("token=[hidden secret] ok=[hidden secret GITHUB_TOKEN]", "escondida")).toBe(
      "token=[escondida] ok=[GITHUB_TOKEN]",
    );
  });

  it("offers to keep or delete a pasted key while the computer still holds it", () => {
    const client = new QueryClient();
    client.setQueryData(pastedKey("chat_1"), {
      pasted: [{ id: "sec_k7f3a9c21e5b84d0", kind: "openai", name: "OPENAI_API_KEY" }],
    });

    const html = render(<UserMessage message={userMessage(`usa essa chave ${marker}`)} />, client);

    expect(html).toContain("chave escondida");
    expect(html).toContain("Escondi a chave antes de mandar ao modelo");
    expect(html).toContain("Guardar no cofre");
    expect(html).toContain("Apagar");
  });

  it("shows only the chip once the key is no longer held", () => {
    const client = new QueryClient();
    client.setQueryData(pastedKey("chat_1"), { pasted: [] });

    const html = render(<UserMessage message={userMessage(`usa essa chave ${marker}`)} />, client);

    expect(html).toContain("chave escondida");
    expect(html).not.toContain("Escondi a chave");
  });
});
