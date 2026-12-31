import { feel } from "../touch.ts";

const nearLimit = 80;

export function UseCard({
  name,
  kind,
  percent,
  line,
  end,
  tone,
  onOpen,
}: {
  name: string;
  kind?: string;
  percent: number | null;
  line: string | null;
  end?: string | null;
  tone?: "warning" | "error" | undefined;
  onOpen: () => void;
}) {
  return (
    <button
      type="button"
      className="ph-use"
      aria-haspopup="dialog"
      onClick={() => {
        feel("tap");
        onOpen();
      }}
    >
      <span className="ph-use-line">
        <span className="ph-use-name ph-cut">{name}</span>
        {kind ? <span className="ph-use-kind">{kind}</span> : null}
      </span>
      {percent === null ? null : (
        <span className="ph-use-bar" data-near={percent >= nearLimit} aria-hidden="true">
          <b style={{ width: `${percent}%` }} />
        </span>
      )}
      {line || end ? (
        <span className="ph-use-line" data-tone={tone}>
          <span className="ph-use-words">{line}</span>
          {end ? <span className="ph-use-end">{end}</span> : null}
        </span>
      ) : null}
    </button>
  );
}
