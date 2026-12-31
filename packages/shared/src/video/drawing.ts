import type { HtmlDeckFrameDrawing, HtmlDeckFramePlace } from "../deck/frame.ts";
import { videoDataSource } from "./data.ts";
import { sceneStarts, type Video, type VideoScene } from "./video.ts";

const helpers = `
const clamp = (value, min = 0, max = 1) => Math.min(max, Math.max(min, value));
const lerp = (from, to, part) => from + (to - from) * part;
const remap = (value, a, b, c, d) => lerp(c, d, clamp((value - a) / (b - a || 1)));
const ease = {
  linear: (part) => clamp(part),
  in: (part) => clamp(part) ** 3,
  out: (part) => 1 - (1 - clamp(part)) ** 3,
  inOut: (part) => {
    const p = clamp(part);
    return p < 0.5 ? 4 * p ** 3 : 1 - (2 - 2 * p) ** 3 / 2;
  },
  expo: (part) => (part >= 1 ? 1 : 1 - 2 ** (-10 * clamp(part))),
  back: (part) => {
    const p = clamp(part) - 1;
    return 1 + 2.70158 * p ** 3 + 1.70158 * p ** 2;
  },
  spring: (part) => (part <= 0 ? 0 : part >= 1 ? 1 : 1 - Math.exp(-7 * part) * Math.cos(11 * part)),
};
const during = (t, start, seconds, curve = ease.out) => curve(clamp((t - start) / (seconds || 0.001)));
const random = (seed) => {
  let mixed = Math.imul(Math.floor(seed * 1000) ^ 0x2f6e2b1, 0x9e3779b1);
  mixed = Math.imul(mixed ^ (mixed >>> 15), 0x85ebca6b);
  mixed = Math.imul(mixed ^ (mixed >>> 13), 0xc2b2ae35);
  return ((mixed ^ (mixed >>> 16)) >>> 0) / 4294967296;
};
const noise = (x, y = 0) => {
  const left = Math.floor(x);
  const top = Math.floor(y);
  const smooth = (value) => value * value * (3 - 2 * value);
  const corner = (dx, dy) => random((left + dx) * 57.31 + (top + dy) * 131.7);
  const across = smooth(x - left);
  return lerp(lerp(corner(0, 0), corner(1, 0), across), lerp(corner(0, 1), corner(1, 1), across), smooth(y - top)) * 2 - 1;
};
const keys = (t, stops) => {
  if (t <= stops[0][0]) return stops[0][1];
  for (let at = 1; at < stops.length; at += 1) {
    const [time, value, curve = ease.inOut] = stops[at];
    if (t > time) continue;
    const [before, from] = stops[at - 1];
    const part = curve(clamp((t - before) / (time - before || 0.001)));
    return Array.isArray(value) ? value.map((item, place) => lerp(from[place], item, part)) : lerp(from, value, part);
  }
  return stops[stops.length - 1][1];
};
const channels = (color) => {
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(String(color).trim());
  if (hex) {
    const full = hex[1].length === 3 ? hex[1].replace(/./g, "$&$&") : hex[1];
    return [0, 2, 4].map((at) => parseInt(full.slice(at, at + 2), 16)).concat(1);
  }
  const listed = (String(color).match(/[\\d.]+/g) || [0, 0, 0]).map(Number);
  return [listed[0] || 0, listed[1] || 0, listed[2] || 0, listed[3] === undefined ? 1 : listed[3]];
};
const mix = (from, to, part) => {
  const a = channels(from);
  const b = channels(to);
  const p = clamp(part);
  return "rgba(" + [0, 1, 2].map((at) => Math.round(lerp(a[at], b[at], p))).join(",") + "," + Math.round(lerp(a[3], b[3], p) * 1000) / 1000 + ")";
};
const kept = new Map();
const once = (key, make) => {
  if (!kept.has(key)) kept.set(key, make());
  return kept.get(key);
};
const sheet = (width, height) => new OffscreenCanvas(Math.max(1, Math.ceil(width)), Math.max(1, Math.ceil(height))).getContext("2d", { willReadFrequently: true });
const sampled = (context, size, count, box, colors) => {
  const { data } = context.getImageData(0, 0, size.width, size.height);
  const inside = [];
  for (let at = 0; at < size.width * size.height; at += 1) if (data[at * 4 + 3] > 127) inside.push(at);
  const points = new Float32Array(count * 2);
  if (colors) points.colors = new Array(count);
  if (inside.length === 0) return points;
  for (let n = 0; n < count; n += 1) {
    const at = inside[Math.min(inside.length - 1, Math.floor(((n + random(n)) / count) * inside.length))];
    points[n * 2] = box.x + (((at % size.width) + random(n + 0.31)) / size.width) * box.width;
    points[n * 2 + 1] = box.y + ((Math.floor(at / size.width) + random(n + 0.73)) / size.height) * box.height;
    if (colors) points.colors[n] = "rgb(" + data[at * 4] + "," + data[at * 4 + 1] + "," + data[at * 4 + 2] + ")";
  }
  return points;
};
const sizeFor = (box) => {
  const shrink = Math.min(1, 900 / Math.max(box.width, box.height));
  return { width: Math.max(1, Math.round(box.width * shrink)), height: Math.max(1, Math.round(box.height * shrink)), shrink };
};
const points = {
  shape: (count, box, paint) => {
    const size = sizeFor(box);
    const context = sheet(size.width, size.height);
    context.scale(size.shrink, size.shrink);
    context.fillStyle = "#000";
    paint(context, box.width, box.height);
    return sampled(context, size, count, box, false);
  },
  text: (words, count, box, font = "800 100px Figtree") =>
    points.shape(count, box, (context, width, height) => {
      context.font = font;
      context.textBaseline = "alphabetic";
      const measured = context.measureText(words);
      const left = measured.actualBoundingBoxLeft;
      const wide = left + measured.actualBoundingBoxRight || 1;
      const tall = measured.actualBoundingBoxAscent + measured.actualBoundingBoxDescent || 1;
      const fit = Math.min(width / wide, height / tall);
      context.translate((width - wide * fit) / 2 + left * fit, (height - tall * fit) / 2 + measured.actualBoundingBoxAscent * fit);
      context.scale(fit, fit);
      context.fillText(words, 0, 0);
    }),
  picture: (image, count, box) => {
    const size = sizeFor(box);
    const context = sheet(size.width, size.height);
    const cover = Math.max(size.width / image.width, size.height / image.height);
    context.drawImage(image, (size.width - image.width * cover) / 2, (size.height - image.height * cover) / 2, image.width * cover, image.height * cover);
    return sampled(context, size, count, box, true);
  },
  grid: (count, box) => {
    const columns = Math.max(1, Math.round(Math.sqrt((count * box.width) / box.height)));
    const rows = Math.ceil(count / columns);
    const result = new Float32Array(count * 2);
    for (let n = 0; n < count; n += 1) {
      result[n * 2] = box.x + (((n % columns) + 0.5) / columns) * box.width;
      result[n * 2 + 1] = box.y + ((Math.floor(n / columns) + 0.5) / rows) * box.height;
    }
    return result;
  },
  disc: (count, { x, y, radius }) => {
    const result = new Float32Array(count * 2);
    for (let n = 0; n < count; n += 1) {
      const away = radius * Math.sqrt((n + 0.5) / count);
      result[n * 2] = x + Math.cos(n * 2.399963) * away;
      result[n * 2 + 1] = y + Math.sin(n * 2.399963) * away;
    }
    return result;
  },
  scatter: (count, box) => {
    const result = new Float32Array(count * 2);
    for (let n = 0; n < count; n += 1) {
      result[n * 2] = box.x + random(n + 0.17) * box.width;
      result[n * 2 + 1] = box.y + random(n + 0.59) * box.height;
    }
    return result;
  },
  line: (count, corners) => {
    const lengths = corners.slice(1).map((corner, at) => Math.hypot(corner[0] - corners[at][0], corner[1] - corners[at][1]));
    const total = lengths.reduce((sum, length) => sum + length, 0) || 1;
    const result = new Float32Array(count * 2);
    let side = 0;
    let passed = 0;
    for (let n = 0; n < count; n += 1) {
      const wanted = (total * n) / Math.max(1, count - 1);
      while (side < lengths.length - 1 && wanted > passed + lengths[side]) passed += lengths[side++];
      const part = clamp((wanted - passed) / (lengths[side] || 1));
      const from = corners[side];
      const to = corners[side + 1] || from;
      result[n * 2] = lerp(from[0], to[0], part);
      result[n * 2 + 1] = lerp(from[1], to[1], part);
    }
    return result;
  },
};
const fly = (from, to, part, { spread = 0.4, bend = 0.12, curve = ease.inOut } = {}) => {
  const count = Math.min(from.length, to.length) / 2;
  const result = new Float32Array(count * 2);
  const room = Math.max(0.001, 1 - spread);
  for (let n = 0; n < count; n += 1) {
    const p = curve(clamp((part - random(n + 0.41) * spread) / room));
    const dx = to[n * 2] - from[n * 2];
    const dy = to[n * 2 + 1] - from[n * 2 + 1];
    const side = Math.sin(clamp(p) * Math.PI) * bend * (random(n + 0.87) * 2 - 1);
    result[n * 2] = from[n * 2] + dx * p - dy * side;
    result[n * 2 + 1] = from[n * 2 + 1] + dy * p + dx * side;
  }
  return result;
};
const dots = (ctx, at, radius, { from = 0, to = at.length / 2 } = {}) => {
  const batch = 600;
  for (let start = from; start < to; start += batch) {
    ctx.beginPath();
    for (let n = start; n < Math.min(to, start + batch); n += 1) {
      const x = at[n * 2];
      const y = at[n * 2 + 1];
      if (radius < 1.6) ctx.rect(x - radius, y - radius, radius * 2, radius * 2);
      else {
        ctx.moveTo(x + radius, y);
        ctx.arc(x, y, radius, 0, Math.PI * 2);
      }
    }
    ctx.fill();
  }
};
const camera = (ctx, scene, { x = scene.width / 2, y = scene.height / 2, zoom = 1, turn = 0 } = {}) => {
  ctx.translate(scene.width / 2, scene.height / 2);
  ctx.rotate(turn);
  ctx.scale(zoom, zoom);
  ctx.translate(-x, -y);
};
`;

const outOfReach = ["document", "window", "self", "parent", "top", "frames", "postMessage", "onmessage", "close"];

export function sceneDrawingBody(draw: string): string {
  return `((ctx, t, scene) => {${draw}\n})`;
}

export function videoCodeBody(code: string): string {
  return `(() => {${code}\n})`;
}

export function videoDrawing(
  video: Pick<Video, "code" | "data"> & { scenes: readonly Pick<VideoScene, "draw" | "seconds">[] },
  only?: number,
): HtmlDeckFrameDrawing | null {
  const starts = sceneStarts(video);
  const draws: string[] = [];
  const places = video.scenes.flatMap(({ draw, seconds }, index): (HtmlDeckFramePlace | null)[] => {
    if (only !== undefined && only !== index) return [];
    if (!draw) return [null];
    draws.push(sceneDrawingBody(draw));
    return [{ draw: draws.length - 1, index, seconds, start: starts[index] ?? 0 }];
  });
  if (draws.length === 0) return null;
  const source = `((picture, ${outOfReach.join(", ")}) => {${helpers}
${videoDataSource(video.data ?? [])}
return (() => {${video.code ?? ""}
return [${draws.join(",\n")}];
})();
})`;
  return { source, places };
}

export const videoDrawingPainter = `((make, picture) => {
  let draws = null;
  let broken = null;
  let seed = 0;
  const seeded = () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let mixed = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
  const prepare = () => {
    if (broken) throw broken;
    if (draws) return;
    seed = 1;
    try {
      draws = make(picture);
    } catch (error) {
      broken = error;
      throw error;
    }
  };
  return (canvas, ctx, job) => {
    const random = Math.random;
    Math.random = seeded;
    try {
      prepare();
      canvas.width = Math.max(1, Math.round(job.width * job.scale));
      canvas.height = Math.max(1, Math.round(job.height * job.scale));
      const place = Object.getPrototypeOf(ctx).setTransform;
      ctx.setTransform = (a = 1, b = 0, c = 0, d = 1, e = 0, f = 0) => {
        const m = a && typeof a === "object" ? a : { a, b, c, d, e, f };
        place.call(ctx, ...[m.a, m.b, m.c, m.d, m.e, m.f].map((value) => value * job.scale));
      };
      ctx.resetTransform = () => ctx.setTransform();
      ctx.setTransform();
      const t = Math.max(0, Math.min(job.seconds, job.t));
      seed = 7;
      draws[job.draw](ctx, t, {
        index: job.index,
        seconds: job.seconds,
        part: job.seconds > 0 ? t / job.seconds : 0,
        time: job.start + t,
        width: job.width,
        height: job.height,
      });
    } finally {
      Math.random = random;
    }
  };
})`;

export const videoDrawingWorker = `((make, painter) => {
const pictures = new Map();
const canvas = new OffscreenCanvas(1, 1);
const ctx = canvas.getContext("2d");
const shown = (name) => {
  const id = (/file_[0-9a-z]{16}/.exec(String(name)) || [])[0];
  if (!pictures.has(id)) throw new Error("there is no picture " + name);
  return pictures.get(id);
};
const paint = painter(make, shown);
let ready = Promise.resolve();
const loaded = (font) =>
  new FontFace(font.family, font.data, { weight: String(font.weight || "400"), style: String(font.style || "normal") })
    .load()
    .then((face) => self.fonts.add(face))
    .catch(() => {});
addEventListener("message", ({ data }) => {
  if (data.fonts) {
    for (const [id, bitmap] of data.pictures) pictures.set(id, bitmap);
    ready = Promise.all(data.fonts.map(loaded));
    return;
  }
  ready.then(() => {
    try {
      paint(canvas, ctx, data.job);
      const bitmap = canvas.transferToImageBitmap();
      postMessage({ bitmap }, [bitmap]);
    } catch (error) {
      postMessage({ problem: String((error && error.message) || error).slice(0, 300) });
    }
  });
});
})`;
