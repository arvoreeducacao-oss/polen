export const videoCountingSource = `((root) => {
  const numberPattern = /\\d(?:[\\d.,\\u00a0\\u202f ]*\\d)?/;
  const clamp = (value) => Math.max(0, Math.min(1, value));
  const seconds = (node, name, fallback) => {
    const value = Number(node.getAttribute(name));
    return node.getAttribute(name) !== null && Number.isFinite(value) && value >= 0 ? value : fallback;
  };
  const read = (node) => {
    const text = node.textContent || "";
    const found = numberPattern.exec(text);
    if (!found) return null;
    const token = found[0];
    const tail = /[.,](\\d+)$/.exec(token);
    const mark = tail ? token[tail.index] : "";
    const whole = tail ? token.slice(0, tail.index) : token;
    const otherMark = tail && /[.,\\u00a0\\u202f ]/.test(whole) && !whole.includes(mark);
    const decimal = Boolean(tail) && !whole.includes(mark) && (tail[1].length !== 3 || otherMark || /^0+$/.test(whole));
    const integer = decimal ? whole : token;
    const group = (/[^\\d]/.exec(integer) || [""])[0];
    const decimals = decimal ? tail[1].length : 0;
    const goal = Number(integer.replace(/[^\\d]/g, "") + (decimal ? "." + tail[1] : ""));
    const from = Number(node.getAttribute("data-count-from") || 0);
    return {
      node,
      text,
      before: text.slice(0, found.index),
      after: text.slice(found.index + token.length),
      from: Number.isFinite(from) ? from : 0,
      goal,
      group,
      mark,
      decimals,
      delay: seconds(node, "data-count-delay", 0),
      length: seconds(node, "data-count-seconds", 1),
    };
  };
  const written = (item, value) => {
    const parts = Math.abs(value).toFixed(item.decimals).split(".");
    const integer = item.group ? parts[0].replace(/\\B(?=(\\d{3})+$)/g, item.group) : parts[0];
    return item.before + (value < 0 ? "-" : "") + integer + (parts[1] ? item.mark + parts[1] : "") + item.after;
  };
  const items = Array.from(root.querySelectorAll("[data-count]"))
    .filter((node) => node.childElementCount === 0)
    .map(read)
    .filter(Boolean);
  const put = (item, text) => {
    if (item.node.textContent !== text) item.node.textContent = text;
  };
  return {
    size: items.length,
    at: (milliseconds) => {
      for (const item of items) {
        const done = item.length > 0 ? clamp((milliseconds / 1000 - item.delay) / item.length) : milliseconds / 1000 >= item.delay ? 1 : 0;
        const eased = 1 - Math.pow(1 - done, 3);
        put(item, done === 1 ? item.text : written(item, item.from + (item.goal - item.from) * eased));
      }
    },
    restore: () => {
      for (const item of items) put(item, item.text);
    },
  };
})`;
