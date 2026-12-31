import { createDecipheriv, createPublicKey, diffieHellman, generateKeyPairSync, hkdfSync } from "node:crypto";
import { describe, expect, it } from "vitest";
import { sealWidget, widgetSealInfo, type SealedWidget } from "./phone-widget-seal.ts";

const bytes = (text: string) => Buffer.from(text, "base64url");

function phone() {
  const { publicKey, privateKey } = generateKeyPairSync("x25519");
  const key = publicKey.export({ format: "jwk" }).x!;
  const open = (widgetId: string, box: SealedWidget): unknown => {
    const sender = createPublicKey({ key: { kty: "OKP", crv: "X25519", x: box.epk }, format: "jwk" });
    const salt = Buffer.concat([bytes(box.epk), bytes(key)]);
    const secret = diffieHellman({ privateKey, publicKey: sender });
    const sealed = bytes(box.ct);
    const decipher = createDecipheriv(
      "aes-256-gcm",
      Buffer.from(hkdfSync("sha256", secret, salt, widgetSealInfo, 32)),
      bytes(box.nonce),
    );
    decipher.setAAD(Buffer.concat([bytes(box.epk), Buffer.from(widgetId)]));
    decipher.setAuthTag(sealed.subarray(-16));
    return JSON.parse(Buffer.concat([decipher.update(sealed.subarray(0, -16)), decipher.final()]).toString("utf8"));
  };
  return { key, open };
}

describe("the box a widget travels in", () => {
  it("opens with the key of that phone, for that widget only", () => {
    const mine = phone();
    const other = phone();
    const content = { title: "Reuniões de hoje", rows: ["14:00"] };
    const box = sealWidget(mine.key, "widget_1", content);
    expect(mine.open("widget_1", box)).toEqual(content);
    expect(() => mine.open("widget_2", box)).toThrow();
    expect(() => other.open("widget_1", box)).toThrow();
  });

  it("never seals twice the same way", () => {
    const { key } = phone();
    const [first, second] = [sealWidget(key, "widget_1", {}), sealWidget(key, "widget_1", {})];
    expect(first.epk).not.toBe(second.epk);
    expect(first.ct).not.toBe(second.ct);
  });

  it("refuses a key that is not a phone key", () => {
    expect(() => sealWidget("short", "widget_1", {})).toThrow();
  });
});
