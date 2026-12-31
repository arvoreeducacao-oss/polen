import { describe, expect, it } from "vitest";
import { commentView, deviceView, mailSealCid, renderMail, sharedView, spendView } from "./templates.ts";
import { brand } from "@polen/shared/brand";

const frame = { company: "Northwind", settingsUrl: "https://polen.northwind.example/settings/devices#email" };
const actor = { email: "rafael@northwind.example", name: "Rafael Lima" };
const item = { id: "item12345", title: "Q3 planning", kind: "folder" as const };

describe("the e-mail templates", () => {
  it("say who shared what with which role, and link straight to the item", () => {
    const view = sharedView("en", {
      actor,
      item,
      role: "editor",
      company: "Northwind",
      url: "https://polen.northwind.example/drive/f/item12345",
    });
    const mail = renderMail(view, { ...frame, locale: "en" });
    expect(mail.subject).toBe('Rafael Lima shared "Q3 planning" with you');
    expect(mail.text).toContain("Rafael Lima shared a folder with you");
    expect(mail.text).toContain("Folder · Editor");
    expect(mail.text).toContain(`Open in ${brand.name}: https://polen.northwind.example/drive/f/item12345`);
    expect(mail.html).toContain('href="https://polen.northwind.example/drive/f/item12345"');
    expect(mail.html).toContain('href="https://polen.northwind.example/settings/devices#email"');
    expect(mail.html).toContain(`You get this e-mail because you use ${brand.name} at Northwind.`);
    expect(mail.html).not.toMatch(/<script/i);
    expect([...mail.html.matchAll(/<img[^>]*src="([^"]*)"/gi)].map((match) => match[1])).toEqual([
      `cid:${mailSealCid}`,
    ]);
    expect(mail.html).toContain("&nbsp;&nbsp;Northwind</span>");
  });

  it("speak Portuguese and work in light and dark", () => {
    const mail = renderMail(
      sharedView("pt-BR", {
        actor,
        item: { ...item, kind: "conversation" },
        role: "viewer",
        company: "Northwind",
        url: "https://polen.northwind.example/drive/i/item12345",
      }),
      { ...frame, locale: "pt-BR" },
    );
    expect(mail.subject).toBe('Rafael Lima compartilhou "Q3 planning" com você');
    expect(mail.text).toContain("Rafael Lima compartilhou uma conversa com você");
    expect(mail.text).toContain("Conversa · Leitor");
    expect(mail.html).toContain('<html lang="pt-BR">');
    expect(mail.html).toContain('<meta name="color-scheme" content="light dark">');
    expect(mail.html).toContain("@media (prefers-color-scheme: dark)");
  });

  it("escape names and titles in the HTML and keep every line single", () => {
    const view = sharedView("en", {
      actor: { email: "rafael@northwind.example", name: '<b onmouseover="x">Rafael</b>' },
      item: { ...item, title: "Plan\r\nBcc: <script>alert(1)</script>" },
      role: "viewer",
      company: "Northwind",
      url: "https://polen.northwind.example/drive/f/item12345",
    });
    const mail = renderMail(view, { ...frame, locale: "en" });
    expect(mail.html).not.toContain("<script>");
    expect(mail.html).not.toContain("<b onmouseover");
    expect(mail.html).toContain("&lt;script&gt;");
    expect(mail.subject).not.toMatch(/[\r\n]/);
  });

  it("tell a comment apart from a reply, without the comment's text", () => {
    const mention = commentView("en", {
      actor,
      item,
      reason: "mention",
      at: new Date("2026-12-04T17:32:00Z"),
      timeZone: "America/Sao_Paulo",
      url: "https://polen.northwind.example/drive/i/x",
    });
    const reply = commentView("en", {
      actor,
      item,
      reason: "reply",
      at: new Date("2026-12-04T17:40:00Z"),
      timeZone: "America/Sao_Paulo",
      url: "https://polen.northwind.example/drive/i/x",
    });
    expect(mention.subject).toBe('Rafael Lima mentioned you on "Q3 planning"');
    expect(reply.heading).toBe("Rafael Lima replied to your comment");
    expect(mention.item?.detail).toContain("2:32");
    expect(reply.item?.detail).toContain("2:40");
    expect(renderMail(mention, { ...frame, locale: "en" }).html).not.toBe(
      renderMail(reply, { ...frame, locale: "en" }).html,
    );
  });

  it("say when the AI limit comes back, in the company's time zone", () => {
    const warning = spendView("en", {
      state: "warning",
      resetsAt: new Date("2026-12-01T03:00:00Z"),
      timeZone: "America/Sao_Paulo",
      url: "https://polen.northwind.example/settings/ai",
    });
    expect(warning.subject).toBe("You've used 80% of your AI limit this month");
    expect(warning.body).toContain("December 1, 2026");
    const reached = spendView("pt-BR", {
      state: "blocked",
      resetsAt: new Date("2026-12-01T03:00:00Z"),
      timeZone: "America/Sao_Paulo",
      url: "https://polen.northwind.example/settings/ai",
    });
    expect(reached.body).toContain("1 de dezembro de 2026");
  });

  it("name the device and link to the list where it can be removed", () => {
    const view = deviceView("en", {
      device: { kind: "desktop", name: "MacBook Pro" },
      at: new Date("2026-11-26T13:42:00Z"),
      timeZone: "UTC",
      url: "https://polen.northwind.example/settings/devices",
    });
    expect(view.subject).toBe("A desktop was linked to your account");
    expect(view.item?.title).toBe("MacBook Pro");
    expect(view.item?.detail).toContain("November 26, 2026");
    expect(view.action.url).toBe("https://polen.northwind.example/settings/devices");
    const unnamed = deviceView("en", {
      device: { kind: "phone", name: "" },
      at: new Date("2026-11-26T13:42:00Z"),
      timeZone: "UTC",
      url: "https://polen.northwind.example/settings/devices",
    });
    expect(unnamed.item?.title).toBe("Phone");
  });
});
