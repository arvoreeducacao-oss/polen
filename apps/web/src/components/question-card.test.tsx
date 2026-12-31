import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { describe, expect, it } from "vitest";
import { ApprovalQuestion, type Approval, type Message, type QuestionAnswersPart } from "@polen/shared";
import { translate, type Locale, type MessageKey } from "@polen/shared/i18n";
import { I18nProvider } from "../lib/i18n.tsx";
import { ApprovalCard } from "./approval-card.tsx";
import { AssistantMessage } from "./message-view.tsx";
import { answerText, changedAnswersText } from "./question-answers.tsx";

const questions = ApprovalQuestion.parse({
  questions: [
    {
      header: "Foco",
      question: "Qual é o foco da apresentação?",
      options: [
        { label: "Resultado contra a meta", description: "Abre pelo número do trimestre", recommended: true },
        { label: "Crescimento por região", description: "Mostra onde a venda cresceu e onde caiu" },
        { label: "Plano do próximo trimestre" },
      ],
    },
    {
      header: "O que entra",
      question: "O que entra na apresentação?",
      multiple: true,
      options: [{ label: "Gráfico de vendas mês a mês" }, { label: "Ranking dos vendedores" }],
    },
  ],
}).questions;

function asking(overrides: Partial<Approval> = {}): Approval {
  return {
    id: "apr_q1",
    conversationId: "chat_1",
    messageId: null,
    kind: "question",
    title: "Qual é o foco da apresentação?",
    message: { key: "question.waiting", params: { question: "Qual é o foco da apresentação?" } },
    detail: "",
    source: "",
    status: "pending",
    decision: null,
    sessionAllowed: false,
    question: { questions },
    createdAt: "2026-12-14T10:00:00Z",
    ...overrides,
  };
}

function render(node: ReactNode, locale: Locale = "pt-BR"): string {
  return renderToStaticMarkup(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={["/c/chat_1"]}>
        <I18nProvider locale={locale}>{node}</I18nProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const part: QuestionAnswersPart = {
  type: "question_answers",
  approvalId: "apr_q1",
  items: [
    {
      header: "Foco",
      question: "Qual é o foco da apresentação?",
      answers: ["Resultado contra a meta"],
      status: "answered",
    },
    {
      header: "O que entra",
      question: "O que entra na apresentação?",
      answers: ["Gráfico de vendas mês a mês"],
      status: "skipped",
    },
  ],
  written: null,
  questions,
  answers: [
    { picked: [0], other: null, skipped: false },
    { picked: [], other: null, skipped: true },
  ],
};

function message(parts: Message["parts"], status: Message["status"] = "done"): Message {
  return {
    id: "msg_1",
    conversationId: "chat_1",
    role: "assistant",
    parts,
    status,
    model: null,
    modelLabel: null,
    connectionLabel: null,
    usage: null,
    errorCode: null,
    compareGroup: null,
    chosen: null,
    feedback: null,
    createdAt: "2026-12-14T10:00:00Z",
  };
}

describe("the card that asks with options", () => {
  it("shows the steps, the question, the options with the recommended one picked and the keys", () => {
    const html = render(<ApprovalCard approval={asking()} />);
    expect(html).toContain('data-el="question-card"');
    expect(html).toContain("Foco");
    expect(html).toContain("O que entra");
    expect(html).toContain("1 de 2");
    expect(html).toContain("Qual é o foco da apresentação?");
    expect(html).toContain('role="radiogroup"');
    expect(html).toMatch(/role="radio" aria-checked="true"[^>]*data-picked="true"[^>]*data-question-option="0"/);
    expect(html).toContain("Recomendado");
    expect(html).toContain("Abre pelo número do trimestre");
    expect(html).toContain("Outra resposta");
    expect(html).toContain("Teclas 1 a 4 e Enter");
    expect(html).toContain("Pular");
    expect(html).toContain("Próxima");
    expect(html).not.toContain("Voltar");
  });

  it("sends at once when there is a single question", () => {
    const html = render(<ApprovalCard approval={asking({ question: { questions: questions.slice(0, 1) } })} />, "en");
    expect(html).not.toContain("1 of 1");
    expect(html).toContain("Send answer");
    expect(html).toContain("Skip");
  });

  it("shows the preview beside the options in a sandbox that runs nothing", () => {
    const html = render(
      <ApprovalCard
        approval={asking({
          question: {
            questions: ApprovalQuestion.parse({
              questions: [
                {
                  header: "Capa",
                  question: "Qual capa abre a apresentação?",
                  options: [
                    { label: "Número grande", preview: { format: "html", content: "<h1>R$ 4,2 mi</h1>" } },
                    { label: "Frase de abertura", preview: { format: "text", content: "O trimestre em uma frase" } },
                  ],
                },
              ],
            }).questions,
          },
        })}
      />,
    );
    expect(html).toContain("question-body with-preview");
    expect(html).toContain("Prévia de Número grande");
    expect(html).toContain('sandbox=""');
    expect(html).toContain("default-src &#x27;none&#x27;");
    expect(html).toContain("Setas trocam a prévia");
  });

  it("only offers skip on another device, where the person cannot answer", () => {
    const html = render(<ApprovalCard approval={asking()} send={async () => undefined} />);
    expect(html).toContain("Abra o Pólen no computador que perguntou");
    expect(html).toContain("Pular");
    expect(html).not.toContain('data-question-option="0"');
  });

  it("says in the waiting list what the assistant asks", () => {
    expect(translate("pt-BR", "question.waiting" as MessageKey, { question: "Qual é o foco?" })).toBe(
      "O Pólen pergunta: Qual é o foco?",
    );
  });
});

describe("the answers in the conversation", () => {
  it("show on the person's side, with what was skipped and the change button once the reply is over", () => {
    const html = render(<AssistantMessage message={message([part])} onAsk={() => undefined} />);
    expect(html).toContain('data-el="question-answers"');
    expect(html).toContain("Suas respostas");
    expect(html).toContain("Resultado contra a meta");
    expect(html).toContain("Pulou, seguiu com Gráfico de vendas mês a mês");
    expect(html).toContain("Mudar");
  });

  it("have no change button while the reply runs", () => {
    const html = render(<AssistantMessage message={message([part], "streaming")} onAsk={() => undefined} />);
    expect(html).toContain("Suas respostas");
    expect(html).not.toContain('data-el="question-answers-change"');
  });

  it("turn into a message for the assistant when changed", () => {
    const t = (key: MessageKey, vars?: Record<string, string | number>) => translate("pt-BR", key, vars);
    expect(answerText(part.items[1]!, t)).toBe("Pulou, seguiu com Gráfico de vendas mês a mês");
    expect(changedAnswersText(part.items, "e deixa curto", t)).toBe(
      "Mudei minhas respostas:\n- Foco: Resultado contra a meta\n- O que entra: Pulou, seguiu com Gráfico de vendas mês a mês\ne deixa curto",
    );
  });
});
