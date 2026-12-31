const mp3Rates = [44_100, 48_000, 32_000];
const mpeg1Kilobits = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320];
const mpeg2Kilobits = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160];

export function mp3Seconds(content: Uint8Array): number | null {
  const bytes = Buffer.from(content.buffer, content.byteOffset, content.byteLength);
  let at = 0;
  if (bytes.length > 10 && bytes.toString("latin1", 0, 3) === "ID3") {
    const size = [6, 7, 8, 9].reduce((sum, index) => sum * 128 + (bytes.readUInt8(index) & 127), 0);
    at = 10 + size;
  }
  let seconds = 0;
  let frames = 0;
  while (at + 4 <= bytes.length) {
    const head = bytes.readUInt32BE(at);
    const version = (head >>> 19) & 3;
    const layer = (head >>> 17) & 3;
    const bitrate = (head >>> 12) & 15;
    const rate = mp3Rates[(head >>> 10) & 3];
    if (head >>> 21 !== 2047 || version === 1 || layer !== 1 || bitrate === 0 || bitrate === 15 || !rate) {
      at += 1;
      continue;
    }
    const first = version === 3;
    const hertz = first ? rate : version === 2 ? rate / 2 : rate / 4;
    const kilobits = (first ? mpeg1Kilobits : mpeg2Kilobits)[bitrate] ?? 0;
    at += Math.floor(((first ? 144_000 : 72_000) * kilobits) / hertz) + ((head >>> 9) & 1);
    seconds += (first ? 1152 : 576) / hertz;
    frames += 1;
  }
  return frames >= 2 ? Math.round(seconds * 1000) / 1000 : null;
}
