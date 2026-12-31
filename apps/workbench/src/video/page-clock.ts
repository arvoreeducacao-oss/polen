export const pageClock = `(() => {
  if (window.__polenVideo) return;
  const RealDate = Date;
  const realTimeout = window.setTimeout.bind(window);
  const epoch = RealDate.UTC(2026, 0, 1, 12);
  let now = 0;
  let nextId = 1;
  let order = 0;
  let seed = 0x2f6e2b1;
  const timers = new Map();
  let frames = new Map();
  const births = new Map();
  const drawings = new WeakMap();
  const ended = new WeakSet();

  const addTimer = (run, delay, every, args) => {
    const id = nextId++;
    const wait = Math.max(0, Number(delay) || 0);
    timers.set(id, { at: now + wait, order: order++, every: every ? Math.max(1, wait) : null, run, args });
    return id;
  };
  window.setTimeout = (run, delay, ...args) => addTimer(run, delay, false, args);
  window.setInterval = (run, delay, ...args) => addTimer(run, delay, true, args);
  window.clearTimeout = (id) => void timers.delete(id);
  window.clearInterval = window.clearTimeout;
  window.requestAnimationFrame = (run) => {
    const id = nextId++;
    frames.set(id, run);
    return id;
  };
  window.cancelAnimationFrame = (id) => void frames.delete(id);
  Object.defineProperty(performance, "now", { value: () => now, configurable: true });
  window.Date = class extends RealDate {
    constructor(...args) {
      if (args.length === 0) super(epoch + now);
      else super(...args);
    }
    static now() {
      return epoch + now;
    }
  };
  Math.random = () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let mixed = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };

  const settle = async () => {
    for (let round = 0; round < 8; round += 1) await null;
  };
  const guarded = (run, args) => {
    try {
      if (typeof run === "function") run(...args);
    } catch (error) {
      console.error(error);
    }
  };

  const runTimers = async (until) => {
    for (let count = 0; count < 20000; count += 1) {
      let next = null;
      for (const [id, timer] of timers) {
        if (timer.at > until) continue;
        if (!next || timer.at < next.timer.at || (timer.at === next.timer.at && timer.order < next.timer.order)) {
          next = { id, timer };
        }
      }
      if (!next) return;
      now = Math.max(now, next.timer.at);
      if (next.timer.every === null) timers.delete(next.id);
      else next.timer.at += next.timer.every;
      guarded(next.timer.run, next.timer.args);
      await settle();
    }
  };

  const moveAnimations = () => {
    for (const animation of document.getAnimations()) {
      if (births.has(animation) || !(animation.timeline instanceof DocumentTimeline)) continue;
      if (animation.playState === "paused") continue;
      if (animation.playState === "finished" && ended.has(animation)) continue;
      animation.pause();
      births.set(animation, now);
    }
    for (const [animation, birth] of births) {
      const end = animation.effect ? Number(animation.effect.getComputedTiming().endTime) : 0;
      const local = now - birth;
      if (Number.isFinite(end) && local >= end) {
        births.delete(animation);
        ended.add(animation);
        try {
          animation.finish();
        } catch {
          animation.currentTime = end;
        }
      } else {
        animation.currentTime = local;
      }
    }
    for (const drawing of document.querySelectorAll("svg")) {
      if (drawing.ownerSVGElement || typeof drawing.setCurrentTime !== "function") continue;
      if (!drawings.has(drawing)) drawings.set(drawing, now);
      drawing.pauseAnimations();
      drawing.setCurrentTime((now - drawings.get(drawing)) / 1000);
    }
  };

  const within = (work, ms) => Promise.race([work, new Promise((resolve) => realTimeout(resolve, ms))]);

  const fontsReady = () => within(document.fonts.ready, 8000);
  const loadFonts = () => within(Promise.all([...document.fonts].map((font) => font.load().catch(() => null))), 8000);

  const decoded = new WeakSet();
  const pictureReady = (image) => {
    if (decoded.has(image)) return null;
    decoded.add(image);
    return within(image.decode().catch(() => null), 5000);
  };
  const picturesReady = () => Promise.all([...document.images].map(pictureReady));

  const clipReady = (clip) => {
    clip.muted = true;
    clip.preload = "auto";
    if (clip.readyState >= 2 || clip.error) return null;
    return within(new Promise((resolve) => {
      clip.addEventListener("loadeddata", resolve, { once: true });
      clip.addEventListener("error", resolve, { once: true });
    }), 10000);
  };

  const clipsReady = () => Promise.all([...document.querySelectorAll("video")].map(clipReady));

  const seen = new WeakSet();
  const shown = (clip) => {
    if (seen.has(clip) || !clip.requestVideoFrameCallback) return null;
    seen.add(clip);
    return within(new Promise((resolve) => clip.requestVideoFrameCallback(resolve)), 500);
  };

  const moveClips = () =>
    Promise.all(
      [...document.querySelectorAll("video")].map(async (clip) => {
        await clipReady(clip);
        clip.pause();
        const local = Math.max(0, now / 1000 - Number(clip.dataset.start || 0)) + Number(clip.dataset.from || 0);
        const length = Number.isFinite(clip.duration) ? clip.duration : 0;
        const target = Math.min(Math.max(0, local) + 0.005, Math.max(0, length - 0.05));
        if (length === 0) return null;
        const first = shown(clip);
        if (Math.abs(clip.currentTime - target) < 0.001) return first;
        const seeked = new Promise((resolve) => clip.addEventListener("seeked", resolve, { once: true }));
        clip.currentTime = target;
        return Promise.all([within(seeked, 5000), first]);
      }),
    );

  const moveTo = async (time) => {
    await runTimers(time);
    now = time;
    const batch = frames;
    frames = new Map();
    for (const run of batch.values()) guarded(run, [now]);
    await settle();
    moveAnimations();
    await settle();
  };

  const cutOff = () => {
    const width = window.innerWidth;
    const height = window.innerHeight;
    const found = [];
    for (const element of document.body ? document.body.querySelectorAll("*") : []) {
      const text = [...element.childNodes].filter((node) => node.nodeType === 3).map((node) => node.textContent).join(" ").replace(/\\s+/g, " ").trim();
      if (!text || !element.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
      const box = element.getBoundingClientRect();
      if (box.width === 0 || box.height === 0) continue;
      const outside = box.right <= 0 || box.bottom <= 0 || box.left >= width || box.top >= height;
      if (outside) continue;
      if (box.left < -1 || box.top < -1 || box.right > width + 1 || box.bottom > height + 1) found.push(text.slice(0, 60));
      if (found.length === 5) break;
    }
    return found;
  };

  Object.defineProperty(window, "__polenVideo", {
    value: {
      ready: async () => {
        await loadFonts();
        await fontsReady();
        await picturesReady();
        await clipsReady();
      },
      advance: async (times, last) => {
        for (const time of times) await moveTo(time);
        if (last !== null) await moveTo(last);
        if (document.fonts.status === "loading") await fontsReady();
        await picturesReady();
        await moveClips();
      },
      cutOff,
    },
  });
})();`;

export const pageSettings = `(() => {
  const data = document.documentElement.dataset;
  const sounds = [...document.querySelectorAll("audio")].map((sound) => ({
    source: sound.currentSrc || sound.src || (sound.querySelector("source") || {}).src || "",
    start: Number(sound.dataset.start || 0),
    from: Number(sound.dataset.from || 0),
    volume: sound.dataset.volume === undefined ? 1 : Number(sound.dataset.volume),
    fadeOut: Number(sound.dataset.fadeOut || 0),
    ...(sound.dataset.length ? { length: Number(sound.dataset.length) } : {}),
    ...(sound.dataset.level ? { level: Number(sound.dataset.level) } : {}),
    duck: (sound.dataset.duck || "").split(" ").filter(Boolean).map((span) => span.split("-").map(Number)),
  }));
  const joins = (data.joins || "").split(" ").filter(Boolean).map(Number);
  return { seconds: Number(data.seconds), width: Number(data.width || 1920), height: Number(data.height || 1080), sounds, joins };
})()`;
