import { LoadingNote, SkeletonIcon, SkeletonText } from "./states.tsx";

const nameWidths = ["34%", "46%", "28%", "40%", "52%"];
const detailWidths = ["62%", "48%", "70%", "56%"];

function widthAt(widths: string[], index: number): string {
  return widths[index % widths.length] ?? "50%";
}

function times(count: number): number[] {
  return Array.from({ length: count }, (_, index) => index);
}

export type ControlShape = "switch" | "choice" | "button" | "value";

export function ControlSkeleton({ shape }: { shape: ControlShape }) {
  return <span className={`skeleton skeleton-${shape}`} aria-hidden="true" />;
}

export function SettingRowsSkeleton({
  rows = 3,
  hint = true,
  control = null,
}: {
  rows?: number;
  hint?: boolean;
  control?: ControlShape | null;
}) {
  return (
    <>
      {times(rows).map((index) => (
        <div key={index} className="set-row skeleton-row" aria-hidden="true">
          <div className="set-text">
            <div className="set-label">
              <SkeletonText width={widthAt(nameWidths, index)} />
            </div>
            {hint ? (
              <div className="set-hint">
                <SkeletonText width={widthAt(detailWidths, index)} />
              </div>
            ) : null}
          </div>
          {control ? (
            <div className="set-control">
              <ControlSkeleton shape={control} />
            </div>
          ) : null}
        </div>
      ))}
      <LoadingNote />
    </>
  );
}

export function ListRowsSkeleton({
  rows = 3,
  detail = true,
  iconSize = 18,
  end = null,
}: {
  rows?: number;
  detail?: boolean;
  iconSize?: number;
  end?: ControlShape | null;
}) {
  return (
    <>
      <LoadingNote />
      {times(rows).map((index) => (
        <div key={index} className="li skeleton-row" aria-hidden="true">
          <SkeletonIcon size={iconSize} />
          <div style={{ flex: 1, minWidth: 0 }}>
            <div className="tt">
              <SkeletonText width={widthAt(nameWidths, index)} />
            </div>
            {detail ? (
              <div className="dd">
                <SkeletonText width={widthAt(detailWidths, index)} />
              </div>
            ) : null}
          </div>
          {end ? <ControlSkeleton shape={end} /> : null}
        </div>
      ))}
    </>
  );
}

export function PanelSkeleton({ lines = 4 }: { lines?: number }) {
  return (
    <div className="card skeleton-panel" aria-hidden="true">
      <div className="h2 skeleton-row">
        <SkeletonText width="36%" />
      </div>
      {times(lines).map((index) => (
        <div key={index} className="sub2 skeleton-row">
          <SkeletonText width={index === lines - 1 ? "58%" : widthAt(["100%", "94%", "97%"], index)} />
        </div>
      ))}
    </div>
  );
}
