const editableSelector = 'input, textarea, select, [contenteditable]:not([contenteditable="false"])';

function selectMode(element: Element): string {
  const style = getComputedStyle(element);
  return style.userSelect || style.webkitUserSelect;
}

function elementOf(node: Node | null): Element | null {
  if (!node) return null;
  return node instanceof Element ? node : node.parentElement;
}

export type KeyPress = Pick<KeyboardEvent, "metaKey" | "ctrlKey" | "shiftKey" | "altKey" | "key">;

export function isSelectAllKey(event: KeyPress): boolean {
  return (event.metaKey || event.ctrlKey) && !event.shiftKey && !event.altKey && event.key.toLowerCase() === "a";
}

export function handlesOwnSelectAll(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest(editableSelector) !== null;
}

export function selectableRegion(node: Node | null): Element | null {
  let region: Element | null = null;
  for (let element = elementOf(node); element && element !== document.body; element = element.parentElement) {
    const mode = selectMode(element);
    if (mode === "none") break;
    if (mode === "text") region = element;
  }
  return region;
}

export function containSelectAll(event: KeyboardEvent): void {
  if (event.defaultPrevented || !isSelectAllKey(event) || handlesOwnSelectAll(event.target)) return;
  event.preventDefault();
  const selection = document.getSelection();
  const region = selectableRegion(selection?.anchorNode ?? null);
  if (region) selection?.selectAllChildren(region);
  else selection?.removeAllRanges();
}

export function installSelectAllGuard(target: Window): () => void {
  target.addEventListener("keydown", containSelectAll);
  return () => target.removeEventListener("keydown", containSelectAll);
}
