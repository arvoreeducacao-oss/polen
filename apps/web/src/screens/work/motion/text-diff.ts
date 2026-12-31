export type DiffChange = "same" | "added" | "removed";

export type DiffToken = { text: string; change: DiffChange };

export type DiffLine =
  | { type: "same"; text: string }
  | { type: "removed"; text: string; tokens: DiffToken[] }
  | { type: "added"; text: string; tokens: DiffToken[] };

export type DiffRow = { type: "line"; line: DiffLine } | { type: "gap"; lines: DiffLine[] };

type SequenceOp<T> = { change: DiffChange; value: T };

const maxTableCells = 2_000_000;
const minGapLines = 3;

function longestCommonOps<T>(before: readonly T[], after: readonly T[]): SequenceOp<T>[] {
  const rows = before.length;
  const columns = after.length;
  if (rows === 0) return after.map((value) => ({ change: "added", value }));
  if (columns === 0) return before.map((value) => ({ change: "removed", value }));
  if ((rows + 1) * (columns + 1) > maxTableCells) {
    return [
      ...before.map((value): SequenceOp<T> => ({ change: "removed", value })),
      ...after.map((value): SequenceOp<T> => ({ change: "added", value })),
    ];
  }
  const width = columns + 1;
  const table = new Uint32Array((rows + 1) * width);
  for (let row = rows - 1; row >= 0; row -= 1) {
    for (let column = columns - 1; column >= 0; column -= 1) {
      table[row * width + column] =
        before[row] === after[column]
          ? (table[(row + 1) * width + column + 1] ?? 0) + 1
          : Math.max(table[(row + 1) * width + column] ?? 0, table[row * width + column + 1] ?? 0);
    }
  }
  const ops: SequenceOp<T>[] = [];
  let row = 0;
  let column = 0;
  while (row < rows && column < columns) {
    const left = before[row] as T;
    const right = after[column] as T;
    if (left === right) {
      ops.push({ change: "same", value: left });
      row += 1;
      column += 1;
    } else if ((table[(row + 1) * width + column] ?? 0) >= (table[row * width + column + 1] ?? 0)) {
      ops.push({ change: "removed", value: left });
      row += 1;
    } else {
      ops.push({ change: "added", value: right });
      column += 1;
    }
  }
  for (; row < rows; row += 1) ops.push({ change: "removed", value: before[row] as T });
  for (; column < columns; column += 1) ops.push({ change: "added", value: after[column] as T });
  return ops;
}

export function diffSequence<T>(before: readonly T[], after: readonly T[]): SequenceOp<T>[] {
  let start = 0;
  while (start < before.length && start < after.length && before[start] === after[start]) start += 1;
  let beforeEnd = before.length;
  let afterEnd = after.length;
  while (beforeEnd > start && afterEnd > start && before[beforeEnd - 1] === after[afterEnd - 1]) {
    beforeEnd -= 1;
    afterEnd -= 1;
  }
  const same = (value: T): SequenceOp<T> => ({ change: "same", value });
  return [
    ...before.slice(0, start).map(same),
    ...longestCommonOps(before.slice(start, beforeEnd), after.slice(start, afterEnd)),
    ...before.slice(beforeEnd).map(same),
  ];
}

const wordPattern = /\s+|[\p{L}\p{N}_]+|[^\s\p{L}\p{N}_]/gu;

function tokenize(text: string): string[] {
  return text.match(wordPattern) ?? [];
}

function mergeTokens(tokens: DiffToken[]): DiffToken[] {
  const merged: DiffToken[] = [];
  for (const [index, token] of tokens.entries()) {
    const previous = merged[merged.length - 1];
    const next = tokens[index + 1];
    const bridge = token.change === "same" && !token.text.trim() && previous && next && previous.change === next.change;
    const change = bridge && previous ? previous.change : token.change;
    if (previous && previous.change === change) previous.text += token.text;
    else merged.push({ text: token.text, change });
  }
  return merged;
}

export function diffWords(before: string, after: string): { before: DiffToken[]; after: DiffToken[] } {
  const ops = diffSequence(tokenize(before), tokenize(after));
  return {
    before: mergeTokens(ops.filter((op) => op.change !== "added").map((op) => ({ text: op.value, change: op.change }))),
    after: mergeTokens(
      ops.filter((op) => op.change !== "removed").map((op) => ({ text: op.value, change: op.change })),
    ),
  };
}

function splitLines(text: string): string[] {
  if (!text) return [];
  return text.replace(/\r\n?/g, "\n").replace(/\n$/, "").split("\n");
}

export function diffText(before: string, after: string): DiffLine[] {
  const lines: DiffLine[] = [];
  let removed: string[] = [];
  let added: string[] = [];
  const flush = () => {
    const paired = removed.map((text, index) => {
      const counterpart = added[index];
      return counterpart === undefined ? null : diffWords(text, counterpart);
    });
    removed.forEach((text, index) =>
      lines.push({ type: "removed", text, tokens: paired[index]?.before ?? [{ text, change: "removed" }] }),
    );
    added.forEach((text, index) =>
      lines.push({ type: "added", text, tokens: paired[index]?.after ?? [{ text, change: "added" }] }),
    );
    removed = [];
    added = [];
  };
  for (const op of diffSequence(splitLines(before), splitLines(after))) {
    if (op.change === "removed") removed.push(op.value);
    else if (op.change === "added") added.push(op.value);
    else {
      flush();
      lines.push({ type: "same", text: op.value });
    }
  }
  flush();
  return lines;
}

export function changedLineCount(lines: readonly DiffLine[]): number {
  let total = 0;
  let removed = 0;
  let added = 0;
  for (const line of [...lines, { type: "same", text: "" } as const]) {
    if (line.type === "removed") removed += 1;
    else if (line.type === "added") added += 1;
    else {
      total += Math.max(removed, added);
      removed = 0;
      added = 0;
    }
  }
  return total;
}

export function collapseUnchanged(lines: readonly DiffLine[], context = 2): DiffRow[] {
  const kept = lines.map((line) => line.type !== "same");
  lines.forEach((line, index) => {
    if (line.type === "same") return;
    for (let offset = -context; offset <= context; offset += 1) {
      if (index + offset >= 0 && index + offset < kept.length) kept[index + offset] = true;
    }
  });
  const rows: DiffRow[] = [];
  let hidden: DiffLine[] = [];
  const release = () => {
    if (hidden.length >= minGapLines) rows.push({ type: "gap", lines: hidden });
    else for (const line of hidden) rows.push({ type: "line", line });
    hidden = [];
  };
  lines.forEach((line, index) => {
    if (kept[index]) {
      release();
      rows.push({ type: "line", line });
    } else hidden.push(line);
  });
  release();
  return rows;
}
