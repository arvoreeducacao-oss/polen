import { CaretRightIcon } from "@phosphor-icons/react";
import type { ReactNode } from "react";
import { Link } from "react-router";
import { feel } from "../touch.ts";
import { livePath } from "./paths.ts";

export function InsideLine({ live, children }: { live: string | null; children: ReactNode }) {
  if (live === null) return <div className="ph-inside-line">{children}</div>;
  return (
    <Link
      className="ph-inside-line live"
      to={livePath(live)}
      draggable={false}
      onClick={() => feel("tap")}
      data-el="see-live"
    >
      {children}
      <CaretRightIcon size={16} weight="bold" className="ph-faint" aria-hidden="true" />
    </Link>
  );
}
