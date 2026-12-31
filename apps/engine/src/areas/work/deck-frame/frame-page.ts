import { createHash } from "node:crypto";
import { Hono } from "hono";
import {
  designComponentIdPattern,
  designComponentSlotPattern,
  htmlDeckBlockedElements,
  htmlDeckFrameSizeLimits,
  htmlDeckHeight,
  htmlDeckInspectLimits,
  htmlDeckLayerLimit,
  htmlDeckLimits,
  htmlDeckProbeHtml,
  htmlDeckSlideCss,
  htmlDeckStillCss,
  htmlDeckStripLimit,
  htmlDeckWidth,
  videoCountingSource,
  videoDrawingPainter,
  videoDrawingWorker,
} from "@polen/shared";
import { brand } from "@polen/shared/brand";

const frameStyle = `html,body{margin:0;width:100%;height:100%;overflow:hidden;background:transparent}
#polen-stage{position:absolute;left:0;top:0;width:${htmlDeckWidth}px;height:${htmlDeckHeight}px;transform-origin:0 0;overflow:hidden;visibility:hidden}
#polen-stage.polen-fitted{visibility:visible}
#polen-viewport{position:absolute;inset:0;overflow:hidden}
${htmlDeckSlideCss}
:where([data-step]){transition:opacity .6s cubic-bezier(.2,.7,.2,1),transform .6s cubic-bezier(.2,.7,.2,1),visibility 0s}
:where([data-step][data-polen-step="future"]){opacity:0;transform:translateY(24px)}
[data-polen-step="future"]{visibility:hidden!important}
.polen-waiting{opacity:0!important}
.polen-still *,.polen-still *::before,.polen-still *::after{${htmlDeckStillCss}}
.polen-editable .polen-slide{cursor:default}
[data-polen-selected]{outline:3px solid #5fae7e!important;outline-offset:6px}
[data-polen-editing]{outline:3px solid #5fae7e!important;outline-offset:6px;cursor:text;caret-color:currentColor}
.polen-present [data-link]{cursor:pointer}
.polen-layer{position:absolute;inset:0;overflow:hidden}
.polen-layer.polen-scrolls{overflow-y:auto;overscroll-behavior:contain;scrollbar-width:none}
.polen-layer.polen-scrolls [data-fixed]{position:fixed!important}
.polen-layer.polen-measuring{visibility:hidden}
.polen-layer.polen-over,.polen-layer.polen-over .polen-slide{visibility:hidden;pointer-events:none}
.polen-over [data-polen-scrim],.polen-over [data-polen-sheet]{visibility:visible;pointer-events:auto}
[data-polen-scrolls]{overflow-y:auto!important;overscroll-behavior:contain;scrollbar-width:none}
[data-polen-hint]{outline:3px solid rgba(95,174,126,.9)!important;outline-offset:3px;border-radius:4px}
#polen-badges{position:absolute;inset:0;pointer-events:none;z-index:2147483647}
#polen-badges .polen-badge{all:initial;position:absolute;min-width:36px;height:36px;padding:0 9px;box-sizing:border-box;border-radius:9px;background:#f6f8f3;color:#0f1c15;font:700 21px/36px system-ui,-apple-system,sans-serif;text-align:center;box-shadow:0 2px 8px rgba(0,0,0,.35);transform:translate(-14px,-14px)}
#polen-viewport[data-polen-transition] .polen-slide{animation-duration:.5s;animation-timing-function:cubic-bezier(.22,.61,.36,1);animation-fill-mode:both}
#polen-viewport[data-polen-transition="fade"] .polen-entering{animation-name:polen-fade-in}
#polen-viewport[data-polen-transition="zoom"] .polen-entering{animation-name:polen-zoom-in}
#polen-viewport[data-polen-transition="push"][data-polen-direction="forward"] .polen-entering{animation-name:polen-from-right}
#polen-viewport[data-polen-transition="push"][data-polen-direction="forward"] .polen-leaving{animation-name:polen-to-left}
#polen-viewport[data-polen-transition="push"][data-polen-direction="backward"] .polen-entering{animation-name:polen-from-left}
#polen-viewport[data-polen-transition="push"][data-polen-direction="backward"] .polen-leaving{animation-name:polen-to-right}
#polen-viewport[data-polen-transition="wipe"][data-polen-direction="forward"] .polen-entering{animation-name:polen-wipe-right}
#polen-viewport[data-polen-transition="wipe"][data-polen-direction="backward"] .polen-entering{animation-name:polen-wipe-left}
@keyframes polen-fade-in{from{opacity:0}}
@keyframes polen-zoom-in{from{opacity:0;transform:scale(.86)}}
@keyframes polen-from-right{from{transform:translateX(100%)}}
@keyframes polen-to-left{to{transform:translateX(-100%)}}
@keyframes polen-from-left{from{transform:translateX(-100%)}}
@keyframes polen-to-right{to{transform:translateX(100%)}}
@keyframes polen-wipe-right{from{clip-path:inset(0 100% 0 0)}to{clip-path:inset(0 0 0 0)}}
@keyframes polen-wipe-left{from{clip-path:inset(0 0 0 100%)}to{clip-path:inset(0 0 0 0)}}
[data-polen-canvas]{all:initial!important;display:block!important;position:absolute!important;inset:0!important;width:100%!important;height:100%!important;z-index:-1!important;pointer-events:none!important}
@media (prefers-reduced-motion: reduce){#polen-viewport .polen-slide{animation:none!important}}`;

export const deckFrameRuntime = `(() => {
  const sizeLimits = { min: ${htmlDeckFrameSizeLimits.min}, max: ${htmlDeckFrameSizeLimits.max} };
  const maxLayers = ${htmlDeckLayerLimit};
  const maxPictureWait = 1500;
  const maxHold = 3000;
  const linkPattern = /^[A-Za-z0-9_-]{1,64}$/;
  const maxSteps = ${htmlDeckLimits.steps};
  const stage = document.getElementById("polen-stage");
  const viewport = document.getElementById("polen-viewport");
  const theme = document.getElementById("polen-theme");
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  const blocked = ${JSON.stringify(htmlDeckBlockedElements)};
  const inline = new Set(["B","I","EM","STRONG","SPAN","A","SMALL","SUP","SUB","MARK","BR","U","S","CODE","ABBR","TIME","Q","CITE"]);
  const badges = document.getElementById("polen-badges");
  const state = { width: ${htmlDeckWidth}, height: ${htmlDeckHeight}, slides: [], css: "", urls: {}, reverse: [], index: -1, step: 0, mode: "slide", editable: false, badges: false, layers: false, scale: 1, fonts: new Set(), fontsReady: Promise.resolve(), selected: null, editing: null, original: "", leaving: 0, drawing: 0, hinting: 0, under: null, strip: null, sheets: new Map(), clock: null, motion: null, held: null };
  const counting = ${videoCountingSource};
  const noCounts = { size: 0, at: () => {}, restore: () => {} };
  const send = (message) => parent.postMessage(message, "*");
  const canvasMark = "data-polen-canvas";
  const paintHere = typeof window.polenPaint === "function" ? window.polenPaint : null;
  const firstPaintWait = 12000;
  const paintWait = 4000;
  const idleWait = 5000;
  const stillPoint = 0.7;
  const art = { source: "", key: "", files: [], fonts: [], worker: null, address: "", busy: false, painted: false, broken: false, stuck: new Set(), told: new Set(), wanted: new Map(), target: null, at: -1, last: null, timer: 0, waiting: [] };

  function canvasOf(section) {
    return Array.from(section.children).find((node) => node.hasAttribute(canvasMark)) || null;
  }

  function stopArt() {
    clearTimeout(art.timer);
    if (art.worker) art.worker.terminate();
    if (art.address) URL.revokeObjectURL(art.address);
    art.worker = null;
    art.address = "";
    art.busy = false;
    art.painted = false;
  }

  function tellArt() {
    for (const done of art.waiting.splice(0)) done();
  }

  function sayArt(problem) {
    if (art.told.has(art.at)) return;
    art.told.add(art.at);
    console.error("The drawing of a scene stopped: " + problem);
  }

  function giveUpScene() {
    stopArt();
    art.stuck.add(art.at);
    sayArt("it took too long");
    tellArt();
    paintNext();
  }

  function giveUpArt() {
    stopArt();
    art.broken = true;
    sayArt("the code did not start");
    art.wanted.clear();
    tellArt();
  }

  function paints(place) {
    return !art.broken && !art.stuck.has(place.draw);
  }

  function restArt() {
    clearTimeout(art.timer);
    art.timer = setTimeout(() => (state.clock && state.clock.running ? restArt() : stopArt()), idleWait);
  }

  function warmArt() {
    if (!paintHere && art.source && !art.worker && !art.busy && !art.broken) void startArt();
  }

  async function bitmapOf(id) {
    try {
      const image = new Image();
      image.src = state.urls[id];
      await image.decode();
      return [id, await createImageBitmap(image)];
    } catch (_) {
      return null;
    }
  }

  function onArt(event) {
    clearTimeout(art.timer);
    art.busy = false;
    art.painted = true;
    const { bitmap, problem } = event.data || {};
    if (problem) sayArt(problem);
    if (bitmap instanceof ImageBitmap && art.target) {
      art.target.width = bitmap.width;
      art.target.height = bitmap.height;
      art.target.getContext("bitmaprenderer").transferFromImageBitmap(bitmap);
    }
    const section = current();
    if (art.target && section && art.target === canvasOf(section)) tellArt();
    if (art.wanted.size > 0) paintNext();
    else restArt();
  }

  async function startArt() {
    const own = art.key;
    art.busy = true;
    const code = ${JSON.stringify(`${videoDrawingWorker}(`)} + art.source + ${JSON.stringify(`,\n${videoDrawingPainter});`)};
    try {
      art.address = URL.createObjectURL(new Blob([code], { type: "text/javascript" }));
      art.worker = new Worker(art.address);
    } catch (_) {
      return giveUpArt();
    }
    const worker = art.worker;
    worker.addEventListener("message", onArt);
    worker.addEventListener("error", giveUpArt);
    const pictures = (await Promise.all(art.files.map(bitmapOf))).filter(Boolean);
    if (art.worker !== worker || art.key !== own) return;
    worker.postMessage({ fonts: art.fonts, pictures }, pictures.map((pair) => pair[1]));
    art.busy = false;
    paintNext();
    if (!art.busy) restArt();
  }

  function paintNext() {
    if (art.busy) return;
    for (const [canvas, job] of art.wanted) if (!canvas.isConnected || !paints(job)) art.wanted.delete(canvas);
    const next = art.wanted.entries().next().value;
    if (!next) return;
    if (!art.worker) return void startArt();
    art.wanted.delete(next[0]);
    art.target = next[0];
    art.at = next[1].draw;
    art.busy = true;
    clearTimeout(art.timer);
    art.timer = setTimeout(giveUpScene, art.painted ? paintWait : firstPaintWait);
    art.worker.postMessage({ job: next[1] });
  }

  function paint(section, seconds) {
    const slide = state.slides[state.index];
    const canvas = slide && slide.place ? canvasOf(section) : null;
    if (!canvas) return;
    art.last = { section, seconds };
    const scale = paintHere ? 1 : Math.max(0.05, Math.min(1, state.scale * devicePixelRatio));
    const job = Object.assign({}, slide.place, { t: seconds, width: state.width, height: state.height, scale });
    if (paintHere) return paintHere(canvas, job);
    art.wanted.set(canvas, job);
    paintNext();
  }

  function setArt(drawing, fonts) {
    const source = drawing && typeof drawing.source === "string" ? drawing.source : "";
    const files = source ? Object.keys(state.urls).filter((id) => source.includes(id)) : [];
    const key = JSON.stringify([source, files, fonts.map((font) => [font.family, font.weight, font.style])]);
    if (key === art.key) return;
    stopArt();
    Object.assign(art, { source, key, files, fonts, broken: false, stuck: new Set(), told: new Set(), wanted: new Map(), last: null });
  }

  function fit() {
    const width = state.width * (state.strip ? state.strip.length : 1);
    const scale = Math.min(innerWidth / width, innerHeight / state.height);
    if (!(scale > 0)) return;
    state.scale = scale;
    stage.style.width = width + "px";
    stage.style.height = state.height + "px";
    const left = (innerWidth - width * scale) / 2;
    const top = (innerHeight - state.height * scale) / 2;
    stage.style.transform = "translate(" + left + "px," + top + "px) scale(" + scale + ")";
    stage.classList.add("polen-fitted");
  }

  function withFiles(text) {
    return String(text).replace(/(?:polen|moss)-file:(file_[0-9a-z]{16})/g, (whole, id) => state.urls[id] || "data:,");
  }

  function withoutFiles(text) {
    let result = text;
    for (const pair of state.reverse) result = result.split(pair[0]).join("moss-file:" + pair[1]);
    return result;
  }

  function drawBadges() {
    state.drawing = 0;
    const section = current();
    const marks = [];
    if (state.badges && section) {
      for (const node of section.querySelectorAll("[data-step]")) {
        const value = parseInt(node.getAttribute("data-step"), 10);
        if (!(value >= 1 && value <= maxSteps)) continue;
        const rect = slideRect(node);
        const mark = document.createElement("span");
        mark.className = "polen-badge";
        mark.textContent = String(value);
        mark.style.left = Math.max(14, Math.min(state.width - 22, rect.x)) + "px";
        mark.style.top = Math.max(14, Math.min(state.height - 22, rect.y)) + "px";
        marks.push(mark);
      }
    }
    badges.replaceChildren(...marks);
  }

  function queueBadges() {
    if (!state.drawing) state.drawing = requestAnimationFrame(drawBadges);
  }

  async function loadFonts(fonts) {
    for (const font of fonts) {
      if (!font || typeof font.family !== "string" || !(font.data instanceof ArrayBuffer)) continue;
      const key = font.family + "|" + font.weight + "|" + font.style;
      if (state.fonts.has(key)) continue;
      state.fonts.add(key);
      try {
        const face = new FontFace(font.family, font.data, { weight: String(font.weight || "400"), style: String(font.style || "normal") });
        document.fonts.add(await face.load());
      } catch (_) {}
    }
    queueBadges();
  }

  function current() {
    return Array.from(viewport.querySelectorAll(".polen-slide:not(.polen-leaving)")).at(-1) || null;
  }

  function build(index) {
    const slide = state.slides[index];
    const section = document.createElement("section");
    section.className = "polen-slide polen-frame moss-slide moss-frame";
    section.setAttribute("data-polen-index", String(index));
    section.innerHTML = withFiles(slide && typeof slide.html === "string" ? slide.html : "");
    for (const node of section.querySelectorAll(blocked)) node.remove();
    for (const node of section.querySelectorAll("*")) {
      for (const attribute of Array.from(node.attributes)) {
        if (/^on/i.test(attribute.name)) node.removeAttribute(attribute.name);
      }
      node.removeAttribute(canvasMark);
    }
    if (slide && slide.place) {
      const canvas = document.createElement("canvas");
      canvas.setAttribute(canvasMark, "");
      section.appendChild(canvas);
    }
    return section;
  }

  function stepsOf(section) {
    let steps = 0;
    for (const node of section.querySelectorAll("[data-step]")) {
      const value = parseInt(node.getAttribute("data-step"), 10);
      if (value >= 1 && value <= maxSteps && value > steps) steps = value;
    }
    return steps;
  }

  function applyStep(section, step, play) {
    for (const node of section.querySelectorAll("[data-step]")) {
      const value = parseInt(node.getAttribute("data-step"), 10);
      if (!(value >= 1 && value <= maxSteps)) continue;
      const phase = value > step ? "future" : value === step && play ? "current" : "past";
      node.setAttribute("data-polen-step", phase);
      node.setAttribute("data-moss-step", phase);
    }
  }

  function clearSelection() {
    if (state.selected) state.selected.removeAttribute("data-polen-selected");
    state.selected = null;
  }

  function pathOf(node, section) {
    const parts = [];
    let cursor = node;
    while (cursor && cursor !== section) {
      parts.unshift(Array.prototype.indexOf.call(cursor.parentElement.children, cursor));
      cursor = cursor.parentElement;
    }
    return parts.join(".");
  }

  function nodeAt(path, section) {
    let cursor = section;
    for (const part of String(path).split(".")) {
      const index = parseInt(part, 10);
      if (!cursor || !(index >= 0)) return null;
      cursor = cursor.children[index];
    }
    return cursor && cursor !== section ? cursor : null;
  }

  function pick(target, section) {
    let node = target instanceof Element ? target : null;
    if (!node || !section.contains(node) || node === section) return null;
    const svg = node.closest("svg");
    if (svg && section.contains(svg)) node = svg;
    while (node.parentElement && node.parentElement !== section && inline.has(node.tagName)) node = node.parentElement;
    return node;
  }

  function slideRect(node) {
    const box = node.getBoundingClientRect();
    const origin = stage.getBoundingClientRect();
    return { x: (box.left - origin.left) / state.scale, y: (box.top - origin.top) / state.scale, w: box.width / state.scale, h: box.height / state.scale };
  }

  function linkOf(node) {
    const value = node.getAttribute("data-link");
    return value && linkPattern.test(value) ? value : null;
  }

  const inspectedStyles = ["display","padding-top","padding-right","padding-bottom","padding-left","border-top-left-radius","border-top-right-radius","border-bottom-right-radius","border-bottom-left-radius","border-top-width","border-right-width","border-bottom-width","border-left-width","border-top-style","border-top-color","background-color","background-image","color","font-family","font-weight","font-size","line-height","letter-spacing","gap","opacity","box-shadow"];
  const maxTokens = ${htmlDeckInspectLimits.tokens};
  const maxPieceHtml = ${htmlDeckInspectLimits.html};

  function colorTokens(node) {
    const names = [];
    for (const match of String(state.css).matchAll(/(--[A-Za-z0-9_-]{1,60})\\s*:/g)) {
      if (!names.includes(match[1])) names.push(match[1]);
      if (names.length >= maxTokens) break;
    }
    if (names.length === 0) return [];
    const probe = document.createElement("span");
    probe.style.display = "none";
    viewport.appendChild(probe);
    const computed = getComputedStyle(node);
    const tokens = [];
    for (const name of names) {
      const value = computed.getPropertyValue(name).trim();
      if (!value) continue;
      probe.style.color = "";
      probe.style.color = value;
      if (!probe.style.color) continue;
      tokens.push({ name, color: getComputedStyle(probe).color.slice(0, 80) });
    }
    probe.remove();
    return tokens;
  }

  function pieceHtml(node) {
    const copy = node.cloneNode(true);
    for (const item of [copy, ...copy.querySelectorAll("[data-polen-step],[data-moss-step],[data-polen-selected],[data-polen-editing],[data-polen-hint],[contenteditable]")]) {
      item.removeAttribute("data-polen-step");
      item.removeAttribute("data-moss-step");
      item.removeAttribute("data-polen-selected");
      item.removeAttribute("data-polen-editing");
      item.removeAttribute("data-polen-hint");
      item.removeAttribute("contenteditable");
    }
    return withoutFiles(copy.outerHTML).slice(0, maxPieceHtml);
  }

  function inspectOf(node) {
    const computed = getComputedStyle(node);
    const styles = {};
    for (const name of inspectedStyles) styles[name] = computed.getPropertyValue(name).slice(0, 300);
    return { styles, tokens: colorTokens(node), html: pieceHtml(node) };
  }

  const componentIdPattern = new RegExp(${JSON.stringify(designComponentIdPattern.source)});
  const slotPattern = new RegExp(${JSON.stringify(designComponentSlotPattern.source)});

  function copyOf(node, section) {
    const copy = node.closest("[data-component]");
    if (!copy || !section.contains(copy)) return null;
    const component = copy.getAttribute("data-component") || "";
    if (!componentIdPattern.test(component)) return null;
    const around = node.closest("[data-slot]");
    const inside = node.querySelector("[data-slot]");
    const textOf = (item) => (item.textContent || "").replace(/\\s+/g, " ").trim();
    const holder = around && copy.contains(around) ? around : inside && textOf(inside) === textOf(node) ? inside : null;
    const named = holder ? holder.getAttribute("data-slot") || "" : "";
    return { component, slot: slotPattern.test(named) ? named : null };
  }

  function select(node, section) {
    clearSelection();
    state.selected = node;
    node.setAttribute("data-polen-selected", "");
    const text = (node.innerText || node.textContent || "").replace(/\\s+/g, " ").trim();
    const tag = node.tagName.toLowerCase();
    const selector = (tag + Array.from(node.classList).slice(0, 2).map((name) => "." + name).join("")).slice(0, 80);
    send({ type: "polen:deck:select", index: state.index, path: pathOf(node, section), label: text.slice(0, 120), tag, selector, text: text.length > 0 && tag !== "svg", rect: slideRect(node), link: linkOf(node), inspect: inspectOf(node), copy: copyOf(node, section) });
  }

  function ownText(node) {
    let text = "";
    for (const child of node.childNodes) {
      if (child.nodeType === 3) text += child.nodeValue;
      else if (child.nodeType === 1 && inline.has(child.tagName)) text += child.textContent || "";
    }
    return text.replace(/\\s+/g, " ").trim();
  }

  function layersOf(section) {
    const layers = [];
    const walk = (parent, depth) => {
      for (const node of parent.children) {
        if (layers.length >= maxLayers) return;
        if (inline.has(node.tagName) || node.hasAttribute(canvasMark)) continue;
        const tag = node.tagName.toLowerCase();
        const text = ownText(node);
        const named = tag + Array.from(node.classList).slice(0, 2).map((name) => "." + name).join("");
        layers.push({ path: pathOf(node, section), depth: Math.min(depth, 50), tag: tag.slice(0, 40), label: (text || named).slice(0, 120), link: linkOf(node) });
        if (tag !== "svg") walk(node, depth + 1);
      }
    };
    walk(section, 0);
    return layers;
  }

  function sendLayers() {
    const section = current();
    if (!state.layers || !section) return;
    send({ type: "polen:deck:layers", index: state.index, layers: layersOf(section) });
  }

  function saveSection(section) {
    const html = serialize(section);
    const slide = state.slides[state.index];
    if (!slide || html === slide.html) return;
    slide.html = html;
    send({ type: "polen:deck:text", index: state.index, html });
    sendLayers();
  }

  function hint(section) {
    const targets = section.querySelectorAll("[data-link]");
    if (targets.length === 0) return;
    const token = ++state.hinting;
    for (const node of targets) node.setAttribute("data-polen-hint", "");
    setTimeout(() => {
      if (token !== state.hinting) return;
      for (const node of section.querySelectorAll("[data-polen-hint]")) node.removeAttribute("data-polen-hint");
    }, 700);
  }

  function serialize(section) {
    if (state.motion) state.motion.counts.restore();
    const copy = section.cloneNode(true);
    const canvas = canvasOf(copy);
    if (canvas) canvas.remove();
    for (const node of copy.querySelectorAll("[data-polen-step],[data-moss-step],[data-polen-selected],[data-polen-editing],[data-polen-hint],[contenteditable]")) {
      node.removeAttribute("data-polen-step");
      node.removeAttribute("data-moss-step");
      node.removeAttribute("data-polen-selected");
      node.removeAttribute("data-polen-editing");
      node.removeAttribute("data-polen-hint");
      node.removeAttribute("contenteditable");
    }
    return withoutFiles(copy.innerHTML);
  }

  function finishEditing(keep) {
    const node = state.editing;
    if (!node) return;
    state.editing = null;
    if (!keep) node.innerHTML = state.original;
    node.removeAttribute("contenteditable");
    node.removeAttribute("data-polen-editing");
    const section = current();
    if (keep && section) saveSection(section);
    queueBadges();
  }

  function startEditing(node) {
    if (!node || state.editing === node) return;
    finishEditing(true);
    if (state.motion) {
      state.motion.counts.restore();
      state.motion.counts = noCounts;
    }
    state.editing = node;
    state.original = node.innerHTML;
    node.setAttribute("data-polen-editing", "");
    node.setAttribute("contenteditable", node.children.length === 0 ? "plaintext-only" : "true");
    node.focus();
    const range = document.createRange();
    range.selectNodeContents(node);
    range.collapse(false);
    const selection = getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
  }

  const maxUnder = 20;
  const maxStrip = ${htmlDeckStripLimit};
  const sheetGap = 44;
  const barGap = 48;
  const fadeTime = 260;
  const slideTime = 380;
  const slideEase = "cubic-bezier(.22,.61,.36,1)";

  function makeLayer(index) {
    const layer = document.createElement("div");
    const section = build(index);
    const height = state.slides[index].height;
    layer.className = "polen-layer";
    layer.setAttribute("data-polen-layer", String(index));
    if (height > state.height) {
      layer.classList.add("polen-scrolls");
      section.style.setProperty("height", height + "px", "important");
    }
    layer.appendChild(section);
    return layer;
  }

  function scrollClipped(section) {
    const page = section.firstElementChild && Array.from(section.children).find((node) => node.offsetHeight >= state.height * 0.98 && node.offsetWidth >= state.width * 0.98);
    if (!page || page.scrollHeight <= page.clientHeight + 4 || getComputedStyle(page).overflowY !== "hidden") return;
    let room = 0;
    for (const node of page.querySelectorAll("*")) {
      if (node.offsetParent !== page || getComputedStyle(node).position !== "absolute") continue;
      const rect = slideRect(node);
      if (rect.h > state.height * 0.4 || rect.y + rect.h > state.height + 2 || rect.y + rect.h < state.height - barGap) continue;
      node.style.setProperty("position", "fixed", "important");
      room = Math.max(room, state.height - rect.y);
    }
    if (room > 0) page.style.setProperty("padding-bottom", room + "px", "important");
    page.setAttribute("data-polen-scrolls", "");
  }

  function seeThrough(style) {
    const opacity = Number(style.opacity);
    const alpha = /^rgba\\(.*,\\s*([\\d.]+)\\)$|\\/\\s*([\\d.]+)\\)$/.exec(style.backgroundColor);
    const painted = alpha ? Number(alpha[1] || alpha[2]) : 1;
    return painted * opacity > 0.02 && painted * opacity < 0.98;
  }

  function sheetParts(section) {
    const box = section.getBoundingClientRect();
    for (const node of section.querySelectorAll("*")) {
      if (node.childElementCount > 0 || !node.nextElementSibling || node.closest("svg")) continue;
      const style = getComputedStyle(node);
      if (style.position !== "absolute" && style.position !== "fixed") continue;
      const rect = node.getBoundingClientRect();
      if (rect.width < box.width * 0.98 || rect.height < box.height * 0.98 || !seeThrough(style)) continue;
      const after = [];
      for (let next = node.nextElementSibling; next; next = next.nextElementSibling) after.push(next);
      const sheet = after.find((item) => item.childElementCount > 0 && getComputedStyle(item).position !== "static");
      if (sheet) return { scrim: node, sheet, after };
    }
    return null;
  }

  function isSheet(index) {
    if (!state.sheets.has(index)) {
      const layer = makeLayer(index);
      layer.classList.add("polen-measuring");
      viewport.appendChild(layer);
      state.sheets.set(index, sheetParts(layer.firstElementChild) !== null);
      layer.remove();
    }
    return state.sheets.get(index);
  }

  function makeSheet(index) {
    const layer = makeLayer(index);
    const section = layer.firstElementChild;
    viewport.appendChild(layer);
    const parts = sheetParts(section);
    layer.classList.remove("polen-scrolls");
    section.style.removeProperty("height");
    layer.classList.add("polen-over");
    if (!parts) return layer;
    for (let node = parts.sheet.parentElement; node && node !== section; node = node.parentElement) {
      if (node.offsetHeight > state.height) {
        node.style.setProperty("min-height", "0", "important");
        node.style.setProperty("height", state.height + "px", "important");
      }
    }
    parts.scrim.setAttribute("data-polen-scrim", "");
    for (const node of parts.after) node.setAttribute("data-polen-sheet", "");
    const sheet = parts.sheet;
    sheet.setAttribute("data-polen-sheet", "main");
    if (sheet.offsetHeight > state.height) {
      sheet.style.setProperty("box-sizing", "border-box", "important");
      sheet.style.setProperty("max-height", state.height - sheetGap + "px", "important");
      sheet.setAttribute("data-polen-scrolls", "");
    }
    for (const node of sheet.querySelectorAll("*")) {
      if (node.clientHeight < sheet.clientHeight * 0.4 || node.clientWidth < sheet.clientWidth * 0.7) continue;
      if (node.scrollHeight <= node.clientHeight + 4 || getComputedStyle(node).overflowY !== "hidden") continue;
      node.setAttribute("data-polen-scrolls", "");
    }
    return layer;
  }

  function sheetAway(sheet) {
    const rect = slideRect(sheet);
    const narrow = rect.w < state.width * 0.98;
    if (narrow && rect.h >= state.height * 0.9 && rect.x + rect.w >= state.width - 2) return "100% 0";
    if (narrow && rect.h >= state.height * 0.9 && rect.x <= 2) return "-100% 0";
    return rect.y + rect.h >= state.height - 2 ? "0 100%" : null;
  }

  function moveSheet(layer, opening) {
    const scrim = layer.querySelector("[data-polen-scrim]");
    const sheet = layer.querySelector('[data-polen-sheet="main"]');
    const options = { duration: opening ? slideTime : fadeTime, easing: slideEase, fill: opening ? "none" : "forwards" };
    const run = (node, hidden, shown) => node.animate(opening ? [hidden, shown] : [shown, hidden], options);
    if (scrim) run(scrim, { opacity: 0 }, { opacity: getComputedStyle(scrim).opacity });
    if (!sheet) return;
    const away = sheetAway(sheet);
    if (away) run(sheet, { translate: away }, { translate: "0 0" });
    else run(sheet, { opacity: 0 }, { opacity: getComputedStyle(sheet).opacity });
  }

  function leave(layer, time) {
    layer.firstElementChild.classList.add("polen-leaving");
    layer.style.pointerEvents = "none";
    if (time > 0) setTimeout(() => layer.remove(), time);
    else layer.remove();
  }

  function showScreen(index, under, play) {
    const over = isSheet(index) ? under.find((item) => !isSheet(item)) : undefined;
    const beneath = over === undefined ? index : over;
    const layers = Array.from(viewport.children).filter((layer) => !layer.firstElementChild.classList.contains("polen-leaving"));
    const oldSheet = layers.find((layer) => layer.classList.contains("polen-over")) || null;
    const oldBase = layers.find((layer) => layer !== oldSheet) || null;
    const isAt = (layer, at) => layer !== null && layer.getAttribute("data-polen-layer") === String(at);
    const keepsBase = isAt(oldBase, beneath);
    if (!keepsBase) {
      const base = makeLayer(beneath);
      viewport.appendChild(base);
      if (!base.classList.contains("polen-scrolls")) scrollClipped(base.firstElementChild);
      const fades = play && oldBase !== null;
      if (fades) base.animate([{ opacity: 0 }, { opacity: 1 }], { duration: fadeTime, easing: "ease-out" });
      for (const layer of layers) leave(layer, fades ? fadeTime : 0);
    }
    if (over === undefined) {
      if (keepsBase && oldSheet) {
        if (play) moveSheet(oldSheet, false);
        leave(oldSheet, play ? fadeTime : 0);
      }
      return;
    }
    if (keepsBase && isAt(oldSheet, index)) return;
    const sheet = makeSheet(index);
    if (keepsBase && oldSheet) leave(oldSheet, 0);
    else if (play) moveSheet(sheet, true);
  }

  function scrollScreen(key, shift) {
    const layer = current() ? current().parentElement : null;
    const scroller = layer ? layer.querySelector("[data-polen-scrolls]") || layer : null;
    if (!scroller) return;
    const page = scroller.clientHeight * 0.85;
    const by = { ArrowDown: 60, ArrowUp: -60, PageDown: page, PageUp: -page, " ": shift ? -page : page }[key];
    if (by) scroller.scrollBy({ top: by, behavior: reduced.matches ? "auto" : "smooth" });
  }

  function readClock(value) {
    if (!value || typeof value !== "object" || !Number.isFinite(value.at)) return null;
    const running = Boolean(value.running);
    const now = Date.now();
    const passed = running && Number.isFinite(value.since) ? Math.max(0, now - value.since) : 0;
    return { at: Math.max(0, value.at) + passed, running, since: now };
  }

  function dropTransition() {
    if (state.held) return;
    state.leaving += 1;
    for (const node of viewport.querySelectorAll(".polen-leaving")) node.remove();
    for (const node of viewport.querySelectorAll(".polen-entering")) node.classList.remove("polen-entering");
    viewport.removeAttribute("data-polen-transition");
    viewport.removeAttribute("data-polen-direction");
  }

  const recorded = Boolean(window.__polenVideo);
  const secondsIn = (value) => (Number(value) > 0 ? Number(value) : 0);

  function clipsOf(section) {
    return Array.from(section.querySelectorAll("video"));
  }

  function whenLoaded(clip, readyState, event) {
    if (clip.readyState >= readyState || clip.error) return Promise.resolve();
    return new Promise((resolve) => {
      clip.addEventListener(event, resolve, { once: true });
      clip.addEventListener("error", resolve, { once: true });
    });
  }

  function placeClip(clip, seconds, running) {
    if (!(clip.duration > 0)) return;
    const local = seconds - secondsIn(clip.dataset.delay);
    const last = Math.max(0, clip.duration - 0.05);
    const target = Math.min(last, Math.max(0, local) + secondsIn(clip.dataset.from));
    if (Math.abs(clip.currentTime - target) > (running ? 0.25 : 0.01)) clip.currentTime = target;
    if (!running || local < 0 || target >= last) clip.pause();
    else if (clip.paused) clip.play().catch(() => {});
  }

  function readyClips(section) {
    const clips = clipsOf(section);
    for (const clip of clips) {
      clip.muted = true;
      clip.playsInline = true;
      clip.controls = false;
      clip.preload = "auto";
    }
    return clips;
  }

  function stillClips(section, seconds) {
    for (const clip of readyClips(section)) {
      whenLoaded(clip, 1, "loadedmetadata").then(() => {
        if (clip.isConnected && !(state.motion && state.motion.section === section && state.clock && state.clock.running)) placeClip(clip, seconds, false);
      });
    }
  }

  function motionOf(section) {
    const animations = section.getAnimations({ subtree: true }).filter((animation) => !/^polen-/.test(animation.animationName || ""));
    const drawings = Array.from(section.querySelectorAll("svg")).filter((node) => !node.ownerSVGElement);
    return { section, animations, drawings, counts: counting(section), clips: readyClips(section), draws: canvasOf(section) !== null, started: 0, frame: 0 };
  }

  function countOn(motion) {
    if (state.motion !== motion || !state.clock || !state.clock.running) return;
    const passed = performance.now() - motion.started;
    motion.counts.at(passed);
    if (!recorded) for (const clip of motion.clips) placeClip(clip, passed / 1000, true);
    if (motion.draws) paint(motion.section, passed / 1000);
    motion.frame = requestAnimationFrame(() => countOn(motion));
  }

  function holdAt(section, milliseconds) {
    const motion = motionOf(section);
    for (const animation of motion.animations) {
      animation.pause();
      animation.currentTime = milliseconds;
    }
    for (const drawing of motion.drawings) {
      drawing.setCurrentTime(milliseconds / 1000);
      drawing.pauseAnimations();
    }
    motion.counts.at(milliseconds);
    stillClips(section, milliseconds / 1000);
    if (motion.draws) paint(section, milliseconds / 1000);
  }

  function showStrip(index) {
    Object.assign(state, { held: null, index, mode: "slide", editable: false, badges: false, layers: false, clock: null, motion: null, under: null });
    document.documentElement.classList.remove("polen-still", "polen-editable", "polen-present");
    fit();
    const cells = state.strip.map((_, at) => {
      const cell = document.createElement("div");
      cell.className = "polen-layer";
      cell.style.cssText = "right:auto;left:" + at * state.width + "px;width:" + state.width + "px";
      cell.appendChild(build(index));
      return cell;
    });
    viewport.replaceChildren(...cells);
    cells.forEach((cell, at) => {
      const section = cell.firstElementChild;
      applyStep(section, stepsOf(section), true);
      holdAt(section, state.strip[at] * 1000);
    });
    send({ type: "polen:deck:shown", index });
  }

  function keepTime(section) {
    const clock = state.clock;
    if (clock && clock.running) warmArt();
    if (state.motion) cancelAnimationFrame(state.motion.frame);
    if (!clock) {
      state.motion = null;
      const place = state.slides[state.index] && state.slides[state.index].place;
      if (place) paint(section, place.seconds * stillPoint);
      return;
    }
    if (!clock.running) dropTransition();
    if (!state.motion || state.motion.section !== section) state.motion = motionOf(section);
    const motion = state.motion;
    for (const animation of motion.animations) {
      const end = animation.effect ? Number(animation.effect.getComputedTiming().endTime) : 0;
      animation.pause();
      animation.currentTime = clock.at;
      if (clock.running && clock.at < end) animation.play();
    }
    for (const drawing of motion.drawings) {
      drawing.setCurrentTime(clock.at / 1000);
      if (clock.running) drawing.unpauseAnimations();
      else drawing.pauseAnimations();
    }
    motion.started = performance.now() - clock.at;
    if (recorded) for (const clip of motion.clips) clip.dataset.start = String(motion.started / 1000 + secondsIn(clip.dataset.delay));
    else if (!clock.running) stillClips(section, clock.at / 1000);
    if (motion.draws && !paintHere) paint(section, clock.at / 1000);
    if (state.editing) return;
    motion.counts.at(clock.at);
    if (!clock.running || (motion.counts.size === 0 && !motion.draws && (recorded || motion.clips.length === 0))) return;
    motion.frame = requestAnimationFrame(() => countOn(motion));
  }

  function heldOr(section) {
    const held = state.held;
    if (!held) return section;
    state.held = null;
    if (section) section.remove();
    held.classList.remove("polen-leaving");
    return held;
  }

  function takesTime(section, place) {
    return section.querySelector("img,video") !== null || (canvasOf(section) !== null && place !== null && paints(place));
  }

  function enter(previous, next, transition) {
    const token = ++state.leaving;
    if (!previous || !transition || typeof transition.name !== "string") {
      viewport.removeAttribute("data-polen-transition");
      viewport.replaceChildren(next);
      return;
    }
    previous.classList.add("polen-leaving");
    next.classList.add("polen-entering");
    viewport.setAttribute("data-polen-transition", transition.name);
    viewport.setAttribute("data-polen-direction", transition.direction === "backward" ? "backward" : "forward");
    if (next.parentNode !== viewport) viewport.appendChild(next);
    setTimeout(() => {
      if (token !== state.leaving) return;
      for (const node of viewport.querySelectorAll(".polen-leaving")) node.remove();
      next.classList.remove("polen-entering");
      viewport.removeAttribute("data-polen-transition");
      viewport.removeAttribute("data-polen-direction");
    }, 520);
  }

  function hold(previous, next, index, transition) {
    state.leaving += 1;
    viewport.removeAttribute("data-polen-transition");
    previous.classList.add("polen-leaving");
    next.classList.add("polen-waiting");
    viewport.replaceChildren(previous, next);
    state.held = previous;
    const { ready } = whenReady(next, index);
    const enough = new Promise((resolve) => setTimeout(resolve, maxHold));
    Promise.race([ready, enough]).then(() => {
      if (state.held !== previous || next.parentNode !== viewport) return;
      state.held = null;
      next.classList.remove("polen-waiting");
      enter(previous, next, state.clock && state.clock.running ? transition : null);
    });
  }

  function whenReady(section, index) {
    const pictures = Array.from(section.querySelectorAll("img"), (image) => image.decode().catch(() => {}));
    const draws = canvasOf(section) !== null && !paintHere && paints(state.slides[index].place);
    const clips = clipsOf(section).map((clip) => whenLoaded(clip, 2, "loadeddata"));
    const drawing = draws ? new Promise((resolve) => art.waiting.push(resolve)) : null;
    return { draws, ready: Promise.all([...pictures, ...clips, state.fontsReady, drawing]) };
  }

  function show(message) {
    if (state.slides.length === 0) return;
    const strip = Array.isArray(message.strip) ? message.strip.filter((time) => Number.isFinite(time) && time >= 0).slice(0, maxStrip) : [];
    if (strip.length > 0) {
      state.strip = strip;
      return showStrip(Math.max(0, Math.min(state.slides.length - 1, message.index | 0)));
    }
    if (state.strip) {
      state.strip = null;
      state.index = -1;
      fit();
    }
    state.clock = readClock(message.clock);
    state.under = Array.isArray(message.under) && message.mode === "present"
      ? message.under.filter((item) => Number.isInteger(item) && item >= 0 && item < state.slides.length).slice(0, maxUnder)
      : null;
    const index = Math.max(0, Math.min(state.slides.length - 1, message.index | 0));
    const play = state.clock !== null || (Boolean(message.play) && !reduced.matches);
    state.mode = message.mode === "present" ? "present" : "slide";
    state.editable = Boolean(message.editable) && state.mode === "slide";
    state.badges = Boolean(message.badges) && state.mode === "slide";
    state.layers = Boolean(message.layers) && state.mode === "slide";
    document.documentElement.classList.toggle("polen-still", !play);
    document.documentElement.classList.toggle("polen-editable", state.editable);
    document.documentElement.classList.toggle("polen-present", state.mode === "present");
    if (state.under) {
      finishEditing(true);
      clearSelection();
      showScreen(index, state.under, play && Boolean(message.transition));
      state.index = index;
    } else if (index !== state.index) {
      finishEditing(true);
      clearSelection();
      const next = build(index);
      const previous = heldOr(current());
      const holds = previous !== null && state.clock !== null && !paintHere && !recorded && takesTime(next, state.slides[index].place);
      if (holds) hold(previous, next, index, message.transition);
      else enter(previous, next, play ? message.transition : null);
      state.index = index;
    }
    const section = current();
    if (!section) return;
    state.step = Math.max(0, Math.min(stepsOf(section), message.step | 0));
    applyStep(section, state.step, play);
    keepTime(section);
    queueBadges();
    send({ type: "polen:deck:shown", index });
    sendLayers();
    tellPainted(section, index);
  }

  function tellPainted(section, index) {
    if (state.painted === section) return;
    state.painted = section;
    const { draws, ready } = whenReady(section, index);
    const enough = new Promise((resolve) => setTimeout(resolve, draws ? firstPaintWait : maxPictureWait));
    Promise.race([ready, enough]).then(() =>
      requestAnimationFrame(() =>
        requestAnimationFrame(() => {
          if (state.painted === section) send({ type: "polen:deck:painted", index });
        }),
      ),
    );
  }

  function replay() {
    if (state.index < 0) return;
    const index = state.index;
    finishEditing(true);
    state.index = -1;
    show({ index, step: 0, play: true, mode: state.mode, editable: state.editable, badges: false, transition: null });
  }

  function render(message) {
    finishEditing(true);
    for (const pair of state.reverse) URL.revokeObjectURL(pair[0]);
    state.urls = {};
    state.reverse = [];
    const images = message.images && typeof message.images === "object" ? message.images : {};
    for (const id of Object.keys(images)) {
      if (!/^file_[0-9a-z]{16}$/.test(id) || !(images[id] instanceof Blob)) continue;
      const url = URL.createObjectURL(images[id]);
      state.urls[id] = url;
      state.reverse.push([url, id]);
    }
    const size = message.size && typeof message.size === "object" ? message.size : null;
    const clamp = (value, fallback) => (Number.isInteger(value) ? Math.max(sizeLimits.min, Math.min(sizeLimits.max, value)) : fallback);
    state.width = clamp(size && size.width, ${htmlDeckWidth});
    state.height = clamp(size && size.height, ${htmlDeckHeight});
    fit();
    state.css = typeof message.css === "string" ? message.css : "";
    const places = message.drawing && Array.isArray(message.drawing.places) ? message.drawing.places : [];
    state.slides = Array.isArray(message.slides) ? message.slides.map((slide, at) => ({ html: slide && typeof slide.html === "string" ? slide.html : "", height: clamp(slide && slide.height, 0), place: places[at] || null })) : [];
    setArt(message.drawing, Array.isArray(message.fonts) ? message.fonts : []);
    state.sheets.clear();
    if (state.under) {
      state.held = null;
      viewport.replaceChildren();
    }
    theme.textContent = withFiles(state.css);
    state.fontsReady = Promise.all([state.fontsReady, loadFonts(Array.isArray(message.fonts) ? message.fonts : [])]);
    const index = state.index;
    state.index = -1;
    if (index >= 0) show({ index, step: state.step, play: false, mode: state.mode, editable: state.editable, badges: state.badges, transition: null, under: state.under, clock: state.clock, strip: state.strip });
  }

  function modern(data) {
    if (!data || typeof data !== "object" || typeof data.type !== "string" || data.type.indexOf("moss:") !== 0) return data;
    var copy = Object.assign({}, data);
    copy.type = "polen:" + data.type.slice(5);
    return copy;
  }
  addEventListener("message", (event) => {
    if (event.source !== parent) return;
    const message = modern(event.data);
    if (!message || typeof message.type !== "string") return;
    if (message.type === "polen:deck:render") render(message);
    else if (message.type === "polen:deck:show") show(message);
    else if (message.type === "polen:deck:edit") {
      const section = current();
      const node = section && state.editable ? nodeAt(message.path, section) : null;
      if (node) {
        select(node, section);
        startEditing(node);
      }
    } else if (message.type === "polen:deck:pick") {
      const section = current();
      const node = section && state.editable ? nodeAt(message.path, section) : null;
      if (node) {
        finishEditing(true);
        select(node, section);
      }
    } else if (message.type === "polen:deck:link") {
      const section = current();
      const node = section && state.editable ? nodeAt(message.path, section) : null;
      const target = message.target === null ? null : String(message.target);
      if (node && (target === null || linkPattern.test(target))) {
        finishEditing(true);
        if (target === null) node.removeAttribute("data-link");
        else node.setAttribute("data-link", target);
        saveSection(section);
        select(node, section);
      }
    } else if (message.type === "polen:deck:clear") {
      finishEditing(true);
      clearSelection();
    } else if (message.type === "polen:deck:replay") replay();
    else if (message.type === "polen:deck:probe") probe(Number(message.x), Number(message.y));
  });

  function probe(x, y) {
    const section = current();
    if (!section || !Number.isFinite(x) || !Number.isFinite(y)) return;
    const origin = stage.getBoundingClientRect();
    const hit = document.elementFromPoint(origin.left + x * state.scale, origin.top + y * state.scale);
    const node = hit && section.contains(hit) ? pick(hit, section) : null;
    send({ type: "polen:deck:probed", index: state.index, rect: node ? slideRect(node) : null, piece: node ? probedPiece(node, section) : null });
  }

  const lastProbed = { node: null, piece: null };
  const maxProbedNodes = 200;

  function probedPiece(node, section) {
    if (lastProbed.node === node && lastProbed.piece) return lastProbed.piece;
    const tag = node.tagName.toLowerCase();
    const label = (node.innerText || node.textContent || "").replace(/\\s+/g, " ").trim().slice(0, 120);
    const selector = (tag + Array.from(node.classList).slice(0, 2).map((name) => "." + name).join("")).slice(0, 80);
    const html = node.getElementsByTagName("*").length > maxProbedNodes ? pieceHtml(node.cloneNode(false)) : pieceHtml(node);
    const piece = { path: pathOf(node, section), selector, label, html: html.slice(0, ${htmlDeckProbeHtml}) };
    lastProbed.node = node;
    lastProbed.piece = piece;
    return piece;
  }

  document.addEventListener("load", queueBadges, true);

  document.addEventListener("click", (event) => {
    const target = event.target instanceof Element ? event.target : null;
    if (target && target.closest("a,area")) event.preventDefault();
    if (state.mode === "present") {
      const section = current();
      const linked = target && section ? target.closest("[data-link]") : null;
      const link = linked && section.contains(linked) ? linkOf(linked) : null;
      if (!link && state.under && target && target.closest("[data-polen-scrim]")) {
        send({ type: "polen:deck:close" });
        return;
      }
      if (!link && section) hint(section);
      send({ type: "polen:deck:click", link });
      return;
    }
    if (!state.editable) return;
    const section = current();
    if (!section) return;
    if (state.editing && target && state.editing.contains(target)) return;
    finishEditing(true);
    const node = target ? pick(target, section) : null;
    if (!node) {
      clearSelection();
      send({ type: "polen:deck:deselect" });
      return;
    }
    select(node, section);
  }, true);

  document.addEventListener("dblclick", (event) => {
    if (!state.editable) return;
    const section = current();
    const node = section && event.target instanceof Element ? pick(event.target, section) : null;
    if (node && (node.textContent || "").trim() && node.tagName.toLowerCase() !== "svg") {
      select(node, section);
      startEditing(node);
    }
  }, true);

  const hover = { node: null };

  function hoverOn(node) {
    if (node === hover.node) return;
    hover.node = node;
    send({ type: "polen:deck:hover", index: state.index, rect: node ? slideRect(node) : null });
  }

  document.addEventListener("pointermove", (event) => {
    if (!state.editable || !state.selected || state.editing) return hoverOn(null);
    const section = current();
    const node = section && event.target instanceof Element ? pick(event.target, section) : null;
    hoverOn(node && node !== state.selected ? node : null);
  }, true);

  document.documentElement.addEventListener("pointerleave", () => hoverOn(null));

  document.addEventListener("focusout", (event) => {
    if (state.editing && event.target === state.editing) finishEditing(true);
  });

  document.addEventListener("submit", (event) => event.preventDefault(), true);

  document.addEventListener("keydown", (event) => {
    if (state.editing) {
      if (event.key === "Escape") {
        event.preventDefault();
        finishEditing(false);
      } else if (event.key === "Enter" && !event.shiftKey) {
        event.preventDefault();
        finishEditing(true);
      }
      return;
    }
    if (event.key === " " || event.key.startsWith("Arrow") || event.key === "PageDown" || event.key === "PageUp") event.preventDefault();
    if (state.under) scrollScreen(event.key, event.shiftKey);
    send({ type: "polen:deck:key", key: event.key.slice(0, 40), shift: event.shiftKey, meta: event.metaKey || event.ctrlKey });
  });

  addEventListener("wheel", (event) => {
    if (event.ctrlKey || event.metaKey) event.preventDefault();
    const origin = stage.getBoundingClientRect();
    send({ type: "polen:deck:wheel", deltaX: event.deltaX, deltaY: event.deltaY, zoom: event.ctrlKey || event.metaKey, pinch: event.ctrlKey && !event.metaKey, x: (event.clientX - origin.left) / state.scale, y: (event.clientY - origin.top) / state.scale });
  }, { passive: false });

  addEventListener("resize", () => {
    fit();
    if (art.last && !state.strip && !paintHere && art.last.section === current()) paint(art.last.section, art.last.seconds);
  });
  fit();
  send({ type: "polen:deck:ready" });
})();`;

export const deckFrameRuntimeHash = createHash("sha256").update(deckFrameRuntime).digest("base64");

export const deckFrameCacheControl = "private, max-age=300";

export function deckFramePolicy(runtimeHash: string = deckFrameRuntimeHash): string {
  return [
    "default-src 'none'",
    `script-src 'sha256-${runtimeHash}'`,
    "style-src 'unsafe-inline'",
    "img-src data: blob:",
    "font-src data: blob:",
    "media-src data: blob:",
    "worker-src blob:",
    "connect-src 'none'",
    "frame-src 'none'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'self'",
    "sandbox allow-scripts",
  ].join("; ");
}

export function deckFrameDocument(
  options: { title: string; attributes?: string; head?: string; end?: string } = { title: `${brand.name} slides` },
): string {
  const { title, attributes = "", head = "", end = "" } = options;
  return `<!doctype html>
<html lang="en"${attributes}>
<head>
<meta charset="utf-8">
<title>${title}</title>
<style>${frameStyle}</style>${head}
<style id="polen-theme"></style>
</head>
<body>
<div id="polen-stage"><div id="polen-viewport"></div><div id="polen-badges"></div></div>
<script>${deckFrameRuntime}</script>${end}
</body>
</html>`;
}

const deckFrameHtml = deckFrameDocument();

export function deckFramePage(): Response {
  return new Response(deckFrameHtml, {
    headers: {
      "content-type": "text/html; charset=utf-8",
      "content-security-policy": deckFramePolicy(),
      "cache-control": deckFrameCacheControl,
      "x-content-type-options": "nosniff",
      "referrer-policy": "no-referrer",
    },
  });
}

export function deckFrameRoutes(): Hono {
  const app = new Hono();
  app.get("/", () => deckFramePage());
  return app;
}
