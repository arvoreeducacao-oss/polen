import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

const defaultLifetimeMs = 60 * 60 * 1000;

export class PreviewSigner {
  private readonly secret: Buffer;
  private readonly now: () => number;
  private readonly lifetimeMs: number;

  constructor(options: { secret?: Buffer; now?: () => number; lifetimeMs?: number } = {}) {
    this.secret = options.secret ?? randomBytes(32);
    this.now = options.now ?? Date.now;
    this.lifetimeMs = options.lifetimeMs ?? defaultLifetimeMs;
  }

  sign(artifactId: string, version: number): { expires: number; signature: string } {
    const expires = this.now() + this.lifetimeMs;
    return { expires, signature: this.digest(artifactId, version, expires) };
  }

  verify(artifactId: string, version: number, expires: number, signature: string): boolean {
    if (!Number.isFinite(expires) || expires < this.now()) return false;
    const expected = Buffer.from(this.digest(artifactId, version, expires));
    const presented = Buffer.from(signature);
    return expected.length === presented.length && timingSafeEqual(expected, presented);
  }

  private digest(artifactId: string, version: number, expires: number): string {
    return createHmac("sha256", this.secret)
      .update(`${artifactId}\u0000${version}\u0000${expires}`)
      .digest("base64url");
  }
}
