import type { ReactNode } from "react";
import type {
  WidgetSize,
  WidgetView,
  WidgetViewBar,
  WidgetViewButton,
  WidgetViewPiece,
  WidgetViewRow,
  WidgetViewSlice,
} from "@polen/shared";

function Go({ button }: { button: WidgetViewButton }) {
  return (
    <a className="wg-go" href={button.link} target="_blank" rel="noopener noreferrer">
      {button.label}
    </a>
  );
}

function Next({ piece, size }: { piece: Extract<WidgetViewPiece, { type: "next" }>; size: WidgetSize }) {
  if (size === "small")
    return (
      <div className="wg-next-small">
        {piece.lead ? <span className="wg-big">{piece.lead}</span> : null}
        <span className={piece.lead ? "wg-next-title" : "wg-next-title wg-next-alone"}>{piece.title}</span>
        {piece.detail && !piece.button ? <span className="wg-next-detail">{piece.detail}</span> : null}
        {piece.button ? <Go button={piece.button} /> : null}
      </div>
    );
  return (
    <div className="wg-next">
      {piece.lead ? <span className="wg-next-lead">{piece.lead}</span> : null}
      <span className="wg-next-text">
        <span className="wg-next-title">{piece.title}</span>
        {piece.detail ? <span className="wg-next-detail">{piece.detail}</span> : null}
      </span>
      {piece.button ? <Go button={piece.button} /> : null}
    </div>
  );
}

function Row({ row, tall }: { row: WidgetViewRow; tall: boolean }) {
  const body: ReactNode = (
    <>
      {row.lead ? <span className="wg-row-lead">{row.lead}</span> : null}
      <span className="wg-row-text">
        <span className="wg-row-title">{row.title}</span>
        {row.detail ? <span className="wg-next-detail">{row.detail}</span> : null}
      </span>
    </>
  );
  const className = tall ? "wg-row wg-row-tall" : "wg-row";
  return (
    <li>
      {row.link ? (
        <a className={className} href={row.link} target="_blank" rel="noopener noreferrer">
          {body}
        </a>
      ) : (
        <span className={className}>{body}</span>
      )}
    </li>
  );
}

function Bars({ bars }: { bars: WidgetViewBar[] }) {
  return (
    <div className="wg-bars" role="img" aria-label={bars.map((bar) => `${bar.label}: ${bar.value}`).join(", ")}>
      {bars.map((bar, index) => (
        <span key={index} className="wg-bar" data-marked={bar.marked}>
          <span className="wg-bar-track">
            <span className="wg-bar-fill" style={{ height: `${Math.max(6, Math.round(bar.share * 100))}%` }} />
          </span>
          <span className="wg-bar-label">{bar.label}</span>
        </span>
      ))}
    </div>
  );
}

const widestCenter = 28;
const centerRoom = 116;

function Ring({ piece }: { piece: Extract<WidgetViewPiece, { type: "ring" }> }) {
  const percent = Math.round(piece.share * 100);
  return (
    <div className="wg-ring">
      <svg viewBox="0 0 100 100" role="img" aria-label={`${piece.center}, ${percent}%`}>
        <circle cx="50" cy="50" r="44" />
        {percent > 0 ? <circle cx="50" cy="50" r="44" pathLength="100" strokeDasharray={`${percent} 100`} /> : null}
        <text x="50" y="50" fontSize={Math.min(widestCenter, centerRoom / piece.center.length)}>
          {piece.center}
        </text>
      </svg>
      {piece.label ? <span className="wg-ring-label">{piece.label}</span> : null}
    </div>
  );
}

function Split({ slices }: { slices: WidgetViewSlice[] }) {
  return (
    <div className="wg-split">
      <span className="wg-split-bar" aria-hidden="true">
        {slices.map((slice, index) => (
          <span key={index} style={{ flexGrow: slice.share }} />
        ))}
      </span>
      <ul className="wg-split-key">
        {slices.map((slice, index) => (
          <li key={index}>
            <span className="wg-split-dot" aria-hidden="true" />
            <span className="wg-split-name">{slice.label}</span>
            <span className="wg-split-value">{slice.value}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Piece({ piece, size }: { piece: WidgetViewPiece; size: WidgetSize }) {
  switch (piece.type) {
    case "text":
      return (
        <span className="wg-text" data-tone={piece.tone}>
          {piece.text}
        </span>
      );
    case "number":
      return (
        <span className="wg-number">
          <span className="wg-big">{piece.value}</span>
          {piece.label ? <span className="wg-label">{piece.label}</span> : null}
        </span>
      );
    case "progress": {
      const percent = Math.round(piece.share * 100);
      return (
        <span className="wg-progress" role="img" aria-label={`${percent}%`}>
          <span style={{ width: `${percent}%` }} />
        </span>
      );
    }
    case "ring":
      return <Ring piece={piece} />;
    case "split":
      return <Split slices={piece.slices} />;
    case "bars":
      return <Bars bars={piece.bars} />;
    case "next":
      return <Next piece={piece} size={size} />;
    case "list": {
      const tall = piece.rows.some((row) => row.detail);
      return (
        <ul className="wg-list">
          {piece.rows.map((row, index) => (
            <Row key={index} row={row} tall={tall} />
          ))}
        </ul>
      );
    }
    case "button":
      return <Go button={piece} />;
  }
}

export function WidgetFace({ view, size }: { view: WidgetView; size: WidgetSize }) {
  return (
    <div className="wg-face" data-size={size} role="group" aria-label={view.title}>
      <span className="wg-head">
        <b>{view.title}</b>
        {view.note && size !== "small" ? <span>{view.note}</span> : null}
      </span>
      {view.faces[size].map((piece, index) => (
        <Piece key={index} piece={piece} size={size} />
      ))}
    </div>
  );
}
