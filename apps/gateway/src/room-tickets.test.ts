import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { DocumentRoomTicket } from "@polen/shared";
import { RoomTickets, roomTicketSeconds } from "./room-tickets.ts";

const place = { itemId: "launch_plan_0001", identity: "a1b2c3d4e5f60718" };
const ada = { computer: "moss-ada", sid: "ses_ada" };

describe("tickets into a live document", () => {
  it("opens only for the same session of the same computer", () => {
    const tickets = new RoomTickets({ key: randomBytes(32) });
    const ticket = tickets.issue(place, ada);
    expect(DocumentRoomTicket.parse({ ticket })).toEqual({ ticket });
    expect(tickets.open(ticket, ada)).toEqual(place);
    expect(tickets.open(ticket, { ...ada, sid: "ses_other" })).toBeNull();
    expect(tickets.open(ticket, { ...ada, computer: "moss-bruno" })).toBeNull();
    expect(new RoomTickets({ key: randomBytes(32) }).open(ticket, ada)).toBeNull();
  });

  it("fits the longest file address", () => {
    const tickets = new RoomTickets({ key: randomBytes(32) });
    const ticket = tickets.issue({ ...place, itemId: "a".repeat(64) }, ada);
    expect(DocumentRoomTicket.safeParse({ ticket }).success).toBe(true);
  });

  it("stops opening after a minute", () => {
    let now = 1_000;
    const tickets = new RoomTickets({ key: randomBytes(32), nowSeconds: () => now });
    const ticket = tickets.issue(place, ada);
    now += roomTicketSeconds;
    expect(tickets.open(ticket, ada)).toEqual(place);
    now += 1;
    expect(tickets.open(ticket, ada)).toBeNull();
  });

  it("refuses a ticket changed on the way", () => {
    const tickets = new RoomTickets({ key: randomBytes(32) });
    const [expires, , identity, signature] = tickets.issue(place, ada).split(".");
    for (const changed of [
      [expires, "another_file_001", identity, signature].join("."),
      ["zzzzzz", place.itemId, identity, signature].join("."),
      [expires, place.itemId, identity].join("."),
      [expires, place.itemId, identity, signature, "more"].join("."),
      randomBytes(32).toString("base64url"),
      "",
    ]) {
      expect(tickets.open(changed, ada)).toBeNull();
    }
    expect(tickets.open(null, ada)).toBeNull();
  });
});
