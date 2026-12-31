export const blockedFormulaFunctions = [
  "WEBSERVICE",
  "IMAGE",
  "HYPERLINK",
  "IMPORTXML",
  "IMPORTHTML",
  "IMPORTDATA",
  "IMPORTFEED",
  "IMPORTRANGE",
  "RTD",
  "DDE",
  "CALL",
  "REGISTER.ID",
] as const;

export function isFormulaText(text: string): boolean {
  return text.length > 1 && text.startsWith("=");
}

export function formulaOutsideStrings(formula: string): string {
  let result = "";
  let inString = false;
  for (const character of formula) {
    if (character === '"') {
      inString = !inString;
      result += " ";
      continue;
    }
    result += inString ? " " : character;
  }
  return result;
}

export function blockedFunctionIn(formula: string): string | null {
  const code = formulaOutsideStrings(formula).toUpperCase();
  for (const name of blockedFormulaFunctions) {
    const escaped = name.replace(".", "\\.");
    if (new RegExp(`(^|[^A-Z0-9_.])${escaped}\\s*\\(`).test(code)) return name;
  }
  return null;
}

function quoteSheetName(name: string): string {
  return /^[A-Za-z_][A-Za-z0-9_.]*$/.test(name) && !/^[A-Za-z]{1,3}[0-9]+$/.test(name)
    ? name
    : `'${name.replaceAll("'", "''")}'`;
}

export function sheetReference(name: string): string {
  return `${quoteSheetName(name)}!`;
}

export function renameSheetInFormula(formula: string, from: string, to: string): string {
  const quotedFrom = `'${from.replaceAll("'", "''")}'!`.toLowerCase();
  const bareFrom = `${from}!`.toLowerCase();
  const replacement = sheetReference(to);
  let result = "";
  let index = 0;
  let inString = false;
  while (index < formula.length) {
    const character = formula[index]!;
    if (character === '"') {
      inString = !inString;
      result += character;
      index += 1;
      continue;
    }
    if (inString) {
      result += character;
      index += 1;
      continue;
    }
    if (character === "'") {
      const rest = formula.slice(index).toLowerCase();
      if (rest.startsWith(quotedFrom)) {
        result += replacement;
        index += quotedFrom.length;
        continue;
      }
      const closing = findClosingQuote(formula, index);
      result += formula.slice(index, closing + 1);
      index = closing + 1;
      continue;
    }
    const previous = index > 0 ? formula[index - 1]! : "";
    const startsToken = !/[A-Za-z0-9_.]/.test(previous);
    if (startsToken && formula.slice(index, index + bareFrom.length).toLowerCase() === bareFrom) {
      result += replacement;
      index += bareFrom.length;
      continue;
    }
    result += character;
    index += 1;
  }
  return result;
}

function findClosingQuote(formula: string, opening: number): number {
  let index = opening + 1;
  while (index < formula.length) {
    if (formula[index] === "'") {
      if (formula[index + 1] === "'") {
        index += 2;
        continue;
      }
      return index;
    }
    index += 1;
  }
  return formula.length - 1;
}
