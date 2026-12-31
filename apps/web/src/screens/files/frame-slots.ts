export type FrameSlots<Place> = {
  limit: number;
  request: (key: string, place: Place) => void;
  release: (key: string) => void;
  holds: (key: string) => boolean;
  active: () => number;
  subscribe: (listener: () => void) => () => void;
};

export function createFrameSlots<Place>(
  limit: number,
  before: (left: Place, right: Place) => boolean,
): FrameSlots<Place> {
  const places = new Map<string, Place>();
  const granted = new Set<string>();
  const listeners = new Set<() => void>();
  const notify = () => {
    for (const listener of [...listeners]) listener();
  };
  const ordered = (keys: Iterable<string>) =>
    [...keys].sort((left, right) => {
      const leftPlace = places.get(left) as Place;
      const rightPlace = places.get(right) as Place;
      if (before(leftPlace, rightPlace)) return -1;
      return before(rightPlace, leftPlace) ? 1 : 0;
    });
  const settle = () => {
    const wanted = new Set(ordered(places.keys()).slice(0, limit));
    let changed = false;
    for (const key of [...granted]) {
      if (wanted.has(key)) continue;
      granted.delete(key);
      changed = true;
    }
    for (const key of wanted) {
      if (granted.has(key)) continue;
      granted.add(key);
      changed = true;
    }
    if (changed) notify();
  };
  return {
    limit,
    request(key, place) {
      if (places.has(key)) return;
      places.set(key, place);
      settle();
    },
    release(key) {
      if (!places.delete(key)) return;
      settle();
    },
    holds: (key) => granted.has(key),
    active: () => granted.size,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
