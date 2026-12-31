const frameSeconds = 1152 / 48_000;

export function testMp3(seconds: number): Uint8Array {
  const frame = Buffer.alloc(384);
  frame.writeUInt32BE(0xfffb9400, 0);
  return new Uint8Array(Buffer.concat(Array.from({ length: Math.round(seconds / frameSeconds) }, () => frame)));
}
