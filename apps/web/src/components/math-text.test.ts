import { describe, expect, it } from "vitest";
import { prepareMath } from "./math-text.ts";

describe("prepareMath", () => {
  it("turns single dollars around math into the math delimiter", () => {
    expect(prepareMath("The area is $\\pi r^2$ here.")).toBe("The area is $$\\pi r^2$$ here.");
  });

  it("leaves prices alone", () => {
    expect(prepareMath("It costs $5 and $10 a month, $20,000 a year.")).toBe(
      "It costs $5 and $10 a month, $20,000 a year.",
    );
  });

  it("reads \\( \\) as inline math and \\[ \\] as a block", () => {
    expect(prepareMath("so \\(x+1\\) and\n\\[\n\\int_0^1 x\\,dx\n\\]")).toBe(
      "so $$x+1$$ and\n\n$$\n\\int_0^1 x\\,dx\n$$\n",
    );
  });

  it("keeps blocks that already use double dollars", () => {
    expect(prepareMath("$$\na^2+b^2=c^2\n$$")).toBe("$$\na^2+b^2=c^2\n$$");
  });

  it("never touches code", () => {
    const text = "Use `$HOME` and\n```bash\necho $PATH $x$\n```\nthen $y$.";
    expect(prepareMath(text)).toBe("Use `$HOME` and\n```bash\necho $PATH $x$\n```\nthen $$y$$.");
  });
});

describe("prepareMath in lists", () => {
  it("puts a $$ line inside a list item on its own block, keeping the item's indent", () => {
    const text = [
      "1. **Montante:**",
      "   $$M = C \\cdot (1+i)^t$$",
      "   Aqui, M é o montante.",
      "2. **Exemplo:**",
      "   $$1000 \\cdot 1{,}1^3 = 1331$$",
      "   Com juros simples, seria 1300.",
    ].join("\n");

    expect(prepareMath(text)).toBe(
      [
        "1. **Montante:**",
        "",
        "   $$",
        "   M = C \\cdot (1+i)^t",
        "   $$",
        "",
        "   Aqui, M é o montante.",
        "2. **Exemplo:**",
        "",
        "   $$",
        "   1000 \\cdot 1{,}1^3 = 1331",
        "   $$",
        "",
        "   Com juros simples, seria 1300.",
      ].join("\n"),
    );
  });

  it("keeps \\[ \\] blocks inside the list item too", () => {
    expect(prepareMath("- Fórmula:\n  \\[\n  a^2 + b^2 = c^2\n  \\]\n  e pronto")).toBe(
      "- Fórmula:\n\n  $$\n  a^2 + b^2 = c^2\n  $$\n\n  e pronto",
    );
  });

  it("opens a block when the formula is the whole item", () => {
    expect(prepareMath("- $$E = mc^2$$")).toBe("-\n\n  $$\n  E = mc^2\n  $$\n");
  });

  it("leaves inline $$ in the middle of a sentence inline", () => {
    expect(prepareMath("The value $$x^2$$ grows fast.")).toBe("The value $$x^2$$ grows fast.");
  });
});
