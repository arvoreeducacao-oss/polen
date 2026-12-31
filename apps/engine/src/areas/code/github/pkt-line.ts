export type RefUpdate = { oldId: string; newId: string; ref: string };

export type ReceivePackHead = { updates: RefUpdate[]; end: number };

const maxHeadBytes = 64 * 1024;
const objectId = "(?:[0-9a-f]{40}|[0-9a-f]{64})";
const command = new RegExp(`^(${objectId}) (${objectId}) (refs/[^\\s\\0]+)$`);
const shallow = new RegExp(`^shallow ${objectId}$`);

export type ReportStatus = { unpacked: boolean; refs: Map<string, boolean> };

function packets(buffer: Buffer): Buffer[] | null {
  const lines: Buffer[] = [];
  let offset = 0;
  while (offset < buffer.length) {
    if (buffer.length < offset + 4) return null;
    const size = buffer.subarray(offset, offset + 4).toString("latin1");
    if (!/^[0-9a-f]{4}$/.test(size)) return null;
    const length = Number.parseInt(size, 16);
    if (length === 0 || length === 1 || length === 2) {
      offset += 4;
      continue;
    }
    if (length < 4 || buffer.length < offset + length) return null;
    lines.push(buffer.subarray(offset + 4, offset + length));
    offset += length;
  }
  return lines;
}

export function readReportStatus(buffer: Buffer): ReportStatus | null {
  const outer = packets(buffer);
  if (!outer) return null;
  const banded = outer.length > 0 && outer.every((line) => line[0] === 1 || line[0] === 2 || line[0] === 3);
  const lines = banded
    ? packets(Buffer.concat(outer.filter((line) => line[0] === 1).map((line) => line.subarray(1))))
    : outer;
  if (!lines) return null;
  const refs = new Map<string, boolean>();
  let unpacked = false;
  for (const raw of lines) {
    const line = raw.toString("utf8").replace(/\n$/, "");
    if (line === "unpack ok") unpacked = true;
    else if (line.startsWith("ok ")) refs.set(line.slice(3), true);
    else if (line.startsWith("ng ")) refs.set(line.slice(3).split(" ")[0] ?? "", false);
  }
  return { unpacked, refs };
}

export function readReceivePackHead(buffer: Buffer): ReceivePackHead | "incomplete" | "invalid" {
  const updates: RefUpdate[] = [];
  let offset = 0;
  while (true) {
    if (offset > maxHeadBytes) return "invalid";
    if (buffer.length < offset + 4) return buffer.length > maxHeadBytes ? "invalid" : "incomplete";
    const size = buffer.subarray(offset, offset + 4).toString("latin1");
    if (!/^[0-9a-f]{4}$/.test(size)) return "invalid";
    const length = Number.parseInt(size, 16);
    if (length === 0) return { updates, end: offset + 4 };
    if (length < 5 || length > 65520) return "invalid";
    if (buffer.length < offset + length) return buffer.length > maxHeadBytes ? "invalid" : "incomplete";
    const line = buffer
      .subarray(offset + 4, offset + length)
      .toString("utf8")
      .replace(/\n$/, "");
    offset += length;
    const [body = ""] = line.split("\0");
    if (shallow.test(body)) continue;
    const match = command.exec(body);
    if (!match?.[1] || !match[2] || !match[3]) return "invalid";
    updates.push({ oldId: match[1], newId: match[2], ref: match[3] });
  }
}
