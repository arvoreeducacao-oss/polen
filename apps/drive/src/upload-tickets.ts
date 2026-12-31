import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { DriveBlobDigest, maxDriveFileBytes } from "@polen/shared";

export const uploadTicketMinutes = 15;
export const uploadTicketPrefix = "pdu_";

const maxTicketLength = 600;

const UploadTicket = z
  .object({
    grantId: z.string().min(1).max(64),
    personId: z.string().min(1).max(64),
    sha256: DriveBlobDigest,
    size: z.number().int().positive().max(maxDriveFileBytes),
    expiresAt: z.number().int().positive(),
  })
  .strict();
export type UploadTicket = z.infer<typeof UploadTicket>;

export function deriveUploadTicketKey(driveMasterKey: Buffer): Buffer {
  return createHmac("sha256", driveMasterKey).update("polen-upload-ticket-key.v1").digest();
}

export class UploadTickets {
  private readonly key: Buffer;
  private readonly now: () => number;

  constructor(options: { key: Buffer; now?: () => number }) {
    this.key = options.key;
    this.now = options.now ?? Date.now;
  }

  issue(file: Omit<UploadTicket, "expiresAt">): { token: string; expiresAt: string } {
    const expiresAt = this.now() + uploadTicketMinutes * 60_000;
    const payload = Buffer.from(JSON.stringify({ ...file, expiresAt } satisfies UploadTicket)).toString("base64url");
    return {
      token: `${uploadTicketPrefix}${payload}.${this.sign(payload)}`,
      expiresAt: new Date(expiresAt).toISOString(),
    };
  }

  open(token: string): UploadTicket | null {
    if (!token.startsWith(uploadTicketPrefix) || token.length > maxTicketLength) return null;
    const [payload, signature, extra] = token.slice(uploadTicketPrefix.length).split(".");
    if (!payload || !signature || extra !== undefined) return null;
    const expected = Buffer.from(this.sign(payload));
    const given = Buffer.from(signature);
    if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
    let json: unknown;
    try {
      json = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    } catch {
      return null;
    }
    const ticket = UploadTicket.safeParse(json);
    return ticket.success && ticket.data.expiresAt > this.now() ? ticket.data : null;
  }

  private sign(payload: string): string {
    return createHmac("sha256", this.key).update(payload).digest("base64url");
  }
}
