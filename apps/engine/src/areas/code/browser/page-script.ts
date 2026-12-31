import { z } from "zod";

export const refAttribute = "data-polen-ref";

export const ElementInfo = z.object({
  found: z.boolean(),
  tag: z.string(),
  type: z.string(),
  role: z.string(),
  name: z.string(),
  inForm: z.boolean(),
  formButtons: z.array(z.string()),
  fields: z.array(z.object({ label: z.string(), value: z.string() })),
  sensitive: z.boolean(),
  editable: z.boolean(),
  href: z.string(),
  disabled: z.boolean(),
});
export type ElementInfo = z.infer<typeof ElementInfo>;

export const PageSnapshot = z.object({
  title: z.string(),
  text: z.string(),
  refs: z.number().int(),
  truncated: z.boolean(),
});
export type PageSnapshot = z.infer<typeof PageSnapshot> & { url: string };

const shared = String.raw`
  const clean = (text) => String(text || "").replace(/\s+/g, " ").trim();
  const sensitivePattern = /pass|senha|cvv|cvc|card.?number|cardnumber|otp|one.?time|token|pin\b/i;
  const sensitiveField = (field) => {
    if (!(field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement)) return false;
    if (field instanceof HTMLInputElement && field.type === "password") return true;
    if (/password|one-time-code|cc-/.test(field.getAttribute("autocomplete") || "")) return true;
    return sensitivePattern.test(field.name + " " + field.id);
  };
  const labelOf = (element) => {
    const aria = element.getAttribute("aria-label");
    if (aria) return clean(aria);
    const labelledBy = element.getAttribute("aria-labelledby");
    if (labelledBy) {
      const text = labelledBy.split(/\s+/).map((id) => (document.getElementById(id) || {}).textContent || "").join(" ");
      if (clean(text)) return clean(text);
    }
    if (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement || element instanceof HTMLSelectElement) {
      const byFor = element.id ? document.querySelector('label[for="' + CSS.escape(element.id) + '"]') : null;
      const label = clean(((byFor || element.closest("label")) || {}).textContent || "");
      if (label) return label;
      if (element.getAttribute("placeholder")) return clean(element.getAttribute("placeholder"));
    }
    const title = element.getAttribute("title") || element.getAttribute("alt");
    if (title) return clean(title);
    if (element instanceof HTMLInputElement && ["submit", "button", "reset"].includes(element.type)) return clean(element.value);
    return clean(element.innerText || element.textContent || "").slice(0, 80);
  };
`;

const snapshotScript = String.raw`(options) => {
  ${shared}
  const attribute = options.attribute;
  for (const element of Array.from(document.querySelectorAll("[" + attribute + "]"))) element.removeAttribute(attribute);
  const interactiveRoles = new Set(["button", "link", "checkbox", "radio", "tab", "menuitem", "option", "switch", "combobox", "textbox", "searchbox", "slider"]);
  const skipped = new Set(["SCRIPT", "STYLE", "NOSCRIPT", "TEMPLATE", "SVG", "CANVAS", "IFRAME"]);
  const hidden = (element) => {
    if (element.getAttribute("aria-hidden") === "true") return true;
    const style = getComputedStyle(element);
    if (style.display === "none" || style.visibility === "hidden") return true;
    const box = element.getBoundingClientRect();
    return box.width === 0 && box.height === 0 && style.position !== "fixed";
  };
  const roleOf = (element) => {
    const explicit = element.getAttribute("role");
    if (explicit) return explicit;
    const tag = element.tagName;
    if (tag === "A" && element.hasAttribute("href")) return "link";
    if (tag === "BUTTON" || tag === "SUMMARY") return "button";
    if (tag === "SELECT") return "combobox";
    if (tag === "TEXTAREA") return "textbox";
    if (tag === "INPUT") {
      const type = element.type;
      if (["submit", "button", "reset", "image"].includes(type)) return "button";
      if (type === "checkbox" || type === "radio") return type;
      if (type === "range") return "slider";
      return "textbox";
    }
    if (element.isContentEditable) return "textbox";
    return "";
  };
  const lines = [];
  let length = 0;
  let truncated = false;
  let counter = 0;
  const push = (line) => {
    if (truncated || !line) return;
    if (length + line.length > options.maxChars) {
      truncated = true;
      return;
    }
    lines.push(line);
    length += line.length + 1;
  };
  const describe = (element, role) => {
    counter += 1;
    const ref = "e" + counter;
    element.setAttribute(attribute, ref);
    const name = labelOf(element);
    const parts = ["[" + ref + "]", role, name ? JSON.stringify(name) : ""];
    if (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement) {
      if (element instanceof HTMLInputElement && (element.type === "checkbox" || element.type === "radio")) {
        parts.push(element.checked ? "(checked)" : "(not checked)");
      } else if (sensitiveField(element)) {
        parts.push("(only the person types here)");
      } else if (element.value) {
        parts.push("= " + JSON.stringify(element.value.slice(0, 120)));
      }
    }
    if (element instanceof HTMLSelectElement) {
      const choices = Array.from(element.options).slice(0, 12).map((option) => (option.selected ? "*" + clean(option.text) + "*" : clean(option.text)));
      parts.push("options: " + choices.join(" | "));
    }
    if (element instanceof HTMLAnchorElement && element.getAttribute("href")) parts.push("-> " + element.getAttribute("href").slice(0, 120));
    if (element.disabled) parts.push("(disabled)");
    return parts.filter(Boolean).join(" ");
  };
  const walk = (node) => {
    if (truncated) return;
    if (node.nodeType === Node.TEXT_NODE) {
      push(clean(node.textContent));
      return;
    }
    if (!(node instanceof Element) || skipped.has(node.tagName.toUpperCase()) || hidden(node)) return;
    if (/^H[1-6]$/.test(node.tagName)) {
      push("#".repeat(Number(node.tagName[1])) + " " + clean(node.textContent));
      return;
    }
    const role = roleOf(node);
    if (role && interactiveRoles.has(role)) {
      if (node instanceof HTMLInputElement && node.type === "hidden") return;
      push(describe(node, role));
      return;
    }
    for (const child of Array.from(node.childNodes)) walk(child);
  };
  if (document.body) walk(document.body);
  return { title: document.title, text: lines.join("\n"), refs: counter, truncated };
}`;

const describeScript = String.raw`(input) => {
  ${shared}
  const empty = { found: false, tag: "", type: "", role: "", name: "", inForm: false, formButtons: [], fields: [], sensitive: false, editable: false, href: "", disabled: false };
  const deepFind = (selector) => {
    const direct = document.querySelector(selector);
    if (direct) return direct;
    const scopes = [document];
    let visited = 0;
    while (scopes.length && visited < 20000) {
      const scope = scopes.shift();
      for (const node of Array.from(scope.querySelectorAll("*"))) {
        visited += 1;
        if (!node.shadowRoot) continue;
        const hit = node.shadowRoot.querySelector(selector);
        if (hit) return hit;
        scopes.push(node.shadowRoot);
      }
    }
    return null;
  };
  const pick = () => {
    if (input.point) {
      const hit = document.elementFromPoint(input.point.x, input.point.y);
      return hit ? hit.closest("a, button, input, select, textarea, summary, [role], [onclick]") || hit : null;
    }
    if (input.focused) {
      const active = document.activeElement;
      return active && active !== document.body ? active : null;
    }
    return deepFind("[" + input.attribute + '="' + CSS.escape(input.ref) + '"]');
  };
  const element = pick();
  if (!element) return empty;
  const form = element.form || element.closest("form");
  const fields = [];
  const formButtons = [];
  if (form) {
    for (const field of Array.from(form.elements)) {
      if (field instanceof HTMLButtonElement || (field instanceof HTMLInputElement && ["submit", "image"].includes(field.type))) {
        formButtons.push(clean(field.innerText || field.value || ""));
        continue;
      }
      if (!(field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement || field instanceof HTMLSelectElement)) continue;
      if (field instanceof HTMLInputElement && field.type === "hidden") continue;
      if (field instanceof HTMLInputElement && (field.type === "checkbox" || field.type === "radio") && !field.checked) continue;
      const value = field instanceof HTMLSelectElement
        ? clean((field.selectedOptions[0] || {}).text || "")
        : sensitiveField(field) ? (field.value ? "••••" : "") : field.value.slice(0, 80);
      if (!value) continue;
      if (fields.length < 8) fields.push({ label: labelOf(field).slice(0, 60), value });
    }
  }
  const editableTypes = ["submit", "button", "reset", "image", "checkbox", "radio", "file"];
  return {
    found: true,
    tag: element.tagName.toLowerCase(),
    type: element instanceof HTMLInputElement || element instanceof HTMLButtonElement ? element.type : "",
    role: element.getAttribute("role") || "",
    name: labelOf(element).slice(0, 120),
    inForm: Boolean(form),
    formButtons: formButtons.slice(0, 6),
    fields,
    sensitive: sensitiveField(element),
    editable: element instanceof HTMLTextAreaElement || (element instanceof HTMLInputElement && !editableTypes.includes(element.type)) || Boolean(element.isContentEditable),
    href: element instanceof HTMLAnchorElement ? element.href : "",
    disabled: Boolean(element.disabled),
  };
}`;

export function snapshotExpression(maxChars: number): string {
  return `(${snapshotScript})(${JSON.stringify({ maxChars, attribute: refAttribute })})`;
}

export type DescribeTarget =
  { attribute: string; ref: string } | { point: { x: number; y: number } } | { focused: true };

export function describeTargetExpression(target: DescribeTarget): string {
  return `(${describeScript})(${JSON.stringify(target)})`;
}

export function describeExpression(ref: string): string {
  return describeTargetExpression({ ref, attribute: refAttribute });
}

export function refSelector(ref: string): string {
  if (!/^e\d{1,6}$/.test(ref)) throw new Error("invalid_ref");
  return `[${refAttribute}="${ref}"]`;
}
