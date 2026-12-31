export type ServerEvent = { event: string; data: string };

const maxPendingLength = 1024 * 1024;

export class ServerEventParser {
  private pending = "";
  private event = "";
  private data: string[] = [];

  push(text: string): ServerEvent[] {
    this.pending += text;
    const parsed: ServerEvent[] = [];
    for (;;) {
      const end = /\r\n|\r|\n/.exec(this.pending);
      if (!end) break;
      if (end[0] === "\r" && end.index === this.pending.length - 1) break;
      const line = this.pending.slice(0, end.index);
      this.pending = this.pending.slice(end.index + end[0].length);
      const complete = this.line(line);
      if (complete) parsed.push(complete);
    }
    if (this.pending.length > maxPendingLength) throw new Error("An event from the server is too long");
    return parsed;
  }

  private line(line: string): ServerEvent | null {
    if (line === "") {
      const complete = this.data.length > 0 ? { event: this.event || "message", data: this.data.join("\n") } : null;
      this.event = "";
      this.data = [];
      return complete;
    }
    if (line.startsWith(":")) return null;
    const colon = line.indexOf(":");
    const field = colon === -1 ? line : line.slice(0, colon);
    const raw = colon === -1 ? "" : line.slice(colon + 1);
    const value = raw.startsWith(" ") ? raw.slice(1) : raw;
    if (field === "event") this.event = value;
    else if (field === "data") this.data.push(value);
    return null;
  }
}
