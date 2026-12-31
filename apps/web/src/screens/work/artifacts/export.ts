import { createElement } from "react";
import ReactMarkdown, { defaultUrlTransform } from "react-markdown";
import remarkGfm from "remark-gfm";

const exportStyle = `:root{color-scheme:light dark}body{margin:0;background:#fcfcfb;color:#16191a;font:15px/1.65 system-ui,-apple-system,"Segoe UI",sans-serif}main{max-width:720px;margin:0 auto;padding:48px 24px}h1,h2,h3{line-height:1.25;letter-spacing:-.01em}a{color:#2e6a47}pre{background:#f0f2f0;border-radius:10px;padding:12px 14px;overflow:auto;font:13px/1.6 ui-monospace,monospace}code{font-family:ui-monospace,monospace}table{border-collapse:collapse;width:100%}th,td{text-align:left;padding:6px 10px;border-bottom:1px solid #dfe3df}blockquote{margin:0;padding-left:14px;border-left:3px solid #dfe3df;color:#5b6361}@media (prefers-color-scheme:dark){body{background:#171b19;color:#e7ece9}pre{background:#1c211f}th,td{border-color:#2a302d}a{color:#5fae7e}}`;

function escapeHtml(text: string): string {
  return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
}

const rasterDataImage = /^data:image\/(png|jpeg|gif|webp);base64,[a-z0-9+/=]+$/i;

export function exportUrlTransform(url: string, key: string): string {
  if (key === "src") return rasterDataImage.test(url) ? url : "";
  return defaultUrlTransform(url);
}

export async function markdownDocument(title: string, markdown: string): Promise<string> {
  const { renderToStaticMarkup } = await import("react-dom/server");
  const body = renderToStaticMarkup(
    createElement(ReactMarkdown, { remarkPlugins: [remarkGfm], urlTransform: exportUrlTransform }, markdown),
  );
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
<style>${exportStyle}</style>
</head>
<body><main>${body}</main></body>
</html>`;
}

export function saveFile(name: string, content: string, type: string): void {
  saveBlob(name, new Blob([content], { type }));
}

export function saveBlob(name: string, blob: Blob): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function printHtml(html: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const frame = document.createElement("iframe");
    frame.setAttribute("sandbox", "allow-modals allow-same-origin");
    frame.setAttribute("aria-hidden", "true");
    frame.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden";
    const done = () => setTimeout(() => frame.remove(), 1000);
    const printLoaded = async () => {
      const view = frame.contentWindow;
      if (!view) {
        frame.remove();
        reject(new Error("The print frame did not open."));
        return;
      }
      await view.document.fonts.ready.catch(() => undefined);
      view.addEventListener("afterprint", done, { once: true });
      view.focus();
      view.print();
      resolve();
    };
    frame.addEventListener("load", () => void printLoaded(), { once: true });
    frame.srcdoc = html;
    document.body.appendChild(frame);
  });
}
