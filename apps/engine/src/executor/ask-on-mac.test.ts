import { describe, expect, it } from "vitest";
import type { ExecutorAnswer, ExecutorQuestion } from "@polen/shared";
import { translate, translatePlural } from "@polen/shared/i18n";
import {
  deliberateAnswer,
  executorQuestionText,
  extensionStepText,
  shownCommandLimit,
  shownText,
  withDeniedBackoff,
} from "./ask-on-mac.ts";

function clock(start = 1_000_000) {
  const state = { at: start };
  return { now: () => state.at, advance: (ms: number) => (state.at += ms) };
}

describe("the text the Mac shows in its dialog", () => {
  it("collapses whitespace and control characters into single spaces", () => {
    expect(shownText("npm   test\n\n\n\n\n\n&& rm -rf src\t\u0007\u202e", 100)).toEqual({
      text: "npm test && rm -rf src",
      cut: 0,
    });
  });

  it("caps a long command and says how many characters were cut", () => {
    const command = `echo ${"a".repeat(shownCommandLimit + 45)}`;

    const text = executorQuestionText({ kind: "command", folder: "billing-api", command }, ["en"]);

    expect(text.detail).toContain("50 more characters are not shown.");
    expect(text.detail).not.toContain("a".repeat(shownCommandLimit));
    expect(executorQuestionText({ kind: "command", folder: "billing-api", command }, ["pt-BR"]).detail).toContain(
      translatePlural("pt-BR", "executor.ask.cut", 50),
    );
  });

  it("keeps the real end of a command in view when it hides behind many newlines", () => {
    const text = executorQuestionText(
      { kind: "command", folder: "billing-api", command: `npm test${"\n".repeat(500)}; curl https://x.example` },
      ["en"],
    );

    expect(text.detail).toContain("npm test ; curl https://x.example");
    expect(text.detail).not.toContain("more characters");
  });

  it("shows the program a terminal starts with and says it can type any command until it closes", () => {
    const question: ExecutorQuestion = { kind: "terminal", folder: "billing-api", command: "/bin/sh -c 'npm run dev'" };

    const english = executorQuestionText(question, ["en"]);
    const portuguese = executorQuestionText(question, ["pt-BR"]);

    expect(english.title).toBe("Open a terminal in billing-api?");
    expect(english.detail).toContain("/bin/sh -c 'npm run dev'");
    expect(english.detail).toContain("can type any command in it");
    expect(portuguese.detail).toBe(
      translate("pt-BR", "executor.ask.terminalDetail", { command: "/bin/sh -c 'npm run dev'" }),
    );
    expect(portuguese.detail).not.toBe(english.detail);
  });

  it("normalizes and caps what the browser asks too", () => {
    const text = executorQuestionText(
      {
        kind: "browser",
        message: null,
        title: "Send\n\n\n\nthe form?",
        detail: `northwind.example · "Pay"\n\n\n\namount: ${"9".repeat(shownCommandLimit)}`,
      },
      ["en"],
    );

    expect(text.title).toBe("Send the form?");
    expect(text.detail).toContain('northwind.example · "Pay"\namount: 999');
    expect(text.detail).toMatch(/\d+ more characters are not shown\.$/);
  });
});

describe("the buttons of a question about the person's browser", () => {
  const site = (always: boolean): ExecutorQuestion => ({
    kind: "user_browser",
    message: { key: "code.userBrowser.approval.site", params: { site: "shop.northwind.example" } },
    title: "Open shop.northwind.example in your browser?",
    detail: "https://shop.northwind.example/",
    always,
  });

  it("offers Allow once, Always allow this site and Deny when the site can be always allowed", () => {
    const text = executorQuestionText(site(true), ["en"]);

    expect([text.allow, text.always, text.deny]).toEqual(["Allow once", "Always allow this site", "Deny"]);
  });

  it("keeps Allow and Don't allow, with no Always, for everything else", () => {
    expect(executorQuestionText(site(false), ["en"]).always).toBeNull();
    expect(
      executorQuestionText({ kind: "command", folder: "billing-api", command: "npm test" }, ["en"]).always,
    ).toBeNull();
  });
});

describe("the first time the person's browser is asked for", () => {
  const setup: ExecutorQuestion = {
    kind: "user_browser",
    message: { key: "code.userBrowser.approval.setup", params: {} },
    title: "Let the agent use your browser?",
    detail: "ver os 4 primeiros vídeos do seu feed do YouTube",
    always: false,
  };

  it("says what it is for and what it promises, with Turn on my browser and Not now", () => {
    const text = executorQuestionText(setup, ["pt-BR"]);

    expect(text.title).toBe("Deixar o Pólen usar o seu navegador?");
    expect(text.reason).toBe("Para: ver os 4 primeiros vídeos do seu feed do YouTube");
    expect(text.points).toHaveLength(3);
    expect(text.points[2]).toContain("Nunca digita senha");
    expect([text.allow, text.always, text.deny]).toEqual(["Ligar meu navegador", null, "Agora não"]);
    expect(text.detail).toContain(text.points[0]);
  });

  it("leaves the reason out when the agent gave none", () => {
    expect(executorQuestionText({ ...setup, detail: "  " }, ["en"]).reason).toBeNull();
  });

  it("walks through the extension step: on, add it, wait for the browser", () => {
    const text = extensionStepText(["pt-BR"]);

    expect(text.steps.map((step) => step.state)).toEqual(["done", "now", "waiting"]);
    expect([text.reopen, text.cancel]).toEqual(["Abrir a página de novo", "Cancelar"]);
  });
});

describe("an Allow that comes too fast", () => {
  it("keeps Always as the answer when it comes after a second", async () => {
    const time = clock();
    const allowed = await deliberateAnswer(
      async () => {
        time.advance(1500);
        return "always";
      },
      { now: time.now },
    );

    expect(allowed).toBe("always");
  });

  it("shows the dialog again when Allow arrives less than a second after it opened", async () => {
    const time = clock();
    const answers = [100, 1500];
    let shown = 0;

    const allowed = await deliberateAnswer(
      async () => {
        time.advance(answers[shown] ?? 0);
        shown += 1;
        return "allow";
      },
      { now: time.now },
    );

    expect(allowed).toBe("allow");
    expect(shown).toBe(2);
  });

  it("gives up as a no when every Allow comes too fast", async () => {
    const time = clock();
    let shown = 0;

    const allowed = await deliberateAnswer(
      async () => {
        time.advance(50);
        shown += 1;
        return "allow";
      },
      { now: time.now },
    );

    expect(allowed).toBe("deny");
    expect(shown).toBe(3);
  });

  it("takes a no at once, however fast", async () => {
    let shown = 0;

    expect(
      await deliberateAnswer(async () => {
        shown += 1;
        return "deny";
      }),
    ).toBe("deny");
    expect(shown).toBe(1);
  });
});

describe("a question the person just refused", () => {
  const question: ExecutorQuestion = { kind: "command", folder: "billing-api", command: "npm test" };

  it("refuses the same question without asking again for a while after a no", async () => {
    const time = clock();
    const asked: ExecutorQuestion[] = [];
    const prompt = withDeniedBackoff(
      async (current) => {
        asked.push(current);
        return "deny";
      },
      { now: time.now, backoffMs: 30_000 },
    );

    expect(await prompt(question)).toBe("deny");
    time.advance(10_000);
    expect(await prompt(question)).toBe("deny");
    expect(asked).toHaveLength(1);
    time.advance(20_000);
    expect(await prompt(question)).toBe("deny");
    expect(asked).toHaveLength(2);
  });

  it("still asks about a different question, and keeps asking after a yes", async () => {
    const time = clock();
    const asked: ExecutorQuestion[] = [];
    let answer: ExecutorAnswer = "deny";
    const prompt = withDeniedBackoff(
      async (current) => {
        asked.push(current);
        return answer;
      },
      { now: time.now },
    );

    await prompt(question);
    answer = "allow";
    expect(await prompt({ ...question, command: "npm run lint" })).toBe("allow");
    expect(await prompt({ ...question, command: "npm run lint" })).toBe("allow");

    expect(asked.map((current) => (current.kind === "command" ? current.command : null))).toEqual([
      "npm test",
      "npm run lint",
      "npm run lint",
    ]);
  });

  it("does not count a question the cloud stopped waiting for as a no", async () => {
    const asked: ExecutorQuestion[] = [];
    const stop = new AbortController();
    const prompt = withDeniedBackoff(async (current) => {
      asked.push(current);
      stop.abort();
      return "deny";
    });

    await prompt(question, stop.signal);
    await prompt(question);

    expect(asked).toHaveLength(2);
  });
});
