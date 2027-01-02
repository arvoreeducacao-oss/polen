import { LoadingNote, SkeletonIcon, SkeletonText } from "../../components/states.tsx";

const mainWidths = ["62%", "48%", "70%", "54%", "66%"];

export function TableSkeleton({
  grid,
  columns,
  rows = 4,
  main = 0,
  lead = null,
  head = true,
  actions = false,
}: {
  grid: string;
  columns: number;
  rows?: number;
  main?: number;
  lead?: "person" | "logo" | null;
  head?: boolean;
  actions?: boolean;
}) {
  const cells = Array.from({ length: actions ? columns - 1 : columns }, (_, column) => column);
  return (
    <div className="card co-table">
      <LoadingNote />
      {head ? (
        <div className={`co-row co-head skeleton-row ${grid}`} aria-hidden="true">
          {cells.map((column) => (
            <SkeletonText key={column} width={column === main ? 72 : 48} />
          ))}
        </div>
      ) : null}
      {Array.from({ length: rows }, (_, row) => (
        <div key={row} className={`co-row skeleton-row ${grid}`} aria-hidden="true">
          {cells.map((column) =>
            column === 0 && lead ? (
              <span key={column} className="co-who">
                {lead === "person" ? <span className="av co-av skeleton" /> : <SkeletonIcon size={18} />}
                <SkeletonText width={mainWidths[row % mainWidths.length] ?? "60%"} />
              </span>
            ) : (
              <SkeletonText
                key={column}
                width={column === main ? (mainWidths[row % mainWidths.length] ?? "60%") : 56}
              />
            ),
          )}
        </div>
      ))}
    </div>
  );
}
