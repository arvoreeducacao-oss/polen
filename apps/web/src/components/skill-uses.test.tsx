import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { describe, expect, it } from "vitest";
import type { Message, MessagePart } from "@polen/shared";
import { I18nProvider } from "../lib/i18n.tsx";
import { AssistantMessage } from "./message-view.tsx";
import { skillHref } from "./skill-uses.tsx";

const brandSkill = {
  type: "skill" as const,
  skillId: "skl_brand_kit_01",
  name: "northwind-brand",
  source: "company" as const,
};
const ownSkill = { type: "skill" as const, skillId: "skill_renewal", name: "renewal-email", source: "own" as const };

function answer(parts: MessagePart[]): Message {
  return {
    id: "msg_1",
    conversationId: "chat_1",
    role: "assistant",
    parts,
    model: { connectionId: "con_1", modelId: "sonnet" },
    modelLabel: "Sonnet 5.5",
    connectionLabel: "Northwind",
    status: "done",
    errorCode: null,
    usage: null,
    compareGroup: null,
    chosen: null,
    feedback: null,
    createdAt: "2026-11-27T00:00:00Z",
  };
}

function render(message: Message, locale: "en" | "pt-BR" = "en"): string {
  return renderToStaticMarkup(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <I18nProvider locale={locale}>
          <AssistantMessage message={message} />
        </I18nProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("the skills an answer used", () => {
  it("shows one chip per skill that opens it in the skills settings", () => {
    const html = render(answer([{ type: "text", text: "Here is the slide." }, brandSkill, ownSkill]));
    expect(html).toContain(">Used: northwind-brand<");
    expect(html).toContain('href="/settings/skills?company=skl_brand_kit_01"');
    expect(html).toContain('title="Open the skill northwind-brand"');
    expect(html).toContain(">Used: renewal-email<");
    expect(html).toContain('href="/settings/skills?selected=skill_renewal"');
  });

  it("says it in Portuguese", () => {
    const html = render(answer([{ type: "text", text: "Here is the slide." }, brandSkill]), "pt-BR");
    expect(html).toContain(">Usou: northwind-brand<");
    expect(html).toContain('title="Abrir a skill northwind-brand"');
  });

  it("shows nothing when the answer used no skill", () => {
    expect(render(answer([{ type: "text", text: "Hello" }]))).not.toContain("skill-uses");
  });

  it("keeps the skill id safe in the link", () => {
    expect(skillHref({ ...brandSkill, skillId: "a&b=c" })).toBe("/settings/skills?company=a%26b%3Dc");
  });
});
