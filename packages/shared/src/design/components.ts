export const designComponentIdPattern = /^c_[0-9a-z]{4,32}$/;

export const designComponentSlotPattern = /^[a-z][a-z0-9-]{0,31}$/;

export type HtmlElementRange = {
  tag: string;
  attributes: string;
  start: number;
  openEnd: number;
  closeStart: number;
  end: number;
};

export type DesignComponentLike = { id: string; name: string; html: string };

const voidTags = new Set([
  "area",
  "base",
  "br",
  "col",
  "embed",
  "hr",
  "img",
  "input",
  "link",
  "meta",
  "param",
  "source",
  "track",
  "wbr",
]);
const rawTextTags = new Set(["script", "style", "textarea", "title"]);
const tokenPattern =
  /<!--[\s\S]*?(?:-->|$)|<\/([A-Za-z][\w:-]*)\s*>|<([A-Za-z][\w:-]*)((?:\s+[^\s"'>/=]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'=<>`]+))?)*)\s*(\/?)>/g;

type OpenElement = { tag: string; attributes: string; start: number; openEnd: number; wanted: boolean };

export function htmlAttribute(attributes: string, name: string): string | null {
  const pattern = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'=<>\`]+))`, "i");
  const match = pattern.exec(attributes);
  if (!match) return null;
  return match[1] ?? match[2] ?? match[3] ?? "";
}

function withoutAttribute(attributes: string, name: string): string {
  const pattern = new RegExp(`\\s+${name}(?:\\s*=\\s*(?:"[^"]*"|'[^']*'|[^\\s"'=<>\`]+))?`, "gi");
  return attributes.replace(pattern, "");
}

function escapeAttribute(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/"/g, "&quot;");
}

export function outerHtmlElements(html: string, wanted: (attributes: string) => boolean): HtmlElementRange[] {
  const found: HtmlElementRange[] = [];
  const stack: OpenElement[] = [];
  tokenPattern.lastIndex = 0;
  let match: RegExpExecArray | null;
  let insideWanted = false;
  while ((match = tokenPattern.exec(html)) !== null) {
    const [whole, closing, opening, attributes = "", selfClosing] = match;
    if (opening) {
      const tag = opening.toLowerCase();
      const isWanted = !insideWanted && wanted(attributes);
      const openEnd = match.index + whole.length;
      if (voidTags.has(tag) || selfClosing) {
        if (isWanted) found.push({ tag, attributes, start: match.index, openEnd, closeStart: openEnd, end: openEnd });
        continue;
      }
      if (rawTextTags.has(tag)) {
        const close = new RegExp(`</${tag}\\s*>`, "gi");
        close.lastIndex = openEnd;
        const closed = close.exec(html);
        const closeStart = closed ? closed.index : html.length;
        const end = closed ? closed.index + closed[0].length : html.length;
        if (isWanted) found.push({ tag, attributes, start: match.index, openEnd, closeStart, end });
        tokenPattern.lastIndex = end;
        continue;
      }
      stack.push({ tag, attributes, start: match.index, openEnd, wanted: isWanted });
      if (isWanted) insideWanted = true;
      continue;
    }
    if (closing) {
      const tag = closing.toLowerCase();
      let at = stack.length - 1;
      while (at >= 0 && (stack[at] as OpenElement).tag !== tag) at -= 1;
      if (at < 0) continue;
      const closed = stack.splice(at);
      const element = closed[0] as OpenElement;
      if (insideWanted && closed.some((open) => open.wanted)) insideWanted = false;
      if (element.wanted) {
        found.push({
          tag: element.tag,
          attributes: element.attributes,
          start: element.start,
          openEnd: element.openEnd,
          closeStart: match.index,
          end: match.index + whole.length,
        });
      }
    }
  }
  const unclosed = stack.find((element) => element.wanted);
  if (unclosed) {
    found.push({
      tag: unclosed.tag,
      attributes: unclosed.attributes,
      start: unclosed.start,
      openEnd: unclosed.openEnd,
      closeStart: html.length,
      end: html.length,
    });
  }
  return found.sort((first, second) => first.start - second.start);
}

function hasAttribute(name: string): (attributes: string) => boolean {
  return (attributes) => htmlAttribute(attributes, name) !== null;
}

export function designComponentCopies(html: string): (HtmlElementRange & { reference: string })[] {
  return outerHtmlElements(html, hasAttribute("data-component")).map((element) => ({
    ...element,
    reference: (htmlAttribute(element.attributes, "data-component") ?? "").trim(),
  }));
}

export function designComponentSlots(html: string): Map<string, string> {
  const slots = new Map<string, string>();
  for (const element of outerHtmlElements(html, hasAttribute("data-slot"))) {
    const name = (htmlAttribute(element.attributes, "data-slot") ?? "").trim();
    if (!name || slots.has(name) || element.closeStart === element.openEnd) continue;
    slots.set(name, html.slice(element.openEnd, element.closeStart));
  }
  return slots;
}

export type DesignComponentProblem = "no_root" | "many_roots" | "has_copies" | "bad_slot";

export function designComponentProblem(html: string): DesignComponentProblem | null {
  const roots = outerHtmlElements(html, () => true);
  if (roots.length === 0) return "no_root";
  const outside = roots.reduceRight(
    (rest, element) => rest.slice(0, element.start) + rest.slice(element.end),
    html.replace(/<!--[\s\S]*?-->/g, (comment) => " ".repeat(comment.length)),
  );
  if (roots.length > 1 || outside.trim()) return "many_roots";
  if (designComponentCopies(html).length > 0) return "has_copies";
  for (const element of outerHtmlElements(html, hasAttribute("data-slot"))) {
    if (!designComponentSlotPattern.test(htmlAttribute(element.attributes, "data-slot") ?? "")) return "bad_slot";
  }
  return null;
}

function componentCopyHtml(component: DesignComponentLike, copyHtml: string, copyAttributes: string): string {
  const kept = designComponentSlots(copyHtml);
  const slots = outerHtmlElements(component.html, hasAttribute("data-slot"));
  let html = component.html;
  for (const slot of [...slots].reverse()) {
    const name = (htmlAttribute(slot.attributes, "data-slot") ?? "").trim();
    const inner = kept.get(name);
    if (inner === undefined || slot.closeStart === slot.openEnd) continue;
    html = html.slice(0, slot.openEnd) + inner + html.slice(slot.closeStart);
  }
  const root = outerHtmlElements(html, () => true)[0];
  if (!root) return html;
  const link = htmlAttribute(copyAttributes, "data-link");
  let attributes = withoutAttribute(root.attributes, "data-component");
  if (link !== null) attributes = `${withoutAttribute(attributes, "data-link")} data-link="${escapeAttribute(link)}"`;
  const openTag = `<${root.tag} data-component="${component.id}"${attributes}${html.slice(root.start, root.openEnd).endsWith("/>") ? " />" : ">"}`;
  return html.slice(0, root.start) + openTag + html.slice(root.openEnd);
}

export function designComponentByReference<Component extends DesignComponentLike>(
  components: readonly Component[],
  reference: string,
): Component | null {
  const wanted = reference.trim();
  const byId = components.find((component) => component.id === wanted);
  if (byId) return byId;
  const lower = wanted.toLowerCase();
  return components.find((component) => component.name.trim().toLowerCase() === lower) ?? null;
}

export function fillDesignComponentCopies(
  html: string,
  components: readonly DesignComponentLike[],
  only?: string,
): { html: string; missing: string[] } {
  const missing: string[] = [];
  let filled = html;
  for (const copy of designComponentCopies(html).reverse()) {
    const component = designComponentByReference(components, copy.reference);
    if (!component) {
      missing.push(copy.reference);
      continue;
    }
    if (only !== undefined && component.id !== only) continue;
    const inner = filled.slice(copy.start, copy.end);
    filled =
      filled.slice(0, copy.start) + componentCopyHtml(component, inner, copy.attributes) + filled.slice(copy.end);
  }
  return { html: filled, missing: [...new Set(missing)].reverse() };
}

export function unlinkDesignComponentCopies(html: string, componentId: string): string {
  let unlinked = html;
  for (const copy of designComponentCopies(html).reverse()) {
    if (copy.reference !== componentId) continue;
    const openTag = `<${copy.tag}${withoutAttribute(copy.attributes, "data-component")}${
      unlinked.slice(copy.start, copy.openEnd).endsWith("/>") ? " />" : ">"
    }`;
    unlinked = unlinked.slice(0, copy.start) + openTag + unlinked.slice(copy.openEnd);
  }
  return unlinked;
}

export function designComponentUsage(
  frames: readonly { id: string; html: string }[],
): Map<string, { frames: string[]; copies: number }> {
  const usage = new Map<string, { frames: string[]; copies: number }>();
  for (const frame of frames) {
    for (const copy of designComponentCopies(frame.html)) {
      const entry = usage.get(copy.reference) ?? { frames: [], copies: 0 };
      if (entry.frames.at(-1) !== frame.id) entry.frames.push(frame.id);
      entry.copies += 1;
      usage.set(copy.reference, entry);
    }
  }
  return usage;
}
