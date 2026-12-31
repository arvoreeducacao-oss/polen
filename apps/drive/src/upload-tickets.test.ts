import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { UploadTickets, deriveUploadTicketKey, uploadTicketMinutes } from "./upload-tickets.ts";

const file = { grantId: "grant_00000001", personId: "person_ada_0001", sha256: "a".repeat(64), size: 1200 };

describe("the ticket that sends one file", () => {
  it("opens with what it was made for, until it expires", () => {
    let now = Date.parse("2027-01-04T10:00:00.000Z");
    const tickets = new UploadTickets({ key: deriveUploadTicketKey(randomBytes(32)), now: () => now });
    const { token, expiresAt } = tickets.issue(file);
    expect(expiresAt).toBe("2027-01-04T10:15:00.000Z");
    expect(tickets.open(token)).toEqual({ ...file, expiresAt: Date.parse(expiresAt) });
    now += uploadTicketMinutes * 60_000;
    expect(tickets.open(token)).toBeNull();
  });

  it("refuses a ticket somebody changed, or one another Drive made", () => {
    const tickets = new UploadTickets({ key: deriveUploadTicketKey(randomBytes(32)) });
    const { token } = tickets.issue(file);
    const [payload, signature] = token.slice("pdu_".length).split(".");
    const bigger = Buffer.from(JSON.stringify({ ...file, size: 9_000_000, expiresAt: Date.now() + 60_000 })).toString(
      "base64url",
    );
    const other = new UploadTickets({ key: deriveUploadTicketKey(randomBytes(32)) });
    for (const bad of [
      `pdu_${bigger}.${signature}`,
      `pdu_${payload}`,
      `pdu_${payload}.${signature}.x`,
      `${payload}.${signature}`,
      other.issue(file).token,
      "pdu_",
    ]) {
      expect(tickets.open(bad)).toBeNull();
    }
  });
});
