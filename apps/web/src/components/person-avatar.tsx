import { useEffect, useState } from "react";
import { personDrawingOptions } from "@polen/shared";

const drawn = new Map<string, string>();
let painter: Promise<(seed: string) => string> | null = null;

export function avatarInitials(name: string): string {
  const parts = name.split(/[\s@._-]+/).filter(Boolean);
  return ((parts[0]?.[0] ?? "") + (parts[1]?.[0] ?? "")).toUpperCase() || "?";
}

function loadPainter(): Promise<(seed: string) => string> {
  painter ??= Promise.all([import("@dicebear/core"), import("@dicebear/notionists")]).then(
    ([core, style]) =>
      (seed: string) =>
        core.createAvatar(style, { seed, ...personDrawingOptions }).toDataUri(),
  );
  return painter;
}

function useDrawing(seed: string | null): string | null {
  const [drawing, setDrawing] = useState<string | null>(() => (seed ? (drawn.get(seed) ?? null) : null));
  useEffect(() => {
    if (!seed) {
      setDrawing(null);
      return;
    }
    const ready = drawn.get(seed);
    if (ready) {
      setDrawing(ready);
      return;
    }
    let live = true;
    loadPainter()
      .then((paint) => {
        const value = drawn.get(seed) ?? paint(seed);
        drawn.set(seed, value);
        if (live) setDrawing(value);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [seed]);
  return drawing;
}

export function PersonAvatar({
  seed,
  name,
  picture = null,
  className = "av",
}: {
  seed: string | null;
  name: string;
  picture?: string | null;
  className?: string;
}) {
  const drawing = useDrawing(seed);
  const [photoBroken, setPhotoBroken] = useState(false);
  const photo = picture && !photoBroken ? picture : null;
  const source = photo ?? drawing;
  return (
    <span className={`${className} person-avatar${source ? " has-image" : ""}`} aria-hidden="true">
      {source ? (
        <img
          src={source}
          alt=""
          referrerPolicy="no-referrer"
          draggable={false}
          onError={photo ? () => setPhotoBroken(true) : undefined}
        />
      ) : (
        avatarInitials(name)
      )}
    </span>
  );
}
