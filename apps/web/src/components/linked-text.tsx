import { linkPieces, type KnownChannels } from "./text-links.ts";

export function LinkedText({ text, channels }: { text: string; channels: KnownChannels }) {
  return (
    <>
      {linkPieces(text, channels).map((piece, index) =>
        typeof piece === "string" ? (
          piece
        ) : (
          <a
            key={`${index}-${piece.href}`}
            href={piece.href}
            data-link-kind={piece.kind}
            {...(piece.kind === "mail" ? {} : { target: "_blank", rel: "noopener noreferrer" })}
          >
            {piece.text}
          </a>
        ),
      )}
    </>
  );
}
