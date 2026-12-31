import { boardLineHeight } from "./scene.ts";

const narrow = new Set([..."il.,:;'!|`ijtfr()[]{}"]);
const wide = new Set([..."mwMW@%"]);

function characterWidth(character: string): number {
  if (character === " ") return 0.32;
  if (narrow.has(character)) return 0.32;
  if (wide.has(character)) return 0.9;
  if (/[A-Z]/.test(character)) return 0.66;
  if (/[0-9]/.test(character)) return 0.58;
  if (/[\u3000-\u9fff\uac00-\ud7af]/.test(character)) return 1;
  return 0.56;
}

export function lineWidth(line: string, fontSize: number): number {
  let width = 0;
  for (const character of line) width += characterWidth(character);
  return Math.ceil(width * fontSize);
}

export function measureText(text: string, fontSize: number): { width: number; height: number } {
  const lines = text.split("\n");
  const width = Math.max(0, ...lines.map((line) => lineWidth(line, fontSize)));
  return { width, height: Math.ceil(lines.length * fontSize * boardLineHeight) };
}

function breakLongWord(word: string, maxWidth: number, fontSize: number): string[] {
  const pieces: string[] = [];
  let current = "";
  for (const character of word) {
    if (current && lineWidth(current + character, fontSize) > maxWidth) {
      pieces.push(current);
      current = character;
    } else {
      current += character;
    }
  }
  if (current) pieces.push(current);
  return pieces;
}

export function wrapText(text: string, maxWidth: number, fontSize: number): string {
  const wrapped: string[] = [];
  for (const paragraph of text.split("\n")) {
    const words = paragraph.split(/\s+/).filter(Boolean);
    if (words.length === 0) {
      wrapped.push("");
      continue;
    }
    let line = "";
    for (const word of words) {
      const pieces = lineWidth(word, fontSize) > maxWidth ? breakLongWord(word, maxWidth, fontSize) : [word];
      for (const piece of pieces) {
        const candidate = line ? `${line} ${piece}` : piece;
        if (line && lineWidth(candidate, fontSize) > maxWidth) {
          wrapped.push(line);
          line = piece;
        } else {
          line = candidate;
        }
      }
    }
    wrapped.push(line);
  }
  return wrapped.join("\n");
}

export function balancedWrap(text: string, fontSize: number, preferredWidth: number): string {
  if (text.includes("\n") || lineWidth(text, fontSize) <= preferredWidth) return text;
  return wrapText(text, preferredWidth, fontSize);
}
