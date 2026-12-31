import { isAllowedDeckLink, parseDeckText } from "@polen/shared";

export type EditableNode = {
  nodeType: number;
  nodeName: string;
  textContent: string | null;
  childNodes: ArrayLike<EditableNode>;
  getAttribute?: (name: string) => string | null;
};

const textNode = 3;
const elementNode = 1;
const blockNames = new Set(["DIV", "P", "LI"]);
const wordCharacter = /[\p{L}\p{N}]/u;

export function escapeDeckText(text: string): string {
  let out = "";
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index] ?? "";
    const before = text[index - 1];
    const after = text[index + 1];
    if (char === "\\" || char === "*" || char === "[") {
      out += `\\${char}`;
    } else if (char === "_") {
      const inside =
        before !== undefined && after !== undefined && wordCharacter.test(before) && wordCharacter.test(after);
      out += inside ? char : "\\_";
    } else {
      out += char;
    }
  }
  return out;
}

function children(node: EditableNode): EditableNode[] {
  return Array.from(node.childNodes);
}

function inline(node: EditableNode): string {
  if (node.nodeType === textNode) return escapeDeckText((node.textContent ?? "").replace(/\u00a0/g, " "));
  if (node.nodeType !== elementNode) return "";
  const inner = children(node).map(inline).join("");
  if (!inner.trim()) return inner;
  switch (node.nodeName) {
    case "B":
    case "STRONG":
      return `**${inner}**`;
    case "I":
    case "EM":
      return `*${inner}*`;
    case "A": {
      const href = node.getAttribute?.("href") ?? "";
      return isAllowedDeckLink(href) ? `[${inner}](${href})` : inner;
    }
    case "BR":
      return "";
    default:
      return inner;
  }
}

type Line = { text: string; bullet: boolean };

function collectLines(node: EditableNode, lines: Line[], bullet: boolean): void {
  let current = "";
  let open = false;
  const flush = () => {
    if (open) lines.push({ text: current, bullet });
    current = "";
    open = false;
  };
  for (const child of children(node)) {
    if (child.nodeType === elementNode && child.nodeName === "BR") {
      lines.push({ text: current, bullet });
      current = "";
      open = false;
      continue;
    }
    if (child.nodeType === elementNode && blockNames.has(child.nodeName)) {
      flush();
      collectLines(child, lines, child.getAttribute?.("data-bullet") === "true");
      continue;
    }
    current += inline(child);
    open = true;
  }
  flush();
}

export function readEditable(root: EditableNode, multiline: boolean): string {
  if (!multiline) {
    return children(root).map(inline).join("").replace(/\s+/g, " ").trim();
  }
  const lines: Line[] = [];
  collectLines(root, lines, false);
  return lines
    .map((line) => {
      const text = line.text.replace(/\s+$/g, "");
      if (!text.trim()) return "";
      return line.bullet && !/^\s*[-*•]\s/.test(text) ? `- ${text.trimStart()}` : text;
    })
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function fillEditable(root: HTMLElement, text: string, multiline: boolean): void {
  root.replaceChildren();
  const paragraphs = parseDeckText(text);
  const doc = root.ownerDocument;
  const renderRuns = (target: HTMLElement, runs: (typeof paragraphs)[number]["runs"]) => {
    for (const run of runs) {
      let node: Node = doc.createTextNode(run.text);
      if (run.italic) {
        const em = doc.createElement("em");
        em.appendChild(node);
        node = em;
      }
      if (run.bold) {
        const strong = doc.createElement("strong");
        strong.appendChild(node);
        node = strong;
      }
      if (run.href) {
        const link = doc.createElement("a");
        link.setAttribute("href", run.href);
        link.appendChild(node);
        node = link;
      }
      target.appendChild(node);
    }
  };
  if (!multiline) {
    paragraphs.forEach((paragraph, index) => {
      if (index > 0) root.appendChild(doc.createTextNode(" "));
      renderRuns(root, paragraph.runs);
    });
    return;
  }
  for (const paragraph of paragraphs) {
    const line = doc.createElement("div");
    line.className = paragraph.bullet ? "deck-p bullet" : "deck-p";
    if (paragraph.bullet) line.setAttribute("data-bullet", "true");
    renderRuns(line, paragraph.runs);
    root.appendChild(line);
  }
}
