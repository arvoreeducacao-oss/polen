const maxLabel = 120;
const maxHtml = 4000;
const maxPath = 320;
const maxSelector = 80;
const maxCandidates = 2000;
const largestDrawnShare = 0.25;

const reactive = [
  "a",
  "button",
  "input",
  "select",
  "textarea",
  "label",
  "summary",
  "option",
  "video",
  "audio",
  "iframe",
  "embed",
  "object",
  "[onclick]",
  '[contenteditable=""]',
  '[contenteditable="true"]',
  ...["button", "link", "tab", "menuitem", "checkbox", "radio", "switch", "option", "slider", "textbox"].map(
    (role) => `[role="${role}"]`,
  ),
].join(",");

export const pagePieceFunctions = `
  const reactive = ${JSON.stringify(reactive)};
  const closedShapes = "rect,circle,ellipse,polygon";

  function flat(text) {
    return (text || "").replace(/\\s+/g, " ").trim();
  }

  function clip(text, size) {
    return whole(text.slice(0, size)).trim();
  }

  function drawingOf(element) {
    let drawing = element.closest("svg");
    while (drawing && drawing.parentElement && drawing.parentElement.closest("svg")) {
      drawing = drawing.parentElement.closest("svg");
    }
    return drawing;
  }

  function areaOf(element) {
    const box = element.getBoundingClientRect();
    return box.width * box.height;
  }

  function surrounds(outer, inner) {
    return (
      inner.left >= outer.left - 1 && inner.right <= outer.right + 1 && inner.top >= outer.top - 1 && inner.bottom <= outer.bottom + 1
    );
  }

  function drawnPiece(element, drawing) {
    if (element === drawing) return drawing;
    const largest = areaOf(drawing) * ${largestDrawnShare};
    let group = null;
    for (let parent = element; parent && parent !== drawing; parent = parent.parentElement) {
      if (parent.localName !== "g") continue;
      if (areaOf(parent) > largest) break;
      group = parent;
    }
    if (group) return group;
    const text = element.closest("text");
    if (!text) return element;
    const words = text.getBoundingClientRect();
    let shape = null;
    for (const candidate of drawing.querySelectorAll(closedShapes)) {
      const area = areaOf(candidate);
      if (area > largest || (shape && area >= areaOf(shape))) continue;
      if (surrounds(candidate.getBoundingClientRect(), words)) shape = candidate;
    }
    return shape || text;
  }

  function wordsOf(node) {
    const lines = node.querySelectorAll("tspan");
    return lines.length > 0 ? Array.from(lines, (line) => line.textContent).join(" ") : node.textContent;
  }

  function drawnText(element, drawing) {
    if (element.localName === "text") return wordsOf(element);
    if (!element.matches(closedShapes)) {
      return Array.from(element.querySelectorAll("text,foreignObject"), wordsOf).join(" ");
    }
    const box = element.getBoundingClientRect();
    return Array.from(drawing.querySelectorAll("text,foreignObject"))
      .filter((text) => surrounds(box, text.getBoundingClientRect()))
      .map(wordsOf)
      .join(" ");
  }

  function titleIn(element) {
    const title = Array.from(element.children).find((child) => child.localName === "title");
    return title ? title.textContent : "";
  }

  function labelOf(element) {
    if (element === document.body) return "";
    const named = flat(
      element.getAttribute("aria-label") || element.getAttribute("alt") || element.getAttribute("title") || titleIn(element),
    );
    if (named) return clip(named, ${maxLabel});
    const drawing = drawingOf(element);
    if (drawing === element) return clip(flat(element.closest("figure")?.querySelector("figcaption")?.textContent), ${maxLabel});
    if (drawing) {
      const text = flat(drawnText(element, drawing));
      return text.length <= ${maxLabel} ? text : "";
    }
    const children = Array.from(element.children).filter((child) => !skipped.has(child.tagName));
    const holdsBlocks = children.some((child) => !/^(inline|contents|none)/.test(getComputedStyle(child).display));
    if (!holdsBlocks) return clip(flat(element.textContent), ${maxLabel});
    const text = flat(children.map((child) => child.textContent).join(" "));
    if (text.length <= ${maxLabel}) return text;
    return clip(flat(element.querySelector("h1,h2,h3,h4,h5,h6,figcaption,caption")?.textContent), ${maxLabel});
  }

  function pathOf(element) {
    const steps = [];
    for (let node = element; node.parentElement; node = node.parentElement) {
      steps.unshift(Array.prototype.indexOf.call(node.parentElement.children, node));
    }
    const path = steps.join(".");
    return steps.length <= 64 && path.length <= ${maxPath} && steps.every((step) => step <= 9999) ? path : null;
  }

  function selectorOf(element) {
    const name = element.localName;
    const marks = element.id
      ? "#" + CSS.escape(element.id)
      : Array.from(element.classList).slice(0, 2).map((mark) => "." + CSS.escape(mark)).join("");
    return name.length + marks.length <= ${maxSelector} ? name + marks : name.slice(0, ${maxSelector});
  }

  function pieceAt(target) {
    let element = target instanceof Element ? target : null;
    if (!element || !document.body) return null;
    if (!document.body.contains(element)) element = document.body;
    const handle = element.closest(reactive);
    const acts = Boolean(handle && handle !== document.body) || getComputedStyle(element).cursor === "pointer";
    const drawing = drawingOf(element);
    if (handle && handle !== document.body) {
      element = handle;
    } else if (drawing) {
      element = drawnPiece(element, drawing);
    } else {
      while (element !== document.body && /^(inline|contents)$/.test(getComputedStyle(element).display) && !element.matches("img,canvas,picture")) {
        element = element.parentElement;
      }
    }
    while (element !== document.body && pathOf(element) === null) element = element.parentElement;
    return { element, acts };
  }

  function share(value, start, size) {
    if (size <= 0) return 0.5;
    return Math.round(Math.min(1, Math.max(0, (value - start) / size)) * 10000) / 10000;
  }

  function spotIn(element, x, y) {
    const box = element.getBoundingClientRect();
    return { x: share(x, box.left, box.width), y: share(y, box.top, box.height) };
  }

  function describePiece(element, point) {
    return {
      point,
      element: {
        path: pathOf(element),
        selector: selectorOf(element),
        label: labelOf(element),
        html: whole(element.outerHTML.slice(0, ${maxHtml})),
      },
    };
  }

  function alike(before, now) {
    const words = new Set(now.toLowerCase().split(" "));
    const old = before.toLowerCase().split(" ");
    return old.filter((word) => words.has(word)).length * 2 >= old.length;
  }

  function locatePiece(target) {
    let element = document.documentElement;
    for (const step of target.path.split(".")) element = element ? element.children[Number(step)] : null;
    const same = Boolean(element) && selectorOf(element) === target.selector;
    if (same && (!target.label || labelOf(element) === target.label)) return element;
    let candidates = [];
    try {
      candidates = Array.from(document.querySelectorAll(target.selector)).slice(0, ${maxCandidates});
    } catch {}
    const named = target.label ? candidates.find((candidate) => labelOf(candidate) === target.label) : null;
    if (named) return named;
    if (same && alike(target.label, labelOf(element))) return element;
    return candidates.length === 1 && target.selector.includes("#") ? candidates[0] : null;
  }
`;
