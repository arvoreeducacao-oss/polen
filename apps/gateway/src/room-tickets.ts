import { createHmac, timingSafeEqual } from "node:crypto";
import { DocumentRoomIdentity, DriveId } from "@polen/shared";

export const roomTicketSeconds = 60;

export type RoomPlace = { itemId: string; identity: string };
export type TicketHolder = { computer: string; sid: string };

export class RoomTickets {
  private readonly key: Buffer;
  private readonly nowSeconds: () => number;

  constructor(options: { key: Buffer; nowSeconds?: () => number }) {
    this.key = options.key;
    this.nowSeconds = options.nowSeconds ?? (() => Math.floor(Date.now() / 1000));
  }

  issue(place: RoomPlace, holder: TicketHolder): string {
    const expires = (this.nowSeconds() + roomTicketSeconds).toString(36);
    const payload = [expires, place.itemId, place.identity].join(".");
    return `${payload}.${this.mac(payload, holder).toString("base64url")}`;
  }

  open(ticket: string | null, holder: TicketHolder): RoomPlace | null {
    const [expires, item, room, signature, extra] = (ticket ?? "").split(".");
    if (!expires || !signature || extra !== undefined) return null;
    const itemId = DriveId.safeParse(item);
    const identity = DocumentRoomIdentity.safeParse(room);
    if (!itemId.success || !identity.success) return null;
    const expected = this.mac([expires, item, room].join("."), holder);
    const given = Buffer.from(signature, "base64url");
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
    const until = Number.parseInt(expires, 36);
    if (!Number.isFinite(until) || until < this.nowSeconds()) return null;
    return { itemId: itemId.data, identity: identity.data };
  }

  private mac(payload: string, holder: TicketHolder): Buffer {
    return createHmac("sha256", this.key)
      .update(`polen-room-ticket.v1\n${holder.computer}\n${holder.sid}\n${payload}`)
      .digest();
  }
}
