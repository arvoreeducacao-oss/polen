import { Hono } from "hono";
import { liveViewLimits, type LiveViewTable } from "@polen/shared";
import { brand } from "@polen/shared/brand";
import { escapeHtml, inlineScript, jsonForScript } from "../artifacts/preview.ts";

const lightVariables = {
  "--bg": "#f4f4f2",
  "--surface": "#fefefc",
  "--text": "#1f1d18",
  "--muted": "#66635b",
  "--faint": "#75726a",
  "--line": "#ecebe6",
  "--accent": "#ffc21a",
  "--accent-ink": "#1f1d18",
  "--accent-soft": "#fff3cc",
  "--accent-text": "#805800",
  "--good": "#0b6b60",
  "--good-soft": "#e2f5f2",
  "--bad": "#b4381e",
  "--bad-soft": "#fdede8",
};

const darkVariables = {
  "--bg": "#121210",
  "--surface": "#1c1b18",
  "--text": "#f2f0e9",
  "--muted": "#a8a49a",
  "--faint": "#8c887e",
  "--line": "#2a2823",
  "--accent": "#ffc21a",
  "--accent-ink": "#1f1d18",
  "--accent-soft": "rgba(255, 194, 26, 0.16)",
  "--accent-text": "#ffd15c",
  "--good": "#8ed8cd",
  "--good-soft": "rgba(14, 147, 132, 0.24)",
  "--bad": "#f3a08c",
  "--bad-soft": "rgba(224, 88, 58, 0.22)",
};

export const liveViewThemeVariables = Object.keys(lightVariables);

function declarations(variables: Record<string, string>): string {
  return Object.entries(variables)
    .map(([name, value]) => `${name}:${value}`)
    .join(";");
}

export const liveViewBaseCss = `:root{${declarations(lightVariables)};--font:Figtree,system-ui,-apple-system,"Segoe UI",sans-serif;color-scheme:light}
:root[data-theme="dark"]{${declarations(darkVariables)};color-scheme:dark}
*,*::before,*::after{box-sizing:border-box}
html,body{margin:0;padding:0;background:transparent;overflow-x:hidden}
body{color:var(--text);font:14px/1.5 var(--font);-webkit-font-smoothing:antialiased;text-rendering:optimizeLegibility}
#polen-live{padding:1px 0}
h3{margin:0 0 10px;font-size:16px;font-weight:700;line-height:1.3}
h4{margin:0 0 6px;font-size:14px;font-weight:700}
p{margin:0 0 8px}
.muted{color:var(--muted)}
.faint{color:var(--faint)}
.row{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.seg{display:inline-flex;padding:3px;border-radius:999px;background:var(--bg);gap:2px;max-width:100%;overflow-x:auto}
.seg button{all:unset;box-sizing:border-box;cursor:pointer;height:28px;padding:0 12px;border-radius:999px;display:inline-flex;align-items:center;font:600 13px/1 var(--font);color:var(--muted);white-space:nowrap}
.seg button[aria-pressed="true"]{background:var(--surface);color:var(--text);box-shadow:0 0 0 1px var(--line),0 1px 2px rgba(31,29,24,.06)}
.kpis{display:flex;flex-wrap:wrap;gap:8px;margin:12px 0}
.kpi{flex:1 1 140px;padding:10px 12px;border-radius:14px;background:var(--bg);min-width:0}
.kpi .k{font-size:12.5px;color:var(--muted);font-weight:600}
.kpi .v{font-size:22px;font-weight:750;letter-spacing:-.02em;font-variant-numeric:tabular-nums;line-height:1.25}
.kpi .d{font-size:12.5px;color:var(--muted)}
.btn{all:unset;box-sizing:border-box;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;gap:6px;height:34px;padding:0 14px;border-radius:999px;font:600 13.5px/1 var(--font);color:var(--text);background:var(--surface);box-shadow:0 0 0 1px var(--line);white-space:nowrap}
.btn:hover{background:var(--bg)}
.btn.primary{background:var(--accent);color:var(--accent-ink);box-shadow:none}
.btn.primary:hover{filter:brightness(.97)}
.btn:disabled,.btn[aria-disabled="true"]{opacity:.5;cursor:default}
.seg button:focus-visible,.btn:focus-visible,input:focus-visible,select:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
.chip{display:inline-flex;align-items:center;gap:6px;height:28px;padding:0 10px;border-radius:999px;box-shadow:0 0 0 1px var(--line);font-size:13px;font-weight:600}
table{width:100%;border-collapse:separate;border-spacing:0;font-size:14px;font-variant-numeric:tabular-nums;border-radius:14px;box-shadow:0 0 0 1px var(--line);overflow:hidden}
th{font-size:12.5px;color:var(--muted);font-weight:650;text-align:left;background:var(--bg);padding:8px 12px}
td{padding:10px 12px;border-top:1px solid var(--line)}
input[type=range]{width:100%;accent-color:var(--text)}
input[type=checkbox],input[type=radio]{accent-color:var(--text);width:16px;height:16px}
select{font:inherit;color:inherit;background:var(--surface);border:0;box-shadow:0 0 0 1px var(--line);border-radius:999px;height:32px;padding:0 10px}
svg text{font-family:var(--font)}`;

export const liveViewFrameRuntime = `(() => {
  const root = document.getElementById("polen-live");
  const maxLabel = ${liveViewLimits.label};
  const maxAsk = ${liveViewLimits.askChars};
  const variablePattern = /^--[a-z0-9-]{1,40}$/;
  let phase = "waiting";
  let failure = null;
  let lastHeight = -1;
  const send = (message) => parent.postMessage(message, "*");
  const measure = () => Math.ceil(root.getBoundingClientRect().bottom + window.scrollY);
  const report = () => {
    if (phase !== "running") return;
    const height = measure();
    if (Math.abs(height - lastHeight) < 1) return;
    lastHeight = height;
    send({ type: "polen:live:size", height });
  };
  const noteFailure = (message) => {
    if (phase === "starting" && failure === null) failure = String(message || "Script error").slice(0, 2000);
  };
  window.addEventListener("error", (event) => noteFailure(event.error && event.error.message ? event.error.message : event.message));
  window.addEventListener("unhandledrejection", (event) => noteFailure(event.reason && event.reason.message ? event.reason.message : event.reason));
  const plain = (value) => {
    try {
      const copy = JSON.parse(JSON.stringify(value));
      return copy && typeof copy === "object" && !Array.isArray(copy) ? copy : null;
    } catch (_) {
      return null;
    }
  };
  const polen = {
    table: null,
    theme: "light",
    setState(label, state) {
      if (typeof label !== "string" || !label.trim()) return;
      send({ type: "polen:live:state", label: label.trim().slice(0, maxLabel), state: state === undefined ? null : plain(state) });
    },
    ask(text) {
      if (typeof text !== "string" || !text.trim()) return;
      if (navigator.userActivation && !navigator.userActivation.isActive) return;
      send({ type: "polen:live:ask", text: text.trim().slice(0, maxAsk) });
    },
  };
  Object.defineProperty(window, "polen", { value: polen, writable: false, configurable: false, enumerable: true });
  const applyTheme = (theme, variables) => {
    const element = document.documentElement;
    const dark = theme === "dark";
    element.dataset.theme = dark ? "dark" : "light";
    polen.theme = dark ? "dark" : "light";
    if (!variables || typeof variables !== "object") return;
    for (const [name, value] of Object.entries(variables)) {
      if (variablePattern.test(name) && typeof value === "string" && value.length <= 200) element.style.setProperty(name, value);
    }
  };
  const loadFonts = async (fonts) => {
    if (!Array.isArray(fonts)) return;
    await Promise.all(fonts.map(async (font) => {
      try {
        const face = new FontFace(String(font.family), font.data, { weight: String(font.weight || "400"), style: font.style === "italic" ? "italic" : "normal" });
        await face.load();
        document.fonts.add(face);
      } catch (_) {}
    }));
  };
  const runScripts = () => {
    for (const old of Array.from(root.querySelectorAll("script"))) {
      const type = (old.getAttribute("type") || "").trim().toLowerCase();
      if (type && type !== "text/javascript" && type !== "application/javascript" && type !== "module") continue;
      const next = document.createElement("script");
      if (type === "module") next.type = "module";
      next.textContent = old.textContent;
      old.replaceWith(next);
    }
  };
  const render = async (data) => {
    applyTheme(data.theme, data.variables);
    if (typeof data.locale === "string") document.documentElement.lang = data.locale.slice(0, 20);
    polen.table = data.table && typeof data.table === "object" ? Object.freeze(plain(data.table)) : null;
    await loadFonts(data.fonts);
    phase = "starting";
    root.innerHTML = typeof data.html === "string" ? data.html : "";
    runScripts();
    document.dispatchEvent(new Event("DOMContentLoaded", { bubbles: true }));
    window.dispatchEvent(new Event("load"));
    setTimeout(() => {
      if (failure !== null) {
        phase = "failed";
        send({ type: "polen:live:error", message: failure });
        return;
      }
      phase = "running";
      lastHeight = measure();
      send({ type: "polen:live:ready", height: lastHeight });
    }, 60);
  };
  function modern(data) {
    if (!data || typeof data !== "object" || typeof data.type !== "string" || data.type.indexOf("moss:") !== 0) return data;
    var copy = Object.assign({}, data);
    copy.type = "polen:" + data.type.slice(5);
    return copy;
  }
  window.addEventListener("message", (event) => {
    if (event.source !== parent) return;
    const data = modern(event.data);
    if (!data || typeof data !== "object") return;
    if (data.type === "polen:live:theme") {
      applyTheme(data.theme, data.variables);
      return;
    }
    if (data.type !== "polen:live:render" || phase !== "waiting") return;
    phase = "rendering";
    void render(data);
  });
  if (typeof ResizeObserver === "function") {
    const observer = new ResizeObserver(report);
    observer.observe(root);
    observer.observe(document.body);
  }
  window.addEventListener("resize", report);
  send({ type: "polen:live:loaded" });
})();`;

export function liveViewFramePolicy(): string {
  return [
    "default-src 'none'",
    "script-src 'unsafe-inline' 'unsafe-eval'",
    "style-src 'unsafe-inline'",
    "img-src data: blob:",
    "font-src data: blob:",
    "media-src data: blob:",
    "connect-src 'none'",
    "frame-src 'none'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'self'",
    "sandbox allow-scripts",
  ].join("; ");
}

export function liveViewFramePage(): Response {
  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${brand.name} live view</title>
<style>${liveViewBaseCss}</style>
</head>
<body>
<div id="polen-live"></div>
<script>${liveViewFrameRuntime}</script>
</body>
</html>`;
  return new Response(html, {
    headers: {
      "content-type": "text/html; charset=utf-8",
      "content-security-policy": liveViewFramePolicy(),
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
      "referrer-policy": "no-referrer",
    },
  });
}

export function liveViewFrameRoutes(): Hono {
  const app = new Hono();
  app.get("/", () => liveViewFramePage());
  return app;
}

const pageBridgeName = "__polenLiveView";

export function liveViewPageHtml(input: {
  title: string;
  html: string;
  table: LiveViewTable | null;
  locale: string;
}): string {
  const bridge = `window.${pageBridgeName} = { table: ${jsonForScript(input.table)}, theme: matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light", setState: function(){}, ask: function(){} };
if (window.${pageBridgeName}.theme === "dark") document.documentElement.dataset.theme = "dark";`;
  const body = input.html.replace(/\b(?:window\.)?polen(?=\s*(?:\.|\?\.|\[))/g, pageBridgeName);
  return `<!doctype html>
<html lang="${escapeHtml(input.locale)}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(input.title)}</title>
<style>${liveViewBaseCss}
body{padding:20px;background:var(--surface)}</style>
<script>${inlineScript(bridge)}</script>
</head>
<body>
<div id="polen-live">
${body}
</div>
</body>
</html>`;
}
