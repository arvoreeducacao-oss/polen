import {
  maxDrivePassageContextChars,
  maxDrivePassageQuoteChars,
  pagePassageCommentType,
  pagePassageFocusType,
  pagePassageMarksType,
  pagePieceCommentType,
} from "@polen/shared";
import { jsonForScript } from "../work/artifacts/preview.ts";
import { pagePieceFunctions } from "./page-pieces.ts";

const maxMarks = 1000;
const pinSize = 18;
const pinGap = 6;
const maxPinDrift = 120;
const outlineGap = 3;

const highlightCss = `::highlight(polen-page-passage){background-color:rgba(199,134,28,.24)}
::highlight(polen-page-passage-on){background-color:rgba(199,134,28,.42);text-decoration:underline 2px #c7861c}`;

const layerCss = `:host{all:initial}
.pin,.comment{position:fixed;pointer-events:auto;box-sizing:border-box;border:0;cursor:pointer;font:600 11px/1 system-ui,-apple-system,"Segoe UI",sans-serif;background:#2e6a47;color:#f4faf6;box-shadow:0 1px 2px rgba(22,40,30,.12),0 6px 18px rgba(22,40,30,.18)}
.pin{display:grid;place-items:center;min-width:${pinSize}px;height:${pinSize}px;padding:0 5px;border-radius:999px}
.pin.on{box-shadow:0 0 0 3px rgba(46,106,71,.28)}
.pin.draft{padding:0;border:2px dashed #f4faf6;pointer-events:none}
.outline{position:fixed;box-sizing:border-box;pointer-events:none;border:2px solid rgba(199,134,28,.75);border-radius:6px}
.outline.on{border-color:#c7861c;background:rgba(199,134,28,.12)}
.comment{display:flex;align-items:center;gap:6px;height:28px;padding:0 12px;border-radius:8px;font-size:12px}
.pin:focus-visible,.comment:focus-visible{outline:2px solid #2e6a47;outline-offset:2px}
[hidden]{display:none}`;

export function pagePassageScript(): string {
  return `(() => {
  const host = window.parent;
  if (!host || host === window) return;
  const marksType = ${jsonForScript(pagePassageMarksType)};
  const commentType = ${jsonForScript(pagePassageCommentType)};
  const focusType = ${jsonForScript(pagePassageFocusType)};
  const pieceType = ${jsonForScript(pagePieceCommentType)};
  const outlineGap = ${outlineGap};
  const maxQuote = ${maxDrivePassageQuoteChars};
  const maxContext = ${maxDrivePassageContextChars};
  const maxMarks = ${maxMarks};
  const pinSize = ${pinSize};
  const pinGap = ${pinGap};
  const maxPinDrift = ${maxPinDrift};
  const skipped = new Set(["SCRIPT", "STYLE", "NOSCRIPT", "TEMPLATE", "TEXTAREA"]);
  const highlights = typeof CSS !== "undefined" && CSS.highlights ? CSS.highlights : null;
  let state = { marks: [], pieces: [], draft: null, pointing: false, focused: null, comment: null };
  let index = null;
  let placed = [];
  let placedPieces = [];
  let hovered = null;
  let clearing = false;
  let layer = null;
  let pending = null;
  let framing = false;

  function textIndex() {
    if (index) return index;
    const nodes = [];
    const starts = [];
    const nodeOf = [];
    const offsetOf = [];
    let compact = "";
    const root = document.body;
    if (!root) return { nodes, starts, nodeOf, offsetOf, compact };
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (node.parentElement && skipped.has(node.parentElement.tagName)) continue;
      starts.push(compact.length);
      const data = node.data;
      for (let offset = 0; offset < data.length; offset++) {
        const char = data.charAt(offset);
        if (/\\s/.test(char)) continue;
        compact += char;
        nodeOf.push(nodes.length);
        offsetOf.push(offset);
      }
      nodes.push(node);
    }
    index = { nodes, starts, nodeOf, offsetOf, compact };
    return index;
  }

  function sharedEnd(text, wanted) {
    let size = 0;
    while (size < text.length && size < wanted.length && text[text.length - 1 - size] === wanted[wanted.length - 1 - size]) size++;
    return size;
  }

  function sharedStart(text, wanted) {
    let size = 0;
    while (size < text.length && size < wanted.length && text[size] === wanted[size]) size++;
    return size;
  }

  function locate(mark) {
    const found = textIndex();
    const needle = mark.quote.replace(/\\s+/g, "");
    if (!needle) return null;
    const prefix = mark.prefix || "";
    const suffix = mark.suffix || "";
    let best = -1;
    let bestScore = -1;
    for (let at = found.compact.indexOf(needle); at !== -1; at = found.compact.indexOf(needle, at + 1)) {
      const before = found.compact.slice(Math.max(0, at - prefix.length), at);
      const after = found.compact.slice(at + needle.length, at + needle.length + suffix.length);
      const score = sharedEnd(before, prefix) + sharedStart(after, suffix);
      if (score > bestScore) {
        best = at;
        bestScore = score;
      }
      if (score === prefix.length + suffix.length) break;
    }
    if (best === -1) return null;
    const last = best + needle.length - 1;
    const range = document.createRange();
    range.setStart(found.nodes[found.nodeOf[best]], found.offsetOf[best]);
    range.setEnd(found.nodes[found.nodeOf[last]], found.offsetOf[last] + 1);
    return range;
  }

  function blockOf(node) {
    let element = node.parentElement;
    while (element && element !== document.body && getComputedStyle(element).display.startsWith("inline")) {
      element = element.parentElement;
    }
    return element;
  }

  function cut(text) {
    let flat = text.replace(/\\s+/g, " ").trim().slice(0, maxQuote);
    const last = flat.charCodeAt(flat.length - 1);
    if (last >= 0xd800 && last <= 0xdbff) flat = flat.slice(0, -1);
    return flat.trim();
  }

  function whole(text) {
    let start = 0;
    let end = text.length;
    const first = text.charCodeAt(0);
    const last = text.charCodeAt(end - 1);
    if (first >= 0xdc00 && first <= 0xdfff) start = 1;
    if (last >= 0xd800 && last <= 0xdbff) end -= 1;
    return text.slice(start, Math.max(start, end));
  }

${pagePieceFunctions}
  function selectedPassage() {
    const selection = document.getSelection();
    if (!selection || selection.isCollapsed || selection.rangeCount === 0) return null;
    const range = selection.getRangeAt(0);
    const found = textIndex();
    let first = -1;
    let text = "";
    let block = null;
    for (let position = 0; position < found.nodes.length; position++) {
      const node = found.nodes[position];
      if (!range.intersectsNode(node)) {
        if (first !== -1) break;
        continue;
      }
      const from = node === range.startContainer ? range.startOffset : 0;
      const to = node === range.endContainer ? range.endOffset : node.data.length;
      const piece = node.data.slice(from, to);
      if (!piece.trim()) continue;
      const end = position + 1 < found.starts.length ? found.starts[position + 1] : found.compact.length;
      for (let at = found.starts[position]; at < end && first === -1; at++) {
        if (found.offsetOf[at] >= from && found.offsetOf[at] < to) first = at;
      }
      const nodeBlock = blockOf(node);
      text += (block && nodeBlock !== block ? " " : "") + piece;
      block = nodeBlock;
      if (text.length > maxQuote * 2) break;
    }
    const quote = cut(text);
    if (first === -1 || !quote) return null;
    const after = first + quote.replace(/\\s+/g, "").length;
    const passage = { quote };
    const prefix = whole(found.compact.slice(Math.max(0, first - maxContext), first));
    const suffix = whole(found.compact.slice(after, after + maxContext));
    if (prefix) passage.prefix = prefix;
    if (suffix) passage.suffix = suffix;
    return passage;
  }

  function ensureLayer() {
    if (layer) return layer;
    try {
      const sheet = new CSSStyleSheet();
      sheet.replaceSync(${jsonForScript(highlightCss)});
      document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
    } catch {}
    const element = document.createElement("polen-passages");
    element.style.cssText = "all:initial;position:fixed;inset:0;pointer-events:none;z-index:2147483647";
    const root = element.attachShadow({ mode: "closed" });
    const style = document.createElement("style");
    style.textContent = ${jsonForScript(layerCss)};
    const comment = document.createElement("button");
    comment.type = "button";
    comment.className = "comment";
    comment.hidden = true;
    comment.addEventListener("pointerdown", (event) => event.preventDefault());
    comment.addEventListener("mousedown", (event) => event.preventDefault());
    comment.addEventListener("click", () => {
      if (pending) host.postMessage({ type: commentType, passage: pending }, "*");
      document.getSelection()?.removeAllRanges();
      hideComment();
    });
    const aim = document.createElement("button");
    aim.type = "button";
    aim.className = "comment";
    aim.hidden = true;
    aim.addEventListener("pointerdown", (event) => event.preventDefault());
    aim.addEventListener("mousedown", (event) => event.preventDefault());
    aim.addEventListener("click", () => {
      if (hovered) commentOnPiece(hovered.element, hovered.point);
    });
    const hover = document.createElement("div");
    hover.className = "outline";
    hover.hidden = true;
    const chosen = document.createElement("div");
    chosen.className = "outline on";
    chosen.hidden = true;
    const pins = document.createElement("div");
    root.append(style, hover, chosen, pins, comment, aim);
    document.documentElement.append(element);
    layer = { element, comment, pins, aim, hover, chosen };
    return layer;
  }

  function commentOnPiece(element, point) {
    host.postMessage({ type: pieceType, piece: describePiece(element, point) }, "*");
    leavePiece();
  }

  function leavePiece() {
    hovered = null;
    if (!layer) return;
    layer.hover.hidden = true;
    layer.aim.hidden = true;
  }

  function outline(line, element) {
    const box = element && element !== document.body ? element.getBoundingClientRect() : null;
    line.hidden = !box || (box.width === 0 && box.height === 0);
    if (line.hidden) return;
    const left = Math.max(1, box.left - outlineGap);
    const top = Math.max(1, box.top - outlineGap);
    line.style.left = left + "px";
    line.style.top = top + "px";
    line.style.width = Math.max(0, Math.min(innerWidth - 1, box.right + outlineGap) - left) + "px";
    line.style.height = Math.max(0, Math.min(innerHeight - 1, box.bottom + outlineGap) - top) + "px";
    line.hidden = box.bottom < 0 || box.top > innerHeight;
  }

  function placeAim(x) {
    const { aim } = layer;
    const box = hovered.element.getBoundingClientRect();
    aim.textContent = state.comment;
    aim.hidden = false;
    const above = box.top - aim.offsetHeight >= 2;
    const top = above ? box.top - aim.offsetHeight : box.bottom;
    aim.style.top = Math.max(2, Math.min(top, innerHeight - aim.offsetHeight - 2)) + "px";
    aim.style.left = Math.max(2, Math.min(x - aim.offsetWidth / 2, innerWidth - aim.offsetWidth - 2)) + "px";
  }

  function followPointer(event) {
    if (!state.pointing || !state.comment || pending || event.pointerType === "touch" || event.buttons !== 0) return leavePiece();
    const { element: own, hover } = ensureLayer();
    if (event.target === own) return;
    const found = pieceAt(event.target);
    if (!found) return leavePiece();
    const point = spotIn(found.element, event.clientX, event.clientY);
    if (hovered && hovered.element === found.element) {
      hovered.point = point;
      return;
    }
    leavePiece();
    hovered = { element: found.element, point };
    outline(hover, found.element);
    if (found.acts) placeAim(event.clientX);
  }

  function pickSpot(event) {
    if (!state.pointing || clearing || !event.isTrusted || event.button !== 0 || event.detail !== 1) return;
    if (layer && event.target === layer.element) return;
    const found = pieceAt(event.target);
    if (!found || found.acts) return;
    const point = spotIn(found.element, event.clientX, event.clientY);
    setTimeout(() => {
      const selection = document.getSelection();
      if (event.defaultPrevented || !state.pointing || (selection && !selection.isCollapsed)) return;
      commentOnPiece(found.element, point);
    }, 0);
  }

  function paintPieces() {
    const spots = [];
    let chosen = null;
    for (const entry of placedPieces) {
      const on = entry.commentId === null || entry.commentId === state.focused;
      if (entry.commentId !== null) entry.pin.classList.toggle("on", on);
      if (entry.commentId === null || (on && !state.draft)) chosen = entry.element;
      const box = entry.element.getBoundingClientRect();
      const top = box.top + entry.point.y * box.height - pinSize / 2;
      let left = box.left + entry.point.x * box.width - pinSize / 2;
      entry.pin.hidden = (box.width === 0 && box.height === 0) || top + pinSize < 0 || top > innerHeight;
      if (entry.pin.hidden) continue;
      while (spots.some((spot) => Math.abs(spot.top - top) < pinSize && Math.abs(spot.left - left) < pinSize)) left += pinSize + 2;
      spots.push({ top, left });
      entry.pin.style.top = top + "px";
      entry.pin.style.left = Math.max(2, Math.min(left, innerWidth - pinSize - 2)) + "px";
    }
    outline(layer.chosen, chosen);
    if (hovered && !hovered.element.isConnected) leavePiece();
    else if (hovered) outline(layer.hover, hovered.element);
  }

  function placePieces(pins) {
    placedPieces = [];
    const wanted = state.draft ? [...state.pieces, { ...state.draft, commentId: null }] : state.pieces;
    for (const { commentId, pin: number, label, point, element: target } of wanted) {
      const element = locatePiece(target);
      if (!element) continue;
      const pin = document.createElement(commentId === null ? "span" : "button");
      pin.className = commentId === null ? "pin draft" : "pin";
      if (commentId !== null) {
        pin.type = "button";
        pin.textContent = String(number);
        pin.setAttribute("aria-label", label);
        pin.addEventListener("click", () => host.postMessage({ type: focusType, commentId }, "*"));
      }
      pins.append(pin);
      placedPieces.push({ commentId, point, element, pin });
    }
  }

  function hideComment() {
    pending = null;
    if (layer) layer.comment.hidden = true;
  }

  function offerComment() {
    if (!state.comment) return hideComment();
    const passage = selectedPassage();
    if (!passage) return hideComment();
    leavePiece();
    const { comment } = ensureLayer();
    pending = passage;
    comment.textContent = state.comment;
    comment.hidden = false;
    placeComment();
  }

  function placeComment() {
    const selection = document.getSelection();
    const rects = selection && selection.rangeCount > 0 ? selection.getRangeAt(0).getClientRects() : [];
    const first = rects[0];
    const last = rects[rects.length - 1];
    if (!layer || !first || !last) return hideComment();
    const comment = layer.comment;
    const width = comment.offsetWidth;
    const height = comment.offsetHeight;
    const below = last.bottom + 6;
    const fits = below + height + 6 <= innerHeight;
    comment.style.top = Math.max(6, fits ? below : first.top - height - 6) + "px";
    comment.style.left = Math.max(6, Math.min((fits ? last.right : first.left) - width / 2, innerWidth - width - 6)) + "px";
  }

  function pinSpot(entry) {
    const rects = entry.range.getClientRects();
    const last = rects[rects.length - 1];
    if (!last) return null;
    if (!entry.block) return last;
    const whole = document.createRange();
    whole.selectNodeContents(entry.block);
    const lines = whole.getClientRects();
    const end = lines[lines.length - 1];
    return end && end.top >= last.top && end.top - last.top <= maxPinDrift ? end : last;
  }

  function paint() {
    framing = false;
    if (!layer) return;
    const plain = [];
    const on = [];
    const spots = [];
    for (const entry of placed) {
      (entry.mark.commentId === state.focused ? on : plain).push(entry.range);
      entry.pin.classList.toggle("on", entry.mark.commentId === state.focused);
      const last = pinSpot(entry);
      if (!last || last.bottom < 0 || last.top > innerHeight) {
        entry.pin.hidden = true;
        continue;
      }
      const top = last.top + (last.height - pinSize) / 2;
      const sharing = spots.filter((spot) => Math.abs(spot - top) < 2).length;
      spots.push(top);
      entry.pin.hidden = false;
      entry.pin.style.top = top + "px";
      entry.pin.style.left = Math.min(last.right + pinGap + sharing * (pinSize + 4), innerWidth - pinSize - 2) + "px";
    }
    if (highlights) {
      highlights.set("polen-page-passage", new Highlight(...plain));
      highlights.set("polen-page-passage-on", new Highlight(...on));
    }
    paintPieces();
  }

  function schedule() {
    if (framing) return;
    framing = true;
    requestAnimationFrame(paint);
  }

  function place() {
    if (!document.body) return;
    const { pins } = ensureLayer();
    pins.replaceChildren();
    placed = [];
    for (const mark of state.marks) {
      const range = locate(mark);
      if (!range) continue;
      const pin = document.createElement("button");
      pin.type = "button";
      pin.className = "pin";
      pin.textContent = String(mark.pin);
      pin.setAttribute("aria-label", mark.label);
      pin.addEventListener("click", () => host.postMessage({ type: focusType, commentId: mark.commentId }, "*"));
      pins.append(pin);
      placed.push({ mark, range, pin, block: blockOf(range.endContainer) });
    }
    placePieces(pins);
    paint();
  }

  function revealPiece({ element, point }) {
    const spotTop = () => {
      const box = element.getBoundingClientRect();
      return box.top + point.y * box.height;
    };
    const away = () => spotTop() < pinSize * 2 || spotTop() > innerHeight - pinSize * 2;
    if (away()) element.scrollIntoView({ block: "center", behavior: "instant" });
    if (away()) scrollBy({ top: spotTop() - innerHeight / 2, behavior: "instant" });
  }

  function reveal(commentId) {
    const piece = placedPieces.find((candidate) => candidate.commentId === commentId);
    if (piece) return revealPiece(piece);
    const entry = placed.find((candidate) => candidate.mark.commentId === commentId);
    const element = entry ? entry.range.startContainer.parentElement : null;
    const box = entry ? entry.range.getBoundingClientRect() : null;
    if (element && box && (box.top < 0 || box.bottom > innerHeight)) element.scrollIntoView({ block: "center" });
  }

  function validMark(mark) {
    return (
      mark &&
      typeof mark.commentId === "string" &&
      typeof mark.quote === "string" &&
      typeof mark.label === "string" &&
      Number.isInteger(mark.pin) &&
      (mark.prefix === undefined || typeof mark.prefix === "string") &&
      (mark.suffix === undefined || typeof mark.suffix === "string")
    );
  }

  function validPiece(piece) {
    const within = (value) => typeof value === "number" && value >= 0 && value <= 1;
    return Boolean(
      piece &&
        piece.point &&
        within(piece.point.x) &&
        within(piece.point.y) &&
        piece.element &&
        typeof piece.element.path === "string" &&
        typeof piece.element.selector === "string" &&
        typeof piece.element.label === "string",
    );
  }

  window.addEventListener("message", (event) => {
    if (event.source !== host) return;
    const data = event.data;
    if (!data || typeof data !== "object" || data.type !== marksType || !Array.isArray(data.marks)) return;
    const before = state.focused;
    state = {
      marks: data.marks.filter(validMark).slice(0, maxMarks),
      pieces: (Array.isArray(data.pieces) ? data.pieces : [])
        .filter((mark) => validPiece(mark) && typeof mark.commentId === "string" && typeof mark.label === "string" && Number.isInteger(mark.pin))
        .slice(0, maxMarks),
      draft: validPiece(data.draft) ? data.draft : null,
      pointing: data.pointing === true,
      focused: typeof data.focused === "string" ? data.focused : null,
      comment: typeof data.comment === "string" && data.comment ? data.comment : null,
    };
    if (!state.comment) hideComment();
    if (!state.pointing) leavePiece();
    place();
    if (state.focused && state.focused !== before) reveal(state.focused);
  });

  let replacing = 0;
  function watch() {
    if (!document.body) return;
    new MutationObserver(() => {
      index = null;
      clearTimeout(replacing);
      replacing = setTimeout(() => {
        if (state.marks.length > 0 || state.pieces.length > 0 || state.draft) place();
      }, 150);
    }).observe(document.body, { subtree: true, childList: true, characterData: true });
  }
  if (document.body) watch();
  else document.addEventListener("DOMContentLoaded", watch, { once: true });

  addEventListener("scroll", () => {
    leavePiece();
    schedule();
    if (pending) placeComment();
  }, true);
  addEventListener("resize", schedule);
  addEventListener("toggle", schedule, true);
  addEventListener("transitionend", schedule, true);
  addEventListener("pointermove", followPointer, true);
  document.documentElement.addEventListener("pointerleave", leavePiece);
  addEventListener("pointerdown", () => {
    const selection = document.getSelection();
    clearing = Boolean(selection && !selection.isCollapsed);
  }, true);
  addEventListener("click", pickSpot, true);
  addEventListener("pointerup", () => setTimeout(offerComment, 0), true);
  addEventListener("keyup", () => setTimeout(offerComment, 0), true);
  document.addEventListener("selectionchange", () => {
    const selection = document.getSelection();
    if (!selection || selection.isCollapsed) hideComment();
  });
})();`;
}
