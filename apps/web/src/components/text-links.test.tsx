import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { LinkedText } from "./linked-text.tsx";
import { Markdown, TextLinksContext } from "./markdown.tsx";
import { channelLinks, linkPieces } from "./text-links.ts";

const threadUrl = "https://northwind.slack.com/archives/C0SALES01/p1797246649762119?thread_ts=1796841507.689369";
const sources = [
  { title: "#sales, thread about the renewal", detail: "", url: threadUrl },
  { title: "#support", detail: "", url: null },
  { title: "Renewal proposal", detail: "#legal review", url: "https://docs.example.com/d/1" },
];

describe("channelLinks", () => {
  it("links a channel named in a source to the channel of its Slack permalink", () => {
    const channels = channelLinks(sources);
    expect(channels.get("sales")).toBe("https://northwind.slack.com/archives/C0SALES01");
    expect(channels.get("legal")).toBe("https://docs.example.com/d/1");
    expect(channels.has("support")).toBe(false);
  });

  it("ignores a source whose link is not https", () => {
    const channels = channelLinks([
      { title: "#sales", detail: "", url: "javascript:alert(1)" },
      { title: "#ops", detail: "", url: "http://plain.example/ops" },
    ]);
    expect(channels.size).toBe(0);
  });
});

describe("linkPieces", () => {
  const channels = channelLinks(sources);

  it("turns a known channel, an e-mail, a phone with country code and a web address into links", () => {
    expect(
      linkPieces(
        "Ana said in #sales, write to ana@northwind.example or +55 11 91234-5678, see https://x.example/a.",
        channels,
      ),
    ).toEqual([
      "Ana said in ",
      { kind: "channel", text: "#sales", href: "https://northwind.slack.com/archives/C0SALES01" },
      ", write to ",
      { kind: "mail", text: "ana@northwind.example", href: "mailto:ana@northwind.example" },
      " or ",
      { kind: "phone", text: "+55 11 91234-5678", href: "https://wa.me/5511912345678" },
      ", see ",
      { kind: "web", text: "https://x.example/a", href: "https://x.example/a" },
      ".",
    ]);
  });

  it("leaves unknown channels, local numbers, dates, ids and percentages as text", () => {
    const text = "In #support on 10/12 at 08:31, PR #123 was 75% done; call (11) 91234-5678 or C# code.";
    expect(linkPieces(text, channels)).toEqual([text]);
  });
});

describe("LinkedText", () => {
  it("opens web and phone links in a new tab and e-mail in the mail app", () => {
    const html = renderToStaticMarkup(
      <LinkedText text="Ana · ana@northwind.example · +1 555 010 0199" channels={new Map()} />,
    );
    expect(html).toContain('<a href="mailto:ana@northwind.example" data-link-kind="mail">ana@northwind.example</a>');
    expect(html).toContain(
      '<a href="https://wa.me/15550100199" data-link-kind="phone" target="_blank" rel="noopener noreferrer">+1 555 010 0199</a>',
    );
  });
});

describe("Markdown with known channels", () => {
  it("links channels and phones in the agent's text but not inside code or an existing link", () => {
    const html = renderToStaticMarkup(
      <TextLinksContext.Provider value={channelLinks(sources)}>
        <Markdown
          text={"I replied in **#sales**; call +1 555 010 0199. `#sales` stays, [#sales thread](https://a.example/t)."}
        />
      </TextLinksContext.Provider>,
    );
    expect(html).toContain('<strong><a href="https://northwind.slack.com/archives/C0SALES01"');
    expect(html).toContain('href="https://wa.me/15550100199"');
    expect(html).toContain("<code>#sales</code>");
    expect(html).toContain('href="https://a.example/t" target="_blank" rel="noopener noreferrer">#sales thread</a>');
  });

  it("changes nothing outside the agent's screens", () => {
    const html = renderToStaticMarkup(<Markdown text="Call +1 555 010 0199 in #sales." />);
    expect(html).not.toContain("<a");
  });
});
