import { describe, expect, it } from "vitest";
import { renderAppWritePage, renderPage } from "./pages.ts";
import { brand } from "@polen/shared/brand";

const base = { locale: "en" as const, retryHref: "/c/abc", signInHref: "/gateway/sign-in" };

describe("renderPage", () => {
  it("shows the starting page as the seal drawing the Rastro, one line and a bar, and reloads by itself", () => {
    const html = renderPage({ ...base, kind: "starting", domains: ["northwind.example.com"] });
    expect(html).toContain('<meta http-equiv="refresh" content="3">');
    expect(html).toContain("<h1>Getting Pólen ready</h1>");
    expect(html).toContain(`It takes about a minute. ${brand.name} opens by itself.`);
    expect(html).toContain('class="seal working"');
    expect(html).toContain('class="bar"');
    expect(html).not.toContain('class="steps"');
    expect(html).toContain('role="status"');
  });

  it("loads Figtree only from the gateway's own font file", () => {
    const html = renderPage({ ...base, kind: "unavailable", domains: [] });
    expect(html).toContain('src: url("/fonts/figtree.woff2") format("woff2")');
    expect(html).not.toMatch(/https?:\/\//);
  });

  it("offers another Google account when the account is refused", () => {
    const html = renderPage({ ...base, kind: "refused", domains: ["northwind.example.com"] });
    expect(html).toContain('href="/gateway/sign-in"');
    expect(html).toContain("Use another Google account");
    expect(html).toContain("Only @northwind.example.com accounts get in here");
    expect(html.match(/@northwind\.example\.com/g)).toHaveLength(1);
    expect(html).not.toContain("http-equiv");
  });

  it("retries where the person was for other failures", () => {
    const html = renderPage({ ...base, kind: "unavailable", domains: [] });
    expect(html).toContain('href="/c/abc"');
    expect(html).toContain("Try again");
  });

  it("escapes every value it prints", () => {
    const html = renderPage({
      ...base,
      kind: "refused",
      signInHref: '/gateway/sign-in?next="><script>',
      domains: ['evil.example.com"><script>alert(1)</script>'],
    });
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;");
  });
});

describe("renderAppWritePage", () => {
  const request = {
    kind: "confirm" as const,
    app: "Shelf import",
    email: "grace@northwind.example.com",
    name: "Grace Hopper",
    fields: { approval: "sealed" },
    formAction: "/gateway/drive/approvals/pdw_example",
  };
  const importSummary = {
    tool: "import_page" as const,
    title: "Launch plan",
    folder: "Pages",
    bytes: 119_808,
    preview: "shelf:launch-plan · document 2026-09-01T18:27:00.450Z",
    audience: { company: false, groups: ["Sales", "Finance"], groupCount: 3, people: 14 },
    history: { versions: 4, from: "2026-09-01T18:27:00.450Z", to: "2026-09-03T09:00:00.000Z" },
    status: "in-review" as const,
  };

  it("says where the page goes, who sees it and when its versions were made, never the raw request", () => {
    const html = renderAppWritePage({ ...request, locale: "pt-BR", summary: importSummary });
    expect(html).toContain("Shelf import quer salvar no Drive");
    expect(html).not.toContain("seu Drive");
    expect(html).toContain("<dt>Onde</dt><dd>Pages</dd>");
    expect(html).toContain("<dt>Quem vê</dt><dd>Sales, Finance e mais 1, 14 pessoas</dd>");
    expect(html).toMatch(/<dt>Histórico<\/dt><dd>4 versões, 1\s?–\s?3 de set\. de 2026<\/dd>/);
    expect(html).toContain("<dt>Status final</dt><dd>Em revisão</dd>");
    expect(html).toContain("<dt>Tamanho</dt><dd>117 KB</dd>");
    expect(html).not.toContain("shelf:");
    expect(html).not.toMatch(/\d{4}-\d{2}-\d{2}T/);
  });

  it("offers the three answers stacked, allow once first and don't allow last", () => {
    const html = renderAppWritePage({ ...request, locale: "en", summary: importSummary });
    const decisions = [...html.matchAll(/name="decision" value="(\w+)"/g)].map((match) => match[1]);
    expect(decisions).toEqual(["allow_once", "allow_always", "deny"]);
    expect(html).toContain('<div class="choices" role="group" aria-label="Your answer">');
    expect(html).toContain('<button class="primary" type="submit">Allow once</button>');
    expect(html).toContain("Always allow Shelf import");
  });

  it("puts new files in the person's own files when no folder is given, seen only by them", () => {
    const html = renderAppWritePage({
      ...request,
      locale: "en",
      summary: {
        tool: "create",
        title: "Notes",
        folder: null,
        bytes: 2048,
        preview: "# Notes",
        audience: { company: false, groups: [], groupCount: 0, people: 1 },
      },
    });
    expect(html).toContain("<dt>Where</dt><dd>Files</dd>");
    expect(html).toContain("<dt>Who can see it</dt><dd>Only you</dd>");
    expect(html).not.toContain("# Notes");
  });

  it("shows the comment and the new status in words", () => {
    const comment = renderAppWritePage({
      ...request,
      locale: "en",
      summary: {
        tool: "comment",
        title: "Launch plan",
        folder: null,
        bytes: null,
        preview: "Ship on Monday",
        audience: { company: true, groups: [], groupCount: 0, people: 0 },
      },
    });
    expect(comment).toContain("Ship on Monday</p>");
    expect(comment).toContain("<dt>Who can see it</dt><dd>Everyone at the company</dd>");
    expect(comment).not.toContain("<dt>Where</dt>");
    const status = renderAppWritePage({
      ...request,
      locale: "en",
      summary: {
        tool: "set_status",
        title: "Launch plan",
        folder: null,
        bytes: null,
        preview: "decided-b",
        status: "decided",
      },
    });
    expect(status).toContain("Change the status of “Launch plan” to Decided");
    expect(status).not.toContain("decided-b");
  });

  it("escapes what the app and the request say", () => {
    const html = renderAppWritePage({
      ...request,
      app: '<img src=x onerror="alert(1)">',
      locale: "en",
      summary: { ...importSummary, title: "<script>alert(1)</script>", folder: "<b>Pages</b>" },
    });
    expect(html).not.toContain("<script>alert");
    expect(html).not.toContain("<img src=x");
    expect(html).not.toContain("<b>Pages</b>");
  });
});
