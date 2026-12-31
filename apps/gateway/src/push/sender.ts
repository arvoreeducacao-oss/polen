import webpush from "web-push";
import { z } from "zod";
import type { PushSubscription } from "./store.ts";

const OwnPath = z
  .string()
  .max(500)
  .regex(/^\/(?!\/)[^\s\\]*$/);

export const PushMessage = z.object({
  type: z.enum(["approval", "task", "agent"]),
  tag: z.string().regex(/^[a-z0-9_]{1,80}$/),
  title: z.string().min(1).max(120),
  body: z.string().max(300),
  url: OwnPath,
  callBack: OwnPath.optional(),
  outcome: z.enum(["done", "error", "stopped"]).optional(),
});
export type PushMessage = z.infer<typeof PushMessage>;

export type SendOutcome = "sent" | "gone" | "failed";

export interface PushSender {
  readonly publicKey: string;
  send(subscription: PushSubscription, message: PushMessage): Promise<SendOutcome>;
}

export class WebPushSender implements PushSender {
  readonly publicKey: string;
  private readonly privateKey: string;
  private readonly subject: string;

  constructor(options: { publicKey: string; privateKey: string; subject: string }) {
    this.publicKey = options.publicKey;
    this.privateKey = options.privateKey;
    this.subject = options.subject;
  }

  async send(subscription: PushSubscription, message: PushMessage): Promise<SendOutcome> {
    try {
      await webpush.sendNotification(subscription, JSON.stringify(message), {
        vapidDetails: { subject: this.subject, publicKey: this.publicKey, privateKey: this.privateKey },
        TTL: 600,
        urgency: "high",
        topic: message.tag.replaceAll("_", "").slice(0, 32),
        timeout: 10_000,
      });
      return "sent";
    } catch (error) {
      const status = (error as { statusCode?: number }).statusCode;
      return status === 404 || status === 410 ? "gone" : "failed";
    }
  }
}
