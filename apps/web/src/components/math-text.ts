const codePattern = /(```[\s\S]*?(?:```|$)|~~~[\s\S]*?(?:~~~|$)|`[^`\n]*`)/g;

const listMarker = String.raw`(?:[-*+]|\d{1,3}[.)])\s+`;
const dollarLine = new RegExp(String.raw`^(\s*)(${listMarker})?\$\$(?!\$)(.+?)\$\$\s*$`);
const bracketLine = new RegExp(String.raw`^(\s*)(${listMarker})?\\\[(.+?)\\\]\s*$`);
const bracketOpen = new RegExp(String.raw`^(\s*)(${listMarker})?\\\[\s*(.*)$`);
const inlineBrackets = /\\\[([\s\S]+?)\\\]/g;
const inlineParens = /\\\(([\s\S]+?)\\\)/g;
const singleDollar = /(^|[^$\\])\$(?![$\s])([^$\n]*?[^$\s\\])\$(?![$\d])/g;

function block(lead: string, marker: string | undefined, tex: string): string[] {
  const indent = lead + " ".repeat(marker?.length ?? 0);
  const body = ["", `${indent}$$`, `${indent}${tex.trim()}`, `${indent}$$`, ""];
  return marker ? [`${lead}${marker.trimEnd()}`, ...body] : body;
}

function displayBlocks(text: string, startsLine: boolean): string {
  const lines = text.split("\n");
  const out: string[] = [];
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] ?? "";
    if (index === 0 && !startsLine) {
      out.push(line);
      continue;
    }
    const single = dollarLine.exec(line) ?? bracketLine.exec(line);
    if (single) {
      out.push(...block(single[1] ?? "", single[2], single[3] ?? ""));
      continue;
    }
    const open = line.includes("\\]") ? null : bracketOpen.exec(line);
    const close = open ? lines.findIndex((candidate, at) => at > index && candidate.includes("\\]")) : -1;
    if (open && close > index) {
      const last = lines[close] ?? "";
      const end = last.indexOf("\\]");
      const tex = [open[3] ?? "", ...lines.slice(index + 1, close), last.slice(0, end)]
        .map((part) => part.trim())
        .filter(Boolean)
        .join("\n");
      out.push(...block(open[1] ?? "", open[2], tex));
      const rest = last.slice(end + 2).trim();
      if (rest) out.push(`${open[1] ?? ""}${" ".repeat(open[2]?.length ?? 0)}${rest}`);
      index = close;
      continue;
    }
    out.push(line);
  }
  return out.join("\n");
}

function convert(text: string, startsLine: boolean): string {
  return displayBlocks(text, startsLine)
    .replace(inlineBrackets, (_match, tex: string) => `$$${tex.trim()}$$`)
    .replace(inlineParens, (_match, tex: string) => `$$${tex.trim()}$$`)
    .replace(singleDollar, (_match, before: string, tex: string) => `${before}$$${tex}$$`);
}

export function prepareMath(text: string): string {
  if (!text.includes("$") && !text.includes("\\(") && !text.includes("\\[")) return text;
  const pieces = text.split(codePattern);
  return pieces
    .map((piece, index) => {
      if (index % 2 === 1) return piece;
      const before = pieces[index - 1];
      return convert(piece, index === 0 || before === undefined || before.endsWith("\n"));
    })
    .join("");
}
