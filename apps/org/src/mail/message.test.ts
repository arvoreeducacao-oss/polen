import { describe, expect, it } from "vitest";
import { buildMessage, encodeHeaderWord, newMessageId } from "./message.ts";

function decodeWords(header: string): string {
  return header
    .split(/\r\n /)
    .map((word) => /^=\?UTF-8\?B\?([^?]*)\?=$/.exec(word.trim())?.[1] ?? "")
    .map((encoded) => Buffer.from(encoded, "base64").toString("utf8"))
    .join("");
}

function partBody(message: string, type: string): string {
  const start = message.indexOf(`Content-Type: ${type}; charset=utf-8`);
  const body = message.slice(message.indexOf("\r\n\r\n", start) + 4, message.indexOf("\r\n--", start));
  return Buffer.from(body.replace(/\r\n/g, ""), "base64").toString("utf8");
}

const content = {
  from: { address: "polen@northwind.example", name: "Moss · Northwind" },
  to: "iara@northwind.example",
  subject: 'Rafael Lima shared "Café menu — 3rd quarter ✓" with you',
  text: "Hello Zoë\nOpen in Moss: https://polen.northwind.example/drive/i/abc12345",
  html: "<p>Hello Zoë</p>",
  messageId: "<abc123@northwind.example>",
  date: new Date("2026-11-26T13:00:00Z"),
};

describe("the mail message", () => {
  it("encodes the subject and sender name so any text stays on one header", () => {
    const message = buildMessage(content, "moss-boundary");
    const subject = /^Subject: (.*(?:\r\n .*)*)$/m.exec(message)?.[1] ?? "";
    expect(decodeWords(subject)).toBe(content.subject);
    expect(message).toContain("From: =?UTF-8?B?");
    expect(message).toContain(" <polen@northwind.example>\r\n");
    expect(message).toContain("Date: Thu, 26 Nov 2026 13:00:00 +0000");
    expect(message).toContain("Message-ID: <abc123@northwind.example>");
    expect(message).toContain("X-Entity-Ref-ID: abc123@northwind.example\r\n");
    expect(message).toContain("Auto-Submitted: auto-generated");
    expect(message).toContain('Content-Type: multipart/alternative; boundary="moss-boundary"');
    expect(message.endsWith("--moss-boundary--\r\n")).toBe(true);
  });

  it("carries the text and the HTML as they were written", () => {
    const message = buildMessage(content, "moss-boundary");
    expect(partBody(message, "text/plain")).toBe(content.text);
    expect(partBody(message, "text/html")).toBe(content.html);
    expect(message.split("\r\n").every((line) => line.length <= 998)).toBe(true);
  });

  it("carries the seal inside the HTML part, so no image loads from outside", () => {
    const seal = {
      cid: "polen-seal",
      type: "image/png",
      filename: "polen.png",
      content: Buffer.from([137, 80, 78, 71]),
    };
    const message = buildMessage({ ...content, html: '<img src="cid:polen-seal">', inline: [seal] }, "moss-boundary");
    expect(message).toContain('Content-Type: multipart/related; type="text/html"; boundary="related-moss-boundary"');
    expect(message).toContain("Content-ID: <polen-seal>");
    expect(message).toContain('Content-Disposition: inline; filename="polen.png"');
    expect(message).toContain(
      `\r\n${seal.content.toString("base64")}\r\n--related-moss-boundary--\r\n--moss-boundary--\r\n`,
    );
    expect(partBody(message, "text/html")).toBe('<img src="cid:polen-seal">');
    expect(() => buildMessage({ ...content, inline: [{ ...seal, cid: "a>\r\nBcc: x" }] })).toThrow();
  });

  it("cannot be used to add headers", () => {
    const injected = buildMessage({ ...content, subject: "Hi\r\nBcc: mallory@elsewhere.example" });
    expect(injected).not.toMatch(/^Bcc:/m);
    expect(() => buildMessage({ ...content, to: "iara@northwind.example\r\nBcc: x@y.example" })).toThrow();
    expect(() => buildMessage({ ...content, messageId: "<a>\r\nBcc: x" })).toThrow();
  });

  it("splits long words on whole characters", () => {
    const long = "é✓".repeat(40);
    const encoded = encodeHeaderWord(long);
    expect(decodeWords(encoded)).toBe(long);
    expect(encoded.split("\r\n ").every((word) => word.length <= 75)).toBe(true);
  });

  it("makes message ids on the sender's domain", () => {
    expect(newMessageId("polen@northwind.example")).toMatch(/^<[A-Za-z0-9_-]+@northwind\.example>$/);
  });
});
