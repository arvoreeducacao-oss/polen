export function driveFrameLinksScript(): string {
  return `(() => {
  const open = window.open;
  Object.defineProperty(window, "open", {
    value: function (url, target, features) {
      return open.call(window, url, target, features ? features + ",noopener,noreferrer" : "noopener,noreferrer");
    },
    writable: false,
    configurable: false,
    enumerable: true,
  });
  const sameWindow = new Set(["_self", "_parent", "_top"]);
  const closeOpener = (event) => {
    const link = event.target instanceof Element ? event.target.closest("a[target], area[target]") : null;
    if (!link || sameWindow.has(link.getAttribute("target").toLowerCase())) return;
    link.setAttribute("rel", "noopener noreferrer");
  };
  document.addEventListener("click", closeOpener, true);
  document.addEventListener("auxclick", closeOpener, true);
})();`;
}

export function withFrameLinks(script: string): string {
  return `${driveFrameLinksScript()};\n${script}`;
}
