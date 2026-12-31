import {
  DriveBlockAnchorKind,
  DriveSlideAnchor,
  deckPieceText,
  deckSlideTitle,
  documentBlockText,
  htmlDeckSlideTitle,
  maxDriveSlideLabelChars,
  isDocumentTable,
  maxDriveCommentMentions,
  maxDrivePassageQuoteChars,
  rowIdAt,
  rowQuote,
  momentAt,
  videoSceneName,
  videoSeconds,
  type Deck,
  type DocumentContent,
  type DriveBlockAnchor,
  type DriveBoardAnchor,
  type DriveCellAnchor,
  type DriveRowAnchor,
  type DriveVideoAnchor,
  type HtmlDeck,
  type Video,
} from "@polen/shared";
import { boardPieceAnchor, type BoardScene } from "@polen/shared/board";
import { workbookCellAnchor, type Workbook } from "@polen/shared/spreadsheet";
import { locateBlock, type PersonFinder } from "@polen/shared/document-edit";
import { AgentEditFailure } from "./agent-room-save.ts";

const mentionByName = /@\[([^\]\n]{1,200})\]/g;

export type CommentMentions = { body: string; mentions: string[]; unmatched: string[] };

export async function commentMentions(body: string, findPerson: PersonFinder): Promise<CommentMentions> {
  const names = [
    ...new Set(
      Array.from(body.matchAll(mentionByName), (match) => match[1]?.trim() ?? "").filter((name) => name.length > 0),
    ),
  ].slice(0, maxDriveCommentMentions);
  const people = await Promise.all(names.map((name) => findPerson(name)));
  const found = new Map(names.map((name, index) => [name, people[index] ?? null]));
  const mentions: string[] = [];
  const unmatched: string[] = [];
  const written = body.replace(mentionByName, (whole, raw: string) => {
    const name = raw.trim();
    const person = found.get(name);
    if (!person) {
      if (name && !unmatched.includes(name)) unmatched.push(name);
      return name ? `@${name}` : whole;
    }
    if (!mentions.includes(person.personId) && mentions.length < maxDriveCommentMentions) {
      mentions.push(person.personId);
    }
    return `@${person.name}`;
  });
  return { body: written, mentions, unmatched };
}

export function documentRowAnchor(content: DocumentContent, block: string, row: number): DriveRowAnchor {
  const located = locateBlock(content.blocks, block);
  if (!located.ok) throw new AgentEditFailure(located.message);
  const table = located.found.block.content;
  if (!isDocumentTable(table)) throw new AgentEditFailure(`Block ${block} is not a table.`);
  const index = (table.headerRows ?? 0) + row - 1;
  const id = index < table.rows.length ? rowIdAt(table, index) : null;
  if (!id) throw new AgentEditFailure(`The table has no row ${row}. Count rows from 1 under the header.`);
  return { block: located.found.block.id, row: id, quote: rowQuote(table, index) || `Row ${row}` };
}

function flatText(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

export function documentBlockAnchor(content: DocumentContent, block: string, quote?: string): DriveBlockAnchor {
  const located = locateBlock(content.blocks, block);
  if (!located.ok) throw new AgentEditFailure(located.message);
  const found = located.found.block;
  const kind = DriveBlockAnchorKind.safeParse(found.type);
  if (!kind.success) {
    throw new AgentEditFailure(
      found.type === "table"
        ? `Block ${block} is a table. Comment on one of its rows with row instead.`
        : `Block ${block} is a divider, which takes no comments.`,
    );
  }
  const name = typeof found.props?.name === "string" ? found.props.name : "";
  const text = flatText(documentBlockText(found)) || flatText(name);
  if (quote === undefined) {
    return { block: found.id, kind: kind.data, span: "block", quote: text.slice(0, maxDrivePassageQuoteChars) };
  }
  const passage = flatText(quote);
  if (!passage || !text.includes(passage)) {
    throw new AgentEditFailure(`Block ${block} does not say "${passage}". Quote its words exactly.`);
  }
  return { block: found.id, kind: kind.data, span: "passage", quote: passage.slice(0, maxDrivePassageQuoteChars) };
}

export type CommentedPresentation = { kind: "presentation"; content: Deck } | { kind: "deck"; content: HtmlDeck };

export function presentationSlideAnchor(
  presentation: CommentedPresentation,
  position: number,
  piece?: string,
): DriveSlideAnchor {
  const count = presentation.content.slides.length;
  const missing = () => new AgentEditFailure(`There is no slide ${position}. The presentation has ${count}.`);
  if (presentation.kind === "deck") {
    const slide = presentation.content.slides[position - 1];
    if (!slide) throw missing();
    if (piece !== undefined) {
      throw new AgentEditFailure("An HTML presentation takes comments on a whole slide. Leave piece out.");
    }
    return { slide: slide.id, title: htmlDeckSlideTitle(slide) };
  }
  const slide = presentation.content.slides[position - 1];
  if (!slide) throw missing();
  const title = deckSlideTitle(slide).slice(0, maxDriveSlideLabelChars);
  if (piece === undefined) return { slide: slide.id, title };
  const text = deckPieceText(slide, piece);
  const anchor = DriveSlideAnchor.safeParse({
    slide: slide.id,
    title,
    piece: { id: piece, label: (text ?? "").slice(0, maxDriveSlideLabelChars) },
  });
  if (text === null || !anchor.success) {
    throw new AgentEditFailure(`Slide ${position} has no piece or element ${piece}. Read it with drive_outline.`);
  }
  return anchor.data;
}

export function boardCommentAnchor(scene: BoardScene, piece: string): DriveBoardAnchor {
  const anchor = boardPieceAnchor(scene.elements, [piece]);
  if (!anchor) throw new AgentEditFailure(`The board has no element ${piece}. Read it with drive_outline.`);
  return anchor;
}

export function spreadsheetCellAnchor(workbook: Workbook, sheet: string | undefined, range: string): DriveCellAnchor {
  const found = workbookCellAnchor(workbook, sheet, range);
  if (!found.ok) throw new AgentEditFailure(`${found.error} Read the spreadsheet with drive_outline.`);
  return found.anchor;
}

export function videoMomentAnchor(video: Video, at: number): DriveVideoAnchor {
  const total = videoSeconds(video);
  if (at > total) throw new AgentEditFailure(`The video has ${total} seconds, and ${at} is past its end.`);
  const { index, at: seconds } = momentAt(video, at);
  const scene = video.scenes[index];
  if (!scene) throw new AgentEditFailure("The video has no scenes.");
  return {
    scene: scene.id,
    title: videoSceneName(scene).slice(0, maxDriveSlideLabelChars),
    seconds,
    at,
    mark: [],
  };
}
