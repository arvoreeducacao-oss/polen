import { describe, expect, it } from "vitest";
import { hiddenThreads, mailContext, MailFollowUp, mailOfSubject, mailThreads } from "./mail-follow-up.ts";
import type { WatchTools } from "./sources.ts";

const now = Date.parse("2026-12-18T11:40:00Z");
const self = "marina@example.com";

function message(id: string, sender: string, date: string, extra: object = {}) {
  return {
    id,
    sender,
    date,
    subject: "Re: Renewal 2027",
    toRecipients: ["Teresa Moura <teresa@example.org>"],
    ...extra,
  };
}

const answered = {
  id: "t_teresa",
  viewUrl: "https://mail.example.com/t_teresa",
  messageCount: 4,
  messages: [
    message("m1", "Marina <marina@example.com>", "2026-12-17T20:42:00Z", { labelIds: ["SENT"] }),
    message("m2", "Teresa Moura <teresa@example.org>", "2026-12-18T00:14:00Z", { labelIds: ["INBOX"] }),
    message("m3", "Marina <marina@example.com>", "2026-12-18T10:00:00Z", { labelIds: ["DRAFT"] }),
  ],
};
const unanswered = {
  id: "t_lia",
  messages: [
    message("m4", "Marina <marina@example.com>", "2026-12-14T12:00:00Z", {
      subject: "Proposal",
      labelIds: ["SENT"],
      toRecipients: ["Lia Prado <lia@example.net>"],
    }),
  ],
};
const newsletter = {
  id: "t_news",
  messages: [
    message("m5", "News <news@example.net>", "2026-12-18T09:00:00Z", { subject: "Weekly", labelIds: ["INBOX"] }),
  ],
};

const subject = (id: string, source: object, state = "waiting") =>
  ({ id, title: id, state, sources: [{ app: "Gmail", title: "", detail: "", url: null, ...source }] }) as never;

function tools(outputs: { inbox: string | null; sent: string | null }, queries: string[] = []): WatchTools {
  return {
    connectors: async () => [
      {
        id: "gmail",
        url: "https://gmailmcp.googleapis.com/mcp/v1",
        tools: [{ name: "search_threads", description: "" }],
      },
    ],
    usable: async () => true,
    call: async (_id, _tool, input) => {
      queries.push(String(input.query));
      const output = String(input.query).startsWith("in:sent") ? outputs.sent : outputs.inbox;
      return output === null ? { output: "failed", isError: true } : { output, isError: false };
    },
  };
}

const page = (...threads: object[]) => JSON.stringify({ threads });

describe("following the person's mail", () => {
  it("says who wrote last, leaving drafts out", () => {
    const [thread] = mailThreads(page(answered), now, self);
    expect(thread).toMatchObject({
      messages: 4,
      waitsFor: "person",
      sent: { name: "Teresa Moura", at: "2026-12-17T20:42:00.000Z" },
      received: { name: "Teresa Moura", at: "2026-12-18T00:14:00.000Z" },
    });
    expect(mailThreads(page(unanswered), now, self)[0]).toMatchObject({ waitsFor: "others", received: null });
    expect(mailThreads("not json", now, self)).toEqual([]);
  });

  it("ties a thread to a subject by its link or its title, never by an empty title", () => {
    const threads = mailThreads(
      page(answered, { ...unanswered, messages: [{ ...unanswered.messages[0], subject: "" }] }),
      now,
      self,
    );
    expect(mailOfSubject(threads, subject("a", { url: "https://mail.example.com/u/0/#inbox/t_teresa" }))?.id).toBe(
      "t_teresa",
    );
    expect(mailOfSubject(threads, subject("b", { title: "RES: renewal 2027" }))?.id).toBe("t_teresa");
    expect(mailOfSubject(threads, subject("c", { app: "Slack", title: "Renewal 2027" }))).toBeNull();
    expect(mailOfSubject(threads, subject("d", {}))).toBeNull();
  });

  it("leaves a title that two threads share untied, unless a link tells them apart", () => {
    const twin = { ...answered, id: "t_twin", viewUrl: "https://mail.example.com/t_twin" };
    const threads = mailThreads(page(answered, twin), now, self);
    expect(mailOfSubject(threads, subject("a", { title: "Renewal 2027" }))).toBeNull();
    expect(
      mailOfSubject(threads, subject("b", { title: "Renewal 2027", url: "https://mail.example.com/t_twin" }))?.id,
    ).toBe("t_twin");
    expect(mailOfSubject(threads.slice(0, 1), subject("c", { title: "Renewal 2027" }))?.id).toBe("t_teresa");
  });

  it("hands the agent both sides, without the mail the person never joined", () => {
    const context = mailContext({
      read: { readAt: now, threads: mailThreads(page(answered, unanswered, newsletter), now, self), hidden: 0 },
      subjects: [subject("sub_contract", { title: "Renewal 2027" })],
      only: null,
      now,
      timeZone: "America/Sao_Paulo",
    });
    expect(context).toContain('with no answer from the person:\n- "Re: Renewal 2027" · Teresa Moura wrote');
    expect(context).toContain("subject sub_contract");
    expect(context).toContain('with no answer from the other side:\n- "Proposal" · the person wrote to Lia Prado');
    expect(context).not.toContain("Weekly");
    expect(context).not.toContain("hid at least");
  });

  it("keeps a subject's conversation to its own mail and warns about what was hidden", () => {
    const read = { readAt: now, threads: mailThreads(page(answered, unanswered), now, self), hidden: 3 };
    const base = { read, subjects: [subject("sub_contract", { title: "Renewal 2027" })], now, timeZone: "UTC" };
    const own = mailContext({ ...base, only: new Set(["sub_contract"]) });
    expect(own).toContain("Teresa Moura");
    expect(own).not.toContain("Lia Prado");
    expect(own).toContain("hid at least 3 more conversations");
    expect(mailContext({ ...base, read: { ...read, hidden: 0 }, only: new Set(["sub_other"]) })).toBe("");
  });

  it("counts what the mail app hid, leaving spam out", () => {
    const counts = [
      { reason: "DATA_PROTECTION_POLICY", omittedCount: 9 },
      { reason: "SPAM", omittedCount: 2 },
    ];
    expect(hiddenThreads(JSON.stringify({ threads: [], omittedContent: { omittedReasonCounts: counts } }))).toBe(9);
    expect(hiddenThreads(page())).toBe(0);
  });

  it("reads inbox and sent once for calls close together, and says nothing when one of them fails", async () => {
    const queries: string[] = [];
    const follow = new MailFollowUp({
      tools: tools({ inbox: page(answered), sent: page(answered, unanswered) }, queries),
      selfEmail: async () => self,
      now: () => now,
    });
    const [first] = await Promise.all([follow.read(), follow.read()]);
    await follow.read();
    expect(first?.threads).toHaveLength(2);
    expect(queries).toHaveLength(2);
    expect(await follow.exchange(subject("a", { title: "Renewal 2027" }))).toEqual({
      threadId: "t_teresa",
      title: "Re: Renewal 2027",
      url: "https://mail.example.com/t_teresa",
      messages: 4,
      readAt: new Date(now).toISOString(),
      sent: { name: "Teresa Moura", at: "2026-12-17T20:42:00.000Z" },
      received: { name: "Teresa Moura", at: "2026-12-18T00:14:00.000Z" },
      waitsFor: "person",
    });
    expect([follow.personOf("t_teresa"), follow.personOf("t_lia"), follow.personOf("t_x")]).toEqual([
      "Teresa Moura",
      "Lia Prado",
      null,
    ]);
    const broken = new MailFollowUp({
      tools: tools({ inbox: page(answered), sent: null }),
      selfEmail: async () => self,
      now: () => now,
    });
    expect(await broken.read()).toBeNull();
  });
});
