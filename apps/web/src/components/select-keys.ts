export function nextEnabledIndex(enabled: readonly boolean[], from: number, step: 1 | -1): number {
  if (enabled.length === 0) return -1;
  let index = from;
  for (let tries = 0; tries < enabled.length; tries += 1) {
    index += step;
    if (index < 0 || index >= enabled.length) return from >= 0 && from < enabled.length ? from : -1;
    if (enabled[index]) return index;
  }
  return from;
}

export function typeaheadIndex(
  labels: readonly string[],
  enabled: readonly boolean[],
  text: string,
  from: number,
): number {
  const query = text.toLocaleLowerCase();
  if (!query) return -1;
  const total = labels.length;
  const repeated = query.length > 1 && [...query].every((char) => char === query[0]);
  const needle = repeated ? query.charAt(0) : query;
  const start = repeated || query.length === 1 ? from + 1 : Math.max(from, 0);
  for (let offset = 0; offset < total; offset += 1) {
    const index = (start + offset + total) % total;
    if (enabled[index] && (labels[index] ?? "").toLocaleLowerCase().startsWith(needle)) return index;
  }
  return -1;
}
