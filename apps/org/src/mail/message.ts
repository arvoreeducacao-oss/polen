import { randomBytes } from "node:crypto";

export type MailContent = {
  from: { address: string; name: string };
  to: string;
  subject: string;
  text: string;
  html: string;
  messageId: string;
  date: Date;
  inline?: InlineImage[];
};

export type InlineImage = { cid: string; type: string; filename: string; content: Buffer };

const maxEncodedChunkBytes = 45;

function utf8Chunks(text: string): string[] {
  const chunks: string[] = [];
  let current = "";
  let bytes = 0;
  for (const char of text) {
    const size = Buffer.byteLength(char, "utf8");
    if (bytes + size > maxEncodedChunkBytes && current) {
      chunks.push(current);
      current = "";
      bytes = 0;
    }
    current += char;
    bytes += size;
  }
  if (current || chunks.length === 0) chunks.push(current);
  return chunks;
}

export function encodeHeaderWord(text: string): string {
  return utf8Chunks(text)
    .map((chunk) => `=?UTF-8?B?${Buffer.from(chunk, "utf8").toString("base64")}?=`)
    .join("\r\n ");
}

function base64Lines(text: string): string {
  const encoded = Buffer.from(text, "utf8").toString("base64");
  return (encoded.match(/.{1,76}/g) ?? [""]).join("\r\n");
}

function rfc5322Date(date: Date): string {
  return date.toUTCString().replace(/GMT$/, "+0000");
}

const plainAddress = /^[^\s<>()\r\n,;:"]+@[^\s<>()\r\n,;:"]+$/;

export function newMessageId(fromAddress: string): string {
  const domain = fromAddress.slice(fromAddress.lastIndexOf("@") + 1);
  return `<${randomBytes(18).toString("base64url")}@${domain}>`;
}

export function buildMessage(content: MailContent, boundary = `polen-${randomBytes(12).toString("hex")}`): string {
  if (!plainAddress.test(content.from.address) || !plainAddress.test(content.to)) {
    throw new Error("unsafe mail address");
  }
  if (!/^<[A-Za-z0-9_.@-]+>$/.test(content.messageId)) throw new Error("unsafe message id");
  const headers = [
    `From: ${encodeHeaderWord(content.from.name)} <${content.from.address}>`,
    `To: <${content.to}>`,
    `Subject: ${encodeHeaderWord(content.subject)}`,
    `Date: ${rfc5322Date(content.date)}`,
    `Message-ID: ${content.messageId}`,
    `X-Entity-Ref-ID: ${content.messageId.slice(1, -1)}`,
    "MIME-Version: 1.0",
    "Auto-Submitted: auto-generated",
    `Content-Type: multipart/alternative; boundary="${boundary}"`,
  ];
  const part = (type: string, body: string, separator = boundary) =>
    [
      `--${separator}`,
      `Content-Type: ${type}; charset=utf-8`,
      "Content-Transfer-Encoding: base64",
      "",
      base64Lines(body),
    ].join("\r\n");
  const inline = content.inline ?? [];
  for (const image of inline) {
    if (!/^[A-Za-z0-9_.-]+$/.test(image.cid) || !/^image\/[a-z+.-]+$/.test(image.type)) {
      throw new Error("unsafe inline image");
    }
    if (!/^[A-Za-z0-9_.-]+$/.test(image.filename)) throw new Error("unsafe inline image");
  }
  const related = `related-${boundary}`;
  const html = inline.length
    ? [
        `--${boundary}`,
        `Content-Type: multipart/related; type="text/html"; boundary="${related}"`,
        "",
        part("text/html", content.html, related),
        ...inline.map((image) =>
          [
            `--${related}`,
            `Content-Type: ${image.type}; name="${image.filename}"`,
            "Content-Transfer-Encoding: base64",
            `Content-ID: <${image.cid}>`,
            `Content-Disposition: inline; filename="${image.filename}"`,
            "",
            (image.content.toString("base64").match(/.{1,76}/g) ?? [""]).join("\r\n"),
          ].join("\r\n"),
        ),
        `--${related}--`,
      ].join("\r\n")
    : part("text/html", content.html);
  return [...headers, "", part("text/plain", content.text), html, `--${boundary}--`, ""].join("\r\n");
}
