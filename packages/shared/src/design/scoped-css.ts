export const designScopeAttribute = "data-polen-scope";

export const designScopePattern = /^[a-z][a-z0-9]{3,15}$/;

const frameRootClasses = new Set(["polen-frame", "polen-slide", "moss-frame", "moss-slide"]);

const rootSimplePattern = /^(?::root|html|body|\.polen-frame|\.polen-slide|\.moss-frame|\.moss-slide)(?![-\w])/i;

const groupingAtRules = new Set([
  "media",
  "supports",
  "container",
  "layer",
  "document",
  "-moz-document",
  "starting-style",
]);

const globalAtRules = new Set(["font-face", "property", "counter-style", "font-feature-values", "font-palette-values"]);

const keyframesPattern = /^@(?:-webkit-|-moz-|-o-)?keyframes\s+(["']?)([-\w]+)\1\s*$/i;

type CssItem = { kind: "text"; text: string } | { kind: "block"; prelude: string; body: string };

function skipString(css: string, start: number): number {
  const quote = css[start];
  let at = start + 1;
  while (at < css.length) {
    const character = css[at];
    if (character === "\\") at += 2;
    else if (character === quote || character === "\n") return at + 1;
    else at += 1;
  }
  return css.length;
}

function skipComment(css: string, start: number): number {
  const end = css.indexOf("*/", start + 2);
  return end < 0 ? css.length : end + 2;
}

function matchingBrace(css: string, open: number): number {
  let depth = 0;
  let at = open;
  while (at < css.length) {
    const character = css[at];
    if (character === "/" && css[at + 1] === "*") {
      at = skipComment(css, at);
      continue;
    }
    if (character === '"' || character === "'") {
      at = skipString(css, at);
      continue;
    }
    if (character === "\\") {
      at += 2;
      continue;
    }
    if (character === "{") depth += 1;
    if (character === "}") {
      depth -= 1;
      if (depth === 0) return at;
    }
    at += 1;
  }
  return css.length;
}

function cssItems(css: string): CssItem[] {
  const items: CssItem[] = [];
  let start = 0;
  let at = 0;
  while (at < css.length) {
    const character = css[at];
    if (character === "/" && css[at + 1] === "*") {
      at = skipComment(css, at);
      continue;
    }
    if (character === '"' || character === "'") {
      at = skipString(css, at);
      continue;
    }
    if (character === "\\") {
      at += 2;
      continue;
    }
    if (character === ";") {
      items.push({ kind: "text", text: css.slice(start, at + 1) });
      start = at + 1;
      at += 1;
      continue;
    }
    if (character === "{") {
      const close = matchingBrace(css, at);
      items.push({ kind: "block", prelude: css.slice(start, at), body: css.slice(at + 1, close) });
      at = close + 1;
      start = at;
      continue;
    }
    if (character === "}") {
      at += 1;
      start = at;
      continue;
    }
    at += 1;
  }
  if (start < css.length) items.push({ kind: "text", text: css.slice(start) });
  return items;
}

function withoutComments(text: string): string {
  return text.replace(/\/\*[\s\S]*?(?:\*\/|$)/g, " ");
}

function splitTopLevel(text: string, isSeparator: (character: string) => boolean): string[] {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  let at = 0;
  while (at < text.length) {
    const character = text[at] as string;
    if (character === '"' || character === "'") {
      at = skipString(text, at);
      continue;
    }
    if (character === "\\") {
      at += 2;
      continue;
    }
    if (character === "(" || character === "[") depth += 1;
    else if (character === ")" || character === "]") depth = Math.max(0, depth - 1);
    else if (depth === 0 && isSeparator(character)) {
      parts.push(text.slice(start, at));
      start = at + 1;
    }
    at += 1;
  }
  parts.push(text.slice(start));
  return parts;
}

const identifierCharacter = /[-\w\u00a0-\uffff]/;

export function prefixSelectorClasses(selector: string, prefix: string): string {
  let out = "";
  let at = 0;
  let bracket = 0;
  while (at < selector.length) {
    const character = selector[at] as string;
    if (character === '"' || character === "'") {
      const end = skipString(selector, at);
      out += selector.slice(at, end);
      at = end;
      continue;
    }
    if (character === "\\") {
      out += selector.slice(at, at + 2);
      at += 2;
      continue;
    }
    if (character === "[") bracket += 1;
    if (character === "]") bracket = Math.max(0, bracket - 1);
    const next = selector[at + 1] ?? "";
    if (character === "." && bracket === 0 && (identifierCharacter.test(next) || next === "\\") && !/\d/.test(next)) {
      let end = at + 1;
      while (end < selector.length) {
        const inner = selector[end] as string;
        if (inner === "\\") end += 2;
        else if (identifierCharacter.test(inner)) end += 1;
        else break;
      }
      const name = selector.slice(at + 1, end);
      out += frameRootClasses.has(name) ? `.${name}` : `.${prefix}${name}`;
      at = end;
      continue;
    }
    out += character;
    at += 1;
  }
  return out;
}

type SelectorPart = { compound: string; combinator: string };

function selectorParts(selector: string): SelectorPart[] {
  const parts: SelectorPart[] = [];
  let compound = "";
  let combinator = "";
  let depth = 0;
  let at = 0;
  const flush = () => {
    if (compound) parts.push({ compound, combinator: "" });
    compound = "";
  };
  while (at < selector.length) {
    const character = selector[at] as string;
    if (character === '"' || character === "'") {
      const end = skipString(selector, at);
      compound += selector.slice(at, end);
      at = end;
      continue;
    }
    if (character === "\\") {
      compound += selector.slice(at, at + 2);
      at += 2;
      continue;
    }
    if (character === "(" || character === "[") depth += 1;
    if (character === ")" || character === "]") depth = Math.max(0, depth - 1);
    if (depth === 0 && (/\s/.test(character) || character === ">" || character === "+" || character === "~")) {
      if (compound) {
        flush();
        combinator = "";
      }
      if (!/\s/.test(character)) combinator = character;
      const last = parts.at(-1);
      if (last) last.combinator = combinator ? ` ${combinator} ` : " ";
      at += 1;
      continue;
    }
    compound += character;
    at += 1;
  }
  flush();
  return parts;
}

function isRootOnly(compound: string): boolean {
  let rest = compound;
  if (!rest) return false;
  while (rest) {
    const match = rootSimplePattern.exec(rest);
    if (!match) return false;
    rest = rest.slice(match[0].length);
  }
  return true;
}

function scopeSelector(selector: string, scope: string): string {
  const trimmed = selector.trim();
  if (!trimmed) return "";
  const parts = selectorParts(trimmed);
  let dropped = 0;
  while (dropped < parts.length && isRootOnly((parts[dropped] as SelectorPart).compound)) dropped += 1;
  if (dropped > 0) {
    if (dropped === parts.length) return scope;
    const joint = (parts[dropped - 1] as SelectorPart).combinator || " ";
    return `${scope}${joint}${parts
      .slice(dropped)
      .map((part, index, list) => part.compound + (index < list.length - 1 ? part.combinator : ""))
      .join("")}`;
  }
  const first = parts[0];
  if (first) {
    const root = rootSimplePattern.exec(first.compound);
    if (root) {
      const rest = parts
        .slice(1)
        .map((part, index, list) => part.compound + (index < list.length - 1 ? part.combinator : ""))
        .join("");
      return `${scope}${first.compound.slice(root[0].length)}${rest ? first.combinator : ""}${rest}`;
    }
  }
  return `${scope} ${trimmed}`;
}

export type DesignScopeRenames = { keyframes: ReadonlyMap<string, string>; fonts: ReadonlyMap<string, string> };

const noRenames: DesignScopeRenames = { keyframes: new Map(), fonts: new Map() };

function escapedPattern(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function renamedFamilies(value: string, fonts: ReadonlyMap<string, string>): string {
  let next = value;
  for (const [family, renamed] of fonts) {
    next = next.replace(
      new RegExp(`(^|[\\s,/])(["']?)${escapedPattern(family)}\\2(?=$|[\\s,!])`, "gi"),
      (_match, before: string) => `${before}"${renamed}"`,
    );
  }
  return next;
}

function renameDeclarations(text: string, renames: DesignScopeRenames): string {
  let next = text;
  if (renames.keyframes.size > 0) {
    next = next.replace(
      /((?:-webkit-|-moz-|-o-)?animation(?:-name)?\s*:)([^;}]*)/gi,
      (_whole, property: string, value: string) =>
        property +
        value.replace(/(^|[\s,])([-_a-zA-Z][-\w]*)(?=$|[\s,!])/g, (match, before: string, name: string) => {
          const renamed = renames.keyframes.get(name);
          return renamed ? `${before}${renamed}` : match;
        }),
    );
  }
  if (renames.fonts.size > 0) {
    next = next.replace(
      /((?:^|[\s;{])font(?:-family)?\s*:)([^;}]*)/gi,
      (_whole, property: string, value: string) => property + renamedFamilies(value, renames.fonts),
    );
  }
  return next;
}

type ScopeContext = {
  scope: string;
  prefix: string;
  renames: DesignScopeRenames;
  globals: string[];
  dropped: Set<string>;
};

function fontFaceFamily(body: string): string | null {
  const match = /(?:^|[\s;{])font-family\s*:\s*(["']?)([^;"'}]+)\1/i.exec(withoutComments(body));
  return match ? (match[2] as string).trim() : null;
}

function fontFaceRule(prelude: string, body: string, fonts: ReadonlyMap<string, string>): string {
  const family = fontFaceFamily(body);
  const renamed = family ? fonts.get(family.toLowerCase()) : undefined;
  const text = renamed
    ? body.replace(/((?:^|[\s;{])font-family\s*:\s*)[^;}]+/i, (_whole, property: string) => `${property}"${renamed}"`)
    : body;
  return `${prelude}{${text.trim()}}`;
}

function scopeBody(body: string, context: ScopeContext): string {
  const items = cssItems(body);
  if (!items.some((item) => item.kind === "block")) return renameDeclarations(body.trim(), context.renames);
  return items
    .map((item) =>
      item.kind === "text" ? renameDeclarations(item.text.trim(), context.renames) : scopeBlock(item, context, true),
    )
    .filter(Boolean)
    .join("");
}

function scopeBlock(item: Extract<CssItem, { kind: "block" }>, context: ScopeContext, nested: boolean): string {
  const prelude = withoutComments(item.prelude).trim();
  if (!prelude) return "";
  if (prelude.startsWith("@")) {
    const name = (/^@([-\w]+)/.exec(prelude)?.[1] ?? "").toLowerCase();
    if (groupingAtRules.has(name)) {
      const inner = nested ? scopeBody(item.body, context) : scopeItems(item.body, context);
      return `${prelude}{${inner}}`;
    }
    if (globalAtRules.has(name)) {
      context.globals.push(
        name === "font-face"
          ? fontFaceRule(prelude, item.body, context.renames.fonts)
          : `${prelude}{${item.body.trim()}}`,
      );
      return "";
    }
    const keyframes = keyframesPattern.exec(prelude);
    if (keyframes) {
      const renamed = context.renames.keyframes.get(keyframes[2] as string) ?? (keyframes[2] as string);
      return `${prelude.replace(/\s.*$/s, "")} ${renamed}{${item.body.trim()}}`;
    }
    context.dropped.add(`@${name}`);
    return "";
  }
  const selectors = splitTopLevel(prelude, (character) => character === ",")
    .map((selector) => prefixSelectorClasses(selector.trim(), context.prefix))
    .map((selector) => (nested ? selector : scopeSelector(selector, `[${designScopeAttribute}="${context.scope}"]`)))
    .filter(Boolean);
  if (selectors.length === 0) return "";
  return `${selectors.join(",")}{${scopeBody(item.body, context)}}`;
}

function scopeItems(css: string, context: ScopeContext): string {
  return cssItems(css)
    .map((item) => {
      if (item.kind === "block") return scopeBlock(item, context, false);
      const statement = withoutComments(item.text).trim();
      if (!statement) return "";
      if (/^@layer\b/i.test(statement)) return statement;
      const name = /^@([-\w]+)/.exec(statement)?.[1];
      if (name) context.dropped.add(`@${name.toLowerCase()}`);
      return "";
    })
    .filter(Boolean)
    .join("\n");
}

export function designKeyframeNames(css: string): Set<string> {
  const names = new Set<string>();
  for (const match of withoutComments(css).matchAll(/@(?:-webkit-|-moz-|-o-)?keyframes\s+(["']?)([-\w]+)\1/gi)) {
    names.add(match[2] as string);
  }
  return names;
}

export type ScopedDesignCss = { rules: string; globals: string[]; dropped: string[]; renames: DesignScopeRenames };

function checkedScope(scope: string): string {
  if (!designScopePattern.test(scope))
    throw new Error("A design scope is a lowercase letter and 3 to 15 letters or digits.");
  return scope;
}

export function scopeDesignCss(
  css: string,
  scope: string,
  taken: { keyframes: ReadonlySet<string>; fontFaces?: ReadonlySet<string> } = { keyframes: new Set() },
): ScopedDesignCss {
  const prefix = designScopeClassPrefix(checkedScope(scope));
  const keyframes = new Map<string, string>();
  for (const name of designKeyframeNames(css)) {
    if (taken.keyframes.has(name)) keyframes.set(name, `${prefix}${name}`);
  }
  const fonts = new Map<string, string>();
  if (taken.fontFaces) {
    for (const item of cssItems(css)) {
      if (item.kind !== "block" || !/^@font-face\b/i.test(withoutComments(item.prelude).trim())) continue;
      const family = fontFaceFamily(item.body);
      if (!family || /["'\\]/.test(family)) continue;
      if (taken.fontFaces.has(normalizedRule(`@font-face{${item.body.trim()}}`))) continue;
      fonts.set(family.toLowerCase(), `${prefix}${family}`);
    }
  }
  const renames: DesignScopeRenames = { keyframes, fonts };
  const context: ScopeContext = { scope, prefix, renames, globals: [], dropped: new Set() };
  const rules = scopeItems(css, context);
  return { rules, globals: context.globals, dropped: [...context.dropped], renames };
}

export function designScopeClassPrefix(scope: string): string {
  return `${scope}-`;
}

function normalizedRule(rule: string): string {
  return withoutComments(rule)
    .replace(/\s+/g, " ")
    .replace(/\s*([{}:;,])\s*/g, "$1")
    .trim()
    .toLowerCase();
}

function scopeMarkers(scope: string): { open: string; close: string } {
  return { open: `/* polen-scope ${scope} */`, close: `/* /polen-scope ${scope} */` };
}

export function designCssHasScope(css: string, scope: string): boolean {
  return css.includes(scopeMarkers(scope).open);
}

export function withScopedDesignCss(
  targetCss: string,
  sourceCss: string,
  scope: string,
): {
  css: string;
  dropped: string[];
  renames: DesignScopeRenames;
} {
  const { open, close } = scopeMarkers(scope);
  const start = targetCss.indexOf(open);
  const end = start < 0 ? -1 : targetCss.indexOf(close, start);
  const outside = start < 0 || end < 0 ? targetCss : targetCss.slice(0, start) + targetCss.slice(end + close.length);
  const known = new Set(
    cssItems(outside)
      .filter((item): item is Extract<CssItem, { kind: "block" }> => item.kind === "block")
      .map((item) => normalizedRule(`${withoutComments(item.prelude).trim()}{${item.body.trim()}}`)),
  );
  const scoped = scopeDesignCss(sourceCss, scope, { keyframes: designKeyframeNames(outside), fontFaces: known });
  const globals: string[] = [];
  for (const rule of scoped.globals) {
    const key = normalizedRule(rule);
    if (known.has(key)) continue;
    known.add(key);
    globals.push(rule);
  }
  const block = [open, ...globals, scoped.rules, close].filter(Boolean).join("\n");
  const css =
    start < 0 || end < 0
      ? [targetCss.trimEnd(), block].filter(Boolean).join("\n")
      : targetCss.slice(0, start) + block + targetCss.slice(end + close.length);
  return { css, dropped: scoped.dropped, renames: scoped.renames };
}

const classAttributePattern = /(\sclass\s*=\s*)(["'])([\s\S]*?)\2/gi;
const styleElementPattern = /(<style\b[^>]*>)([\s\S]*?)(<\/style\s*>)/gi;
const styleAttributePattern = /(\sstyle\s*=\s*)(["'])([\s\S]*?)\2/gi;

export function scopeDesignHtml(html: string, scope: string, renames: DesignScopeRenames = noRenames): string {
  const prefix = designScopeClassPrefix(checkedScope(scope));
  const withClasses = html.replace(classAttributePattern, (_whole, before: string, quote: string, value: string) => {
    const names = value
      .split(/\s+/)
      .filter(Boolean)
      .map((name) => (frameRootClasses.has(name) ? name : `${prefix}${name}`));
    return `${before}${quote}${names.join(" ")}${quote}`;
  });
  const withStyles = withClasses.replace(
    styleAttributePattern,
    (_whole, before: string, quote: string, value: string) =>
      `${before}${quote}${renameDeclarations(value, renames).replace(/"/g, quote === '"' ? "'" : '"')}${quote}`,
  );
  return withStyles.replace(styleElementPattern, (_whole, open: string, css: string, closeTag: string) => {
    const scoped = scopeDesignCss(css, scope);
    return `${open}${[...scoped.globals, scoped.rules].join("\n")}${closeTag}`;
  });
}

export function wrapInDesignScope(html: string, scope: string): string {
  return `<div ${designScopeAttribute}="${checkedScope(scope)}" style="position:absolute;inset:0">${html}</div>`;
}

export function designCopyScope(sourceId: string): string {
  let hash = 0x811c9dc5;
  for (const character of sourceId) {
    hash ^= character.codePointAt(0) as number;
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return `d${hash.toString(36).padStart(7, "0")}`;
}
