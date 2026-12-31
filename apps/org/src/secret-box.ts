import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

const algorithm = "aes-256-gcm";
const nonceBytes = 12;
const tagBytes = 16;

export type SealedSecret = { ciphertext: Buffer; nonce: Buffer };

export class SecretBoxError extends Error {
  constructor() {
    super("secret_box_failed");
  }
}

export function sealSecret(secretKey: Buffer, context: string, plaintext: string): SealedSecret {
  if (secretKey.length !== 32) throw new SecretBoxError();
  const nonce = randomBytes(nonceBytes);
  const cipher = createCipheriv(algorithm, secretKey, nonce, { authTagLength: tagBytes });
  cipher.setAAD(Buffer.from(context, "utf8"));
  const body = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  return { ciphertext: Buffer.concat([body, cipher.getAuthTag()]), nonce };
}

export function openSecret(secretKey: Buffer, context: string, sealed: SealedSecret): string {
  if (secretKey.length !== 32 || sealed.ciphertext.length < tagBytes || sealed.nonce.length !== nonceBytes) {
    throw new SecretBoxError();
  }
  try {
    const decipher = createDecipheriv(algorithm, secretKey, sealed.nonce, { authTagLength: tagBytes });
    decipher.setAAD(Buffer.from(context, "utf8"));
    decipher.setAuthTag(sealed.ciphertext.subarray(sealed.ciphertext.length - tagBytes));
    const body = sealed.ciphertext.subarray(0, sealed.ciphertext.length - tagBytes);
    return Buffer.concat([decipher.update(body), decipher.final()]).toString("utf8");
  } catch {
    throw new SecretBoxError();
  }
}
