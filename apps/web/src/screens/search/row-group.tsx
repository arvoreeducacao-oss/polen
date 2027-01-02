import { useId, type ReactNode } from "react";
import { LoadingNote, SkeletonText } from "../../components/states.tsx";

export function RowGroup({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  const titleId = useId();
  return (
    <section className="search-group">
      <div className="search-group-head">
        <h2 id={titleId} className="search-group-title">
          {title}
        </h2>
        {action}
      </div>
      <div role="list" aria-labelledby={titleId}>
        {children}
      </div>
    </section>
  );
}

const rowWidths = [
  ["38%", "72%"],
  ["52%", "58%"],
  ["30%", "80%"],
  ["44%", "64%"],
  ["34%", "50%"],
  ["48%", "70%"],
] as const;

export function RowsSkeleton() {
  return (
    <div className="search-group">
      <LoadingNote />
      <div className="search-group-head" aria-hidden="true">
        <span className="search-group-title">
          <SkeletonText width={88} />
        </span>
      </div>
      {rowWidths.map(([title, line]) => (
        <div key={title} className="search-row skeleton-row" aria-hidden="true">
          <div className="search-row-link">
            <span className="search-row-icon">
              <span className="files-type skeleton skeleton-fill" />
            </span>
            <span className="search-row-title">
              <SkeletonText width={title} />
            </span>
            <span className="search-row-line">
              <SkeletonText width={line} />
            </span>
            <span className="search-row-date">
              <SkeletonText width={40} />
            </span>
          </div>
        </div>
      ))}
    </div>
  );
}
