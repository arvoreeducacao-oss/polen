import {
  createCipheriv,
  createPublicKey,
  diffieHellman,
  generateKeyPairSync,
  hkdfSync,
  randomBytes,
  type KeyObject,
} from "node:crypto";

export type SealedWidget = { epk: string; nonce: string; ct: string };

export const widgetSealInfo = "phone-widget-v1";

function rawPublicKey(key: KeyObject): Buffer {
  const { x } = key.export({ format: "jwk" });
  if (!x) throw new Error("the key is not X25519");
  return Buffer.from(x, "base64url");
}

export function sealWidget(phoneKey: string, widgetId: string, content: unknown): SealedWidget {
  const phone = createPublicKey({ key: { kty: "OKP", crv: "X25519", x: phoneKey }, format: "jwk" });
  const { publicKey, privateKey } = generateKeyPairSync("x25519");
  const epk = rawPublicKey(publicKey);
  const shared = diffieHellman({ privateKey, publicKey: phone });
  const salt = Buffer.concat([epk, rawPublicKey(phone)]);
  const key = Buffer.from(hkdfSync("sha256", shared, salt, widgetSealInfo, 32));
  const nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, nonce);
  cipher.setAAD(Buffer.concat([epk, Buffer.from(widgetId)]));
  const sealed = Buffer.concat([
    cipher.update(Buffer.from(JSON.stringify(content))),
    cipher.final(),
    cipher.getAuthTag(),
  ]);
  return { epk: epk.toString("base64url"), nonce: nonce.toString("base64url"), ct: sealed.toString("base64url") };
}
