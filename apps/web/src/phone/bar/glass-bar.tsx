import { useLayoutEffect, useRef, type ReactNode } from "react";
import { Link } from "react-router";
import { createGlassLens, type GlassLens } from "./glass-lens.ts";
import "./glass-bar.css";

export type GlassBarItem = {
  id: string;
  label: string;
  name?: string;
  count?: number;
  to: string;
  icon: (on: boolean) => ReactNode;
};

function Face({ item: { label, count = 0, icon }, on }: { item: GlassBarItem; on: boolean }) {
  return (
    <>
      {icon(on)}
      {count > 0 ? <span className="glass-bar-count">{count > 99 ? "99+" : count}</span> : null}
      <span>{label}</span>
    </>
  );
}

export function GlassBar({
  label,
  items,
  active,
  onPick,
  onStep,
}: {
  label: string;
  items: readonly GlassBarItem[];
  active: string;
  onPick: (id: string, dragged: boolean) => void;
  onStep: () => void;
}) {
  const nav = useRef<HTMLElement>(null);
  const row = useRef<HTMLDivElement>(null);
  const lens = useRef<HTMLDivElement>(null);
  const faces = useRef<HTMLDivElement>(null);
  const glass = useRef<GlassLens | null>(null);
  const latest = useRef({ items, onPick, onStep });
  useLayoutEffect(() => {
    latest.current = { items, onPick, onStep };
  });
  const count = items.length;
  const index = Math.max(
    0,
    items.findIndex(({ id }) => id === active),
  );
  useLayoutEffect(() => {
    if (!nav.current || !row.current || !lens.current || !faces.current) return;
    const made = createGlassLens({
      nav: nav.current,
      row: row.current,
      lens: lens.current,
      faces: faces.current,
      count,
      onPick: (at, dragged) => {
        const item = latest.current.items[at];
        if (item) latest.current.onPick(item.id, dragged);
      },
      onStep: () => latest.current.onStep(),
    });
    glass.current = made;
    return () => {
      glass.current = null;
      made.stop();
    };
  }, [count]);
  useLayoutEffect(() => glass.current?.select(index), [index, count]);
  return (
    <nav ref={nav} className="glass-bar" aria-label={label}>
      <div ref={row} className="glass-bar-row">
        {items.map((item) => (
          <Link
            key={item.id}
            to={item.to}
            className="glass-bar-item"
            aria-current={item.id === active ? "page" : undefined}
            aria-label={item.name}
            draggable={false}
            onClick={(event) => {
              if (event.metaKey || event.ctrlKey || event.shiftKey) return;
              event.preventDefault();
              onPick(item.id, false);
            }}
          >
            <Face item={item} on={item.id === active} />
          </Link>
        ))}
      </div>
      <div ref={lens} className="glass-bar-lens" aria-hidden="true">
        <div ref={faces} className="glass-bar-faces">
          {items.map((item) => (
            <span key={item.id} className="glass-bar-item">
              <Face item={item} on />
            </span>
          ))}
        </div>
      </div>
    </nav>
  );
}
