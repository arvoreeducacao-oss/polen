import { describe, expect, it } from "vitest";
import { Question, type Question as QuestionType } from "@polen/shared";
import {
  advance,
  answersBody,
  draftReady,
  draftSummary,
  goTo,
  isLastStep,
  openOther,
  pickOption,
  previewDocument,
  shownPreview,
  skipBody,
  startFlow,
  writeOther,
  writtenBody,
} from "./question-flow.ts";

const focus: QuestionType = Question.parse({
  header: "Foco",
  question: "Qual é o foco da apresentação?",
  options: [
    { label: "Resultado contra a meta", recommended: true },
    { label: "Crescimento por região" },
    { label: "Plano do próximo trimestre" },
  ],
});

const content: QuestionType = Question.parse({
  header: "O que entra",
  question: "O que entra na apresentação?",
  multiple: true,
  options: [{ label: "Gráfico mês a mês", recommended: true }, { label: "Ranking" }, { label: "Comparação com 2025" }],
});

const cover: QuestionType = Question.parse({
  header: "Capa",
  question: "Qual capa abre a apresentação?",
  options: [
    { label: "Número grande", preview: { format: "html", content: "<h1>R$ 4,2 mi</h1>" } },
    { label: "Gráfico", preview: { format: "html", content: "<svg></svg>" } },
    { label: "Frase de abertura" },
  ],
});

describe("the question card's steps", () => {
  it("starts with the recommended options picked", () => {
    const flow = startFlow([focus, content]);
    expect(flow.step).toBe(0);
    expect(flow.drafts.map((draft) => draft.picked)).toEqual([[0], [0]]);
    expect(draftReady(flow.drafts[0])).toBe(true);
  });

  it("keeps one answer for a single question and toggles many for a multiple one", () => {
    let flow = pickOption(startFlow([focus, content]), focus, 2);
    expect(flow.drafts[0]?.picked).toEqual([2]);
    flow = advance(flow);
    expect(flow.step).toBe(1);
    flow = pickOption(flow, content, 2);
    flow = pickOption(flow, content, 0);
    expect(flow.drafts[1]?.picked).toEqual([2]);
    expect(isLastStep(flow)).toBe(true);
    expect(answersBody(flow)).toEqual({
      answers: [
        { picked: [2], other: null, skipped: false },
        { picked: [2], other: null, skipped: false },
      ],
      written: null,
    });
  });

  it("turns the other field into the answer and clears the picks of a single question", () => {
    let flow = openOther(startFlow([focus]), focus);
    expect(flow.drafts[0]).toMatchObject({ picked: [], otherOpen: true });
    expect(draftReady(flow.drafts[0])).toBe(false);
    flow = writeOther(flow, "  Só o resultado  ");
    expect(draftReady(flow.drafts[0])).toBe(true);
    expect(answersBody(flow).answers[0]).toEqual({ picked: [], other: "Só o resultado", skipped: false });
    expect(draftSummary(focus, flow.drafts[0])).toBe("Só o resultado");
  });

  it("does not go on without an answer and only goes back to steps already seen", () => {
    const empty = startFlow([Question.parse({ ...content, options: content.options.map(({ label }) => ({ label })) })]);
    expect(advance(empty)).toBe(empty);
    const flow = startFlow([focus, content]);
    expect(goTo(flow, 1)).toBe(flow);
    const ahead = advance(flow);
    expect(goTo(ahead, 0).step).toBe(0);
  });

  it("skips the current and later questions but keeps the ones answered before", () => {
    const flow = advance(pickOption(startFlow([focus, content]), focus, 1));
    expect(skipBody(flow)).toEqual({
      answers: [
        { picked: [1], other: null, skipped: false },
        { picked: [], other: null, skipped: true },
      ],
      written: null,
    });
    expect(skipBody(startFlow([focus, content])).answers.every((answer) => answer.skipped)).toBe(true);
  });

  it("sends what was written in the message box for the questions not yet answered", () => {
    const flow = advance(startFlow([focus, content]));
    expect(writtenBody(flow, "  só o gráfico  ")).toEqual({
      answers: [{ picked: [0], other: null, skipped: false }],
      written: "só o gráfico",
    });
  });

  it("reopens with the answers given, falling back to the recommended ones where the person skipped", () => {
    const flow = startFlow(
      [focus, content],
      [
        { picked: [], other: "Outra coisa", skipped: false },
        { picked: [], other: null, skipped: true },
      ],
    );
    expect(flow.drafts[0]).toEqual({ picked: [], other: "Outra coisa", otherOpen: true });
    expect(flow.drafts[1]?.picked).toEqual([0]);
  });
});

describe("the option preview", () => {
  it("follows the option under the pointer, then the picked one, then the first with a preview", () => {
    const flow = startFlow([cover]);
    expect(shownPreview(cover, flow.drafts[0], null)).toBe(0);
    expect(shownPreview(cover, flow.drafts[0], 1)).toBe(1);
    expect(shownPreview(cover, pickOption(flow, cover, 1).drafts[0], null)).toBe(1);
    expect(shownPreview(cover, pickOption(flow, cover, 2).drafts[0], 2)).toBe(0);
  });

  it("wraps the HTML in a page that blocks scripts and every network call", () => {
    const page = previewDocument(
      '<meta http-equiv="refresh" content="0;url=https://evil.example"><script>alert(1)</script><link rel="stylesheet" href="https://evil.example/a.css"><h1>Capa</h1>',
    );
    expect(page).toContain("default-src 'none'");
    expect(page).toContain("script-src 'none'");
    expect(page).toContain("connect-src 'none'");
    expect(page).not.toContain("evil.example");
    expect(page).not.toContain("refresh");
    expect(page).not.toContain("<link");
    expect(page).not.toContain("<script>alert");
    expect(page).toContain("<h1>Capa</h1>");
  });
});
