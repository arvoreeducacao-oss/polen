export type Word = { text: string; pattern: string; dynamic: boolean; expands: boolean; quoted: boolean };

export type Segment = { words: Word[]; inputs: Word[]; outputs: Word[]; hasInput: boolean };

export type ParsedCommand = { segments: Segment[]; ambiguous: boolean };

type Slot = "word" | "input" | "output" | "output_or_fd" | "skip" | "heredoc" | "heredoc_tabs";

type Draft = {
  text: string;
  pattern: string;
  dynamic: boolean;
  expands: boolean;
  quoted: boolean;
  escaped: boolean;
  started: boolean;
};

type Heredoc = { delimiter: string; literal: boolean; stripTabs: boolean };

const expandingCharacters = "*?[{";

const expandingBodyText = /\$[({[]|`|\\$/;

const patternCharacters = /[*?[\]{},~]/;

const expansionStart = /[A-Za-z0-9_{[@*#?$!-]/;

const braceExpansion = /\{.*(?:,|\.\.).*\}/s;

const tildeExpansion = /^~|[=:]~/;

function emptyDraft(): Draft {
  return { text: "", pattern: "", dynamic: false, expands: false, quoted: false, escaped: false, started: false };
}

function emptySegment(hasInput: boolean): Segment {
  return { words: [], inputs: [], outputs: [], hasInput };
}

function masked(char: string): string {
  return patternCharacters.test(char) ? "\0" : char;
}

function lineEnd(source: string, start: number): number {
  const newline = source.indexOf("\n", start);
  return newline === -1 ? source.length : newline;
}

function closingBacktick(source: string, start: number): number {
  for (let index = start; index < source.length; index += 1) {
    if (source[index] === "\\") {
      index += 1;
      continue;
    }
    if (source[index] === "`") return index;
  }
  return source.length;
}

function legacySubstitutionEnd(source: string, start: number): number | null {
  let depth = 1;
  let quote: string | null = null;
  for (let index = start; index < source.length; index += 1) {
    const char = source[index];
    if (quote === "'") {
      if (char === "'") quote = null;
      continue;
    }
    if (char === "\\") {
      index += 1;
      continue;
    }
    if (quote === '"') {
      if (char === '"') quote = null;
      continue;
    }
    if (char === "'" || char === '"') {
      quote = char;
      continue;
    }
    if (char === "`") {
      index = closingBacktick(source, index + 1);
      continue;
    }
    if (char === "#" && /[ \t\n]/.test(source[index - 1] ?? "")) {
      index = lineEnd(source, index);
      continue;
    }
    if (char === "(") depth += 1;
    if (char === ")") {
      depth -= 1;
      if (depth === 0) return index;
    }
  }
  return null;
}

function heredocEnd(source: string, start: number, heredoc: Heredoc, parsed: ParsedCommand): number {
  let cursor = start;
  while (cursor < source.length) {
    const end = lineEnd(source, cursor);
    const line = source.slice(cursor, end);
    const compared = heredoc.stripTabs ? line.replace(/^\t+/, "") : line;
    if (compared === heredoc.delimiter) return end + 1;
    if (compared.startsWith(heredoc.delimiter)) parsed.ambiguous = true;
    if (!heredoc.literal && expandingBodyText.test(line)) parsed.ambiguous = true;
    cursor = end + 1;
  }
  parsed.ambiguous = true;
  return source.length;
}

function ansiQuoteEnd(source: string, start: number, parsed: ParsedCommand): number {
  const close = source.indexOf("'", start);
  if (close === -1) {
    parsed.ambiguous = true;
    return source.length;
  }
  let backslashes = 0;
  while (close - backslashes - 1 >= start && source[close - backslashes - 1] === "\\") backslashes += 1;
  if (backslashes % 2 === 1) parsed.ambiguous = true;
  return close;
}

function substitutionEnd(source: string, start: number, parsed: ParsedCommand): number {
  const end = collect(source, start, true, parsed);
  const legacyEnd = legacySubstitutionEnd(source, start);
  if (legacyEnd !== null && legacyEnd !== end) parsed.ambiguous = true;
  return end;
}

function backtickEnd(source: string, start: number, parsed: ParsedCommand): number {
  const end = closingBacktick(source, start);
  const inner = source.slice(start, end);
  if (end === source.length || inner.includes("\\")) parsed.ambiguous = true;
  collect(inner, 0, false, parsed);
  return end;
}

function parameterEnd(source: string, start: number, parsed: ParsedCommand): number {
  for (let index = start; index < source.length; index += 1) {
    const char = source[index];
    const next = source[index + 1];
    if (char === "\\") {
      index += 1;
      continue;
    }
    if (char === "}") return index;
    if (char === "'" || char === '"') parsed.ambiguous = true;
    else if (char === "`") index = backtickEnd(source, index + 1, parsed);
    else if (char === "$" && next === "(") index = substitutionEnd(source, index + 2, parsed);
    else if (char === "$" && next === "{") index = parameterEnd(source, index + 2, parsed);
    else if (char === "$" && next === "[") parsed.ambiguous = true;
  }
  parsed.ambiguous = true;
  return source.length;
}

function collect(source: string, start: number, nested: boolean, parsed: ParsedCommand): number {
  let segment = emptySegment(false);
  let word = emptyDraft();
  let slot: Slot = "word";
  let quote: '"' | "'" | null = null;
  let depth = 0;
  const heredocs: Heredoc[] = [];

  const awaitingDelimiter = () => (slot === "heredoc" || slot === "heredoc_tabs") && !word.started;

  const finishSegment = (piped: boolean) => {
    if (awaitingDelimiter()) parsed.ambiguous = true;
    finishWord();
    const empty = segment.words.length === 0 && segment.inputs.length === 0 && segment.outputs.length === 0;
    const carried = empty && segment.hasInput;
    if (!empty) parsed.segments.push(segment);
    segment = emptySegment(piped || carried);
    slot = "word";
  };

  const finishWord = () => {
    if (!word.started) return;
    const testBracket = !word.quoted && (word.text === "[" || word.text === "[[");
    const done: Word = {
      text: word.text,
      pattern: word.pattern,
      dynamic: word.dynamic && !testBracket,
      expands: word.expands || braceExpansion.test(word.pattern) || tildeExpansion.test(word.pattern),
      quoted: word.quoted,
    };
    const literal = word.quoted || word.escaped;
    const delimiterExpands = word.dynamic;
    const target = slot;
    word = emptyDraft();
    slot = "word";
    if (target === "heredoc" || target === "heredoc_tabs") {
      if (delimiterExpands) parsed.ambiguous = true;
      heredocs.push({ delimiter: done.text, literal, stripTabs: target === "heredoc_tabs" });
      return;
    }
    if (target === "input") segment.inputs.push(done);
    if (target === "output") segment.outputs.push(done);
    if (target === "output_or_fd" && !/^(\d+-?|-)$/.test(done.text)) segment.outputs.push(done);
    if (target !== "word") return;
    if (!done.quoted && (done.text === "{" || done.text === "}")) finishSegment(false);
    else segment.words.push(done);
  };

  const expandsUntil = (end: number, expands = true): number => {
    word.started = true;
    word.dynamic = true;
    if (expands) word.expands = true;
    return end;
  };

  const append = (text: string, literal: boolean) => {
    word.text += text;
    word.pattern += literal ? [...text].map(masked).join("") : text;
  };

  const readHeredocs = (newline: number): number => {
    let cursor = newline + 1;
    for (const heredoc of heredocs) cursor = heredocEnd(source, cursor, heredoc, parsed);
    heredocs.length = 0;
    return cursor - 1;
  };

  const redirect = (at: number): number => {
    if (awaitingDelimiter()) parsed.ambiguous = true;
    if (word.started && !word.quoted && !word.dynamic && /^\d+$/.test(word.text)) word = emptyDraft();
    else finishWord();
    let cursor = at;
    if (source[cursor + 1] === "(") return expandsUntil(substitutionEnd(source, cursor + 2, parsed), false);
    if (source[cursor] === "<") {
      segment.hasInput = true;
      const second = source[cursor + 1];
      if (second === "<") {
        const third = source[cursor + 2];
        if (third === "<") {
          slot = "skip";
          return cursor + 2;
        }
        if (third === "-") {
          slot = "heredoc_tabs";
          return cursor + 2;
        }
        slot = "heredoc";
        return cursor + 1;
      }
      if (second === "&") {
        slot = "skip";
        return cursor + 1;
      }
      if (second === ">") {
        slot = "output";
        return cursor + 1;
      }
      slot = "input";
      return cursor;
    }
    if (source[cursor + 1] === ">" || source[cursor + 1] === "|") cursor += 1;
    if (source[cursor + 1] === "&") {
      slot = "output_or_fd";
      return cursor + 1;
    }
    slot = "output";
    return cursor;
  };

  for (let index = start; index < source.length; index += 1) {
    const char = source[index] ?? "";
    const next = source[index + 1] ?? "";
    if (quote === "'") {
      if (char === "'") quote = null;
      else append(char, true);
      continue;
    }
    if (char === "\\") {
      if (quote === '"') {
        if (next !== "" && '$`"\\'.includes(next)) {
          append(next, true);
          index += 1;
        } else if (next === "\n") index += 1;
        else append(char, true);
        continue;
      }
      if (next === "\n") {
        index += 1;
        continue;
      }
      if (next !== "") {
        word.started = true;
        word.escaped = true;
        append(next, true);
        index += 1;
      }
      continue;
    }
    if (char === "$" && next === "(") {
      index = expandsUntil(substitutionEnd(source, index + 2, parsed));
      continue;
    }
    if (char === "$" && next === "{") {
      const end = expandsUntil(parameterEnd(source, index + 2, parsed));
      append(source.slice(index, end + 1), false);
      index = end;
      continue;
    }
    if (char === "$" && next === "'" && quote === null) {
      const end = expandsUntil(ansiQuoteEnd(source, index + 2, parsed));
      word.quoted = true;
      append(source.slice(index, end + 1), false);
      index = end;
      continue;
    }
    if (char === "`") {
      index = expandsUntil(backtickEnd(source, index + 1, parsed));
      continue;
    }
    if (char === "$") {
      if (next === "[") parsed.ambiguous = true;
      word.started = true;
      word.dynamic = true;
      if (expansionStart.test(next) || (quote === null && next === '"')) word.expands = true;
      append(char, false);
      continue;
    }
    if (quote === '"') {
      if (char === '"') quote = null;
      else append(char, true);
      continue;
    }
    if (char === "#" && !word.started) {
      if (depth > 0) parsed.ambiguous = true;
      index = lineEnd(source, index) - 1;
      continue;
    }
    if (char === "'" || char === '"') {
      quote = char;
      word.started = true;
      word.quoted = true;
      continue;
    }
    if (char === "<" || char === ">") {
      index = redirect(index);
      continue;
    }
    if (char === "&" && next === ">") {
      finishWord();
      index += 1;
      if (source[index + 1] === ">") index += 1;
      slot = "output";
      continue;
    }
    if (char === "|") {
      if (next === "|") {
        finishSegment(false);
        index += 1;
      } else {
        if (next === "&") index += 1;
        finishSegment(true);
      }
      continue;
    }
    if (char === "\n") {
      finishSegment(false);
      if (heredocs.length > 0) index = readHeredocs(index);
      continue;
    }
    if (char === "(") {
      finishSegment(false);
      depth += 1;
      continue;
    }
    if (char === ")") {
      finishSegment(false);
      if (nested && depth === 0) {
        if (heredocs.length > 0) parsed.ambiguous = true;
        return index;
      }
      depth = Math.max(0, depth - 1);
      continue;
    }
    if (char === ";" || char === "&") {
      finishSegment(false);
      continue;
    }
    if (/\s/.test(char)) {
      finishWord();
      continue;
    }
    if (expandingCharacters.includes(char)) word.dynamic = true;
    word.started = true;
    append(char, false);
  }
  finishSegment(false);
  if (quote !== null || heredocs.length > 0 || nested) parsed.ambiguous = true;
  return source.length;
}

export function parseCommand(source: string): ParsedCommand {
  const parsed: ParsedCommand = { segments: [], ambiguous: false };
  collect(source, 0, false, parsed);
  return parsed;
}
