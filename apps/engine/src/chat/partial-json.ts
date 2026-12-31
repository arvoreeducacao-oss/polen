type Parsed = { value: unknown; complete: boolean } | undefined;

const literals: [string, unknown][] = [
  ["true", true],
  ["false", false],
  ["null", null],
];

const numberPattern = /-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/y;

class PartialJsonReader {
  private position = 0;
  private readonly text: string;

  constructor(text: string) {
    this.text = text;
  }

  read(): unknown {
    const parsed = this.value();
    return parsed === undefined ? null : parsed.value;
  }

  private atEnd(): boolean {
    this.skipSpace();
    return this.position >= this.text.length;
  }

  private skipSpace(): void {
    while (this.position < this.text.length && /\s/.test(this.text[this.position] ?? "")) this.position += 1;
  }

  private value(): Parsed {
    if (this.atEnd()) return undefined;
    const char = this.text[this.position];
    if (char === "{") return this.object();
    if (char === "[") return this.array();
    if (char === '"') return this.string();
    return this.scalar();
  }

  private object(): Parsed {
    this.position += 1;
    const result: Record<string, unknown> = {};
    for (;;) {
      if (this.atEnd()) return { value: result, complete: false };
      if (this.text[this.position] === "}") {
        this.position += 1;
        return { value: result, complete: true };
      }
      if (this.text[this.position] === ",") {
        this.position += 1;
        continue;
      }
      const key = this.string();
      if (!key?.complete || typeof key.value !== "string") return { value: result, complete: false };
      if (this.atEnd() || this.text[this.position] !== ":") return { value: result, complete: false };
      this.position += 1;
      const entry = this.value();
      if (entry === undefined) return { value: result, complete: false };
      result[key.value] = entry.value;
      if (!entry.complete) return { value: result, complete: false };
    }
  }

  private array(): Parsed {
    this.position += 1;
    const result: unknown[] = [];
    for (;;) {
      if (this.atEnd()) return { value: result, complete: false };
      if (this.text[this.position] === "]") {
        this.position += 1;
        return { value: result, complete: true };
      }
      if (this.text[this.position] === ",") {
        this.position += 1;
        continue;
      }
      const entry = this.value();
      if (entry === undefined) return { value: result, complete: false };
      result.push(entry.value);
      if (!entry.complete) return { value: result, complete: false };
    }
  }

  private string(): Parsed {
    if (this.text[this.position] !== '"') return undefined;
    const start = this.position + 1;
    let index = start;
    while (index < this.text.length) {
      const char = this.text[index];
      if (char === "\\") index += 2;
      else if (char === '"') {
        this.position = index + 1;
        return { value: JSON.parse(this.text.slice(start - 1, index + 1)) as string, complete: true };
      } else index += 1;
    }
    this.position = this.text.length;
    const raw = this.text
      .slice(start)
      .replace(/\\u[0-9a-fA-F]{0,3}$/, "")
      .replace(/\\+$/, (slashes) => slashes.slice(0, slashes.length - (slashes.length % 2)));
    try {
      return { value: JSON.parse(`"${raw}"`) as string, complete: false };
    } catch {
      return undefined;
    }
  }

  private scalar(): Parsed {
    const rest = this.text.slice(this.position);
    for (const [word, value] of literals) {
      if (rest.startsWith(word)) {
        this.position += word.length;
        return { value, complete: true };
      }
      if (word.startsWith(rest)) return undefined;
    }
    numberPattern.lastIndex = this.position;
    const match = numberPattern.exec(this.text);
    if (!match) return undefined;
    const end = this.position + match[0].length;
    if (end >= this.text.length) return undefined;
    this.position = end;
    return { value: Number(match[0]), complete: true };
  }
}

export function parsePartialJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return new PartialJsonReader(text).read();
  }
}
