import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { EntrySection } from "./my-files.ts";

const firstRows = 60;
const nextRows = 120;
const aheadOfScroll = "1500px 0px";

type ListStart = { place: string; rows: number; top: number };

let lastLeft: ListStart | null = null;

export function startOfList(place: string, left: ListStart | null): ListStart {
  return left?.place === place ? left : { place, rows: firstRows, top: 0 };
}

export function drawnSections(sections: readonly EntrySection[], rows: number): EntrySection[] {
  const drawn: EntrySection[] = [];
  let room = rows;
  for (const section of sections) {
    if (room <= 0) break;
    drawn.push(section.stacks.length > room ? { ...section, stacks: section.stacks.slice(0, room) } : section);
    room -= section.stacks.length;
  }
  return drawn;
}

export function useDrawnRows(place: string, total: number) {
  const end = useRef<HTMLDivElement>(null);
  const [list, setList] = useState(() => startOfList(place, lastLeft));
  if (list.place !== place) setList(startOfList(place, lastLeft));
  const { rows, top } = list;
  const rowsNow = useRef(rows);
  const more = rows < total;

  useLayoutEffect(() => {
    rowsNow.current = rows;
  }, [rows]);

  useLayoutEffect(() => {
    const scroller = end.current?.closest(".scroll");
    if (!scroller) return;
    scroller.scrollTop = top;
    let reached = top;
    const remember = () => {
      reached = scroller.scrollTop;
    };
    scroller.addEventListener("scroll", remember, { passive: true });
    return () => {
      scroller.removeEventListener("scroll", remember);
      lastLeft = { place, rows: rowsNow.current, top: reached };
    };
  }, [place, top]);

  useEffect(() => {
    const marker = end.current;
    if (!marker || !more) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setList((current) => ({ ...current, rows: current.rows + nextRows }));
        }
      },
      { root: marker.closest(".scroll"), rootMargin: aheadOfScroll },
    );
    observer.observe(marker);
    return () => observer.disconnect();
  }, [more, rows]);

  return { rows, end };
}
