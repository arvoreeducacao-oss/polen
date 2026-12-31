import { readFile } from "node:fs/promises";
import { z } from "zod";
import { PhonePlatform } from "@polen/shared";
import type { SealedWidget } from "./phone-widget-seal.ts";

const WidgetPhone = z.object({
  email: z.string().toLowerCase(),
  key: z.string(),
  platform: PhonePlatform,
  readAt: z.iso.datetime().nullable(),
});
export type WidgetPhone = z.infer<typeof WidgetPhone>;

const PhonesAnswer = z.object({ phones: z.array(WidgetPhone) });
const KeptAnswer = z.object({ kept: z.number().int() });

export interface WidgetPhones {
  phonesOf(emails: readonly string[]): Promise<WidgetPhone[]>;
  keep(widgetId: string, email: string, boxes: { key: string; box: SealedWidget }[]): Promise<number>;
  forget(widgetId: string): Promise<void>;
}

export class NoticeServiceWidgets implements WidgetPhones {
  private readonly url: string;
  private readonly fetchImpl: typeof fetch;
  private readonly readToken: () => Promise<string>;
  private readonly timeoutMs: number;

  constructor(options: {
    url: string;
    tokenFile: string;
    fetch?: typeof fetch;
    readToken?: () => Promise<string>;
    timeoutMs?: number;
  }) {
    this.url = options.url;
    this.fetchImpl = options.fetch ?? fetch;
    this.readToken = options.readToken ?? (() => readFile(options.tokenFile, "utf8"));
    this.timeoutMs = options.timeoutMs ?? 8_000;
  }

  private async call(method: "POST" | "PUT" | "DELETE", path: string, payload?: unknown): Promise<unknown> {
    const token = (await this.readToken()).trim();
    const response = await this.fetchImpl(`${this.url}/v1/widgets/${path}`, {
      method,
      headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
      ...(payload === undefined ? {} : { body: JSON.stringify(payload) }),
      redirect: "error",
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    if (!response.ok) {
      await response.body?.cancel();
      throw new Error(`the phone service answered ${response.status}`);
    }
    return response.status === 204 ? null : response.json();
  }

  async phonesOf(emails: readonly string[]): Promise<WidgetPhone[]> {
    if (emails.length === 0) return [];
    return PhonesAnswer.parse(await this.call("POST", "phones", { to: emails })).phones;
  }

  async keep(widgetId: string, email: string, boxes: { key: string; box: SealedWidget }[]): Promise<number> {
    return KeptAnswer.parse(await this.call("PUT", encodeURIComponent(widgetId), { to: email, boxes })).kept;
  }

  async forget(widgetId: string): Promise<void> {
    await this.call("DELETE", encodeURIComponent(widgetId));
  }
}
