(() => {
  const ownFace = "#me";

  function insideOwnFace(target) {
    return Boolean(target && typeof target.closest === "function" && target.closest(ownFace));
  }

  window.addEventListener(
    "click",
    (event) => {
      if (!insideOwnFace(event.target)) return;
      event.preventDefault();
      event.stopImmediatePropagation();
    },
    true,
  );

  function nameOnly(face) {
    const name = face.textContent.trim();
    if (face.title !== name) face.title = name;
  }

  function quiet() {
    const face = document.querySelector(ownFace);
    if (!face) return;
    face.tabIndex = -1;
    face.style.cursor = "default";
    nameOnly(face);
    new MutationObserver(() => nameOnly(face)).observe(face, {
      attributes: true,
      attributeFilter: ["title"],
      childList: true,
      subtree: true,
    });
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", quiet, { once: true });
  else quiet();
})();
