import {
  AppWindowIcon,
  BrowserIcon,
  CodeIcon,
  FileTextIcon,
  FilmStripIcon,
  FlowArrowIcon,
  FrameCornersIcon,
  PenNibIcon,
  PresentationIcon,
  ShapesIcon,
  TableIcon,
} from "@phosphor-icons/react";
import { PictureIcon } from "../../../components/icons.tsx";
import type { ArtifactKind } from "@polen/shared";
import type { MessageKey } from "@polen/shared/i18n";

export const kindLabelKey: Record<ArtifactKind, MessageKey> = {
  markdown: "work.kind.markdown",
  html: "work.kind.html",
  react: "work.kind.react",
  svg: "work.kind.svg",
  mermaid: "work.kind.mermaid",
  code: "work.kind.code",
  image: "work.kind.image",
  document: "work.kind.document",
  presentation: "work.kind.presentation",
  deck: "work.kind.deck",
  spreadsheet: "work.kind.spreadsheet",
  board: "work.kind.board",
  design: "work.kind.design",
  video: "work.kind.video",
};

export type KindIconWeight = "regular" | "bold" | "fill";

export function KindIcon({
  kind,
  size = 16,
  className,
  weight = "regular",
}: {
  kind: string;
  size?: number;
  className?: string;
  weight?: KindIconWeight;
}) {
  switch (kind) {
    case "markdown":
    case "document":
      return <FileTextIcon size={size} className={className} weight={weight} />;
    case "presentation":
    case "deck":
      return <PresentationIcon size={size} className={className} weight={weight} />;
    case "spreadsheet":
      return <TableIcon size={size} className={className} weight={weight} />;
    case "board":
      return <PenNibIcon size={size} className={className} weight={weight} />;
    case "design":
      return <FrameCornersIcon size={size} className={className} weight={weight} />;
    case "video":
      return <FilmStripIcon size={size} className={className} weight={weight} />;
    case "html":
      return <BrowserIcon size={size} className={className} weight={weight} />;
    case "react":
      return <AppWindowIcon size={size} className={className} weight={weight} />;
    case "svg":
      return <ShapesIcon size={size} className={className} weight={weight} />;
    case "mermaid":
      return <FlowArrowIcon size={size} className={className} weight={weight} />;
    case "image":
      return <PictureIcon size={size} className={className} weight={weight} />;
    default:
      return <CodeIcon size={size} className={className} weight={weight} />;
  }
}
