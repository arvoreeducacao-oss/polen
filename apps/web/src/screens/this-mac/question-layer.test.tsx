import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { ExecutorQuestionText, ExecutorStepText } from "@polen/shared";
import { QuestionCard, StepCard, detailParts } from "./question-layer.tsx";

const site: ExecutorQuestionText = {
  title: "O Pólen quer abrir app.hubspot.com no seu navegador",
  detail:
    "O Pólen do seu computador na nuvem quer fazer isto no seu próprio navegador, neste computador. Só acontece se você permitir aqui.\n\nhttps://app.hubspot.com/contacts/deals",
  code: "https://app.hubspot.com/contacts/deals",
  allow: "Permitir uma vez",
  reason: null,
  points: [],
  always: "Sempre permitir neste site",
  deny: "Negar",
};

describe("the question this computer shows over the chat", () => {
  it("puts the address in its own block, apart from the explanation", () => {
    expect(detailParts(site)).toEqual({
      before:
        "O Pólen do seu computador na nuvem quer fazer isto no seu próprio navegador, neste computador. Só acontece se você permitir aqui.",
      code: "https://app.hubspot.com/contacts/deals",
      after: "",
    });
  });

  it("keeps the whole text as it is when the code is not in it", () => {
    expect(detailParts({ ...site, code: null })).toEqual({ before: site.detail, code: null, after: "" });
  });

  it("offers Allow once, Always allow this site and Deny, with the allow buttons off until it is armed", () => {
    const html = renderToStaticMarkup(<QuestionCard text={site} armed={false} onAnswer={() => undefined} />);

    expect(html).toContain("Sempre permitir neste site");
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*data-el="allow-once"/);
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*data-el="allow-always"/);
    expect(html).not.toMatch(/<button[^>]*disabled=""[^>]*data-el="deny"/);
  });

  it("shows no Always button when the question does not offer it", () => {
    const html = renderToStaticMarkup(
      <QuestionCard text={{ ...site, always: null }} armed onAnswer={() => undefined} />,
    );

    expect(html).not.toContain('data-el="allow-always"');
    expect(html).not.toContain('disabled=""');
  });
});

describe("the first time the person's browser is asked for", () => {
  const setup: ExecutorQuestionText = {
    title: "Deixar o Pólen usar o seu navegador?",
    detail: "",
    code: null,
    reason: "Para: ver os 4 primeiros vídeos do seu feed do YouTube",
    points: [
      "Usa abas próprias, num grupo chamado AI, onde você já está logado. Suas outras abas ficam de fora.",
      "Pede licença antes de abrir um site novo, enviar, comprar ou apagar algo.",
      "Nunca digita senha, código de verificação ou número de cartão.",
    ],
    allow: "Ligar meu navegador",
    always: null,
    deny: "Agora não",
  };

  it("shows what it is for and the three promises, with Turn on my browser and Not now", () => {
    const html = renderToStaticMarkup(<QuestionCard text={setup} armed onAnswer={() => undefined} />);

    expect(html).toContain("Para: ver os 4 primeiros vídeos do seu feed do YouTube");
    expect(html.match(/<li>/g)).toHaveLength(3);
    expect(html).toContain("Ligar meu navegador");
    expect(html).toContain("Agora não");
    expect(html).not.toContain('data-el="allow-always"');
  });

  it("walks through the extension step with Open the page again and Cancel", () => {
    const step: ExecutorStepText = {
      title: "Falta instalar a extensão do Pólen",
      subtitle: "Abri a página dela no seu navegador. O Pólen conecta sozinho quando ela entrar.",
      steps: [
        { text: "Ligado neste computador", state: "done" },
        { text: "Clique em “Usar no Chrome” na página da extensão", state: "now" },
        { text: "Esperando o navegador conectar", state: "waiting" },
      ],
      reopen: "Abrir a página de novo",
      cancel: "Cancelar",
    };
    const html = renderToStaticMarkup(<StepCard text={step} onAction={() => undefined} />);

    expect(html).toContain("question-layer-step-done");
    expect(html).toContain("question-layer-step-now");
    expect(html).toContain('data-el="step-reopen"');
    expect(html).toContain('data-el="step-cancel"');
  });
});
