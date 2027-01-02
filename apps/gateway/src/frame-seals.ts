import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { DriveBlobDigest } from "@polen/shared";
import type { TicketHolder } from "./room-tickets.ts";

export const frameSealSeconds = 60;

const SealedFrame = z.object({ sha256: DriveBlobDigest, links: z.boolean(), app: z.boolean() }).strict();
export type SealedFrame = z.infer<typeof SealedFrame>;

export type FramePlace = { itemId: string; version: number };

export class FrameSeals {
  private readonly key: Buffer;
  private readonly nowSeconds: () => number;

  constructor(options: { key: Buffer; nowSeconds?: () => number }) {
    this.key = options.key;
    this.nowSeconds = options.nowSeconds ?? (() => Math.floor(Date.now() / 1000));
  }

  issue(place: FramePlace, frame: SealedFrame, holder: TicketHolder): string {
    const expires = (this.nowSeconds() + frameSealSeconds).toString(36);
    const payload = `${expires}.${Buffer.from(JSON.stringify(frame)).toString("base64url")}`;
    return `${payload}.${this.mac(payload, place, holder).toString("base64url")}`;
  }

  open(seal: string | null, place: FramePlace, holder: TicketHolder): SealedFrame | null {
    const [expires, sealed, signature, extra] = (seal ?? "").split(".");
    if (!expires || !sealed || !signature || extra !== undefined) return null;
    const expected = this.mac(`${expires}.${sealed}`, place, holder);
    const given = Buffer.from(signature, "base64url");
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
    const until = Number.parseInt(expires, 36);
    if (!Number.isFinite(until) || until < this.nowSeconds()) return null;
    const frame = SealedFrame.safeParse(JSON.parse(Buffer.from(sealed, "base64url").toString("utf8")));
    return frame.success ? frame.data : null;
  }

  private mac(payload: string, place: FramePlace, holder: TicketHolder): Buffer {
    return createHmac("sha256", this.key)
      .update(`polen-frame-seal.v1\n${holder.computer}\n${holder.sid}\n${place.itemId}\n${place.version}\n${payload}`)
      .digest();
  }
}
