import {
  AlignmentType,
  BorderStyle,
  Document,
  ExternalHyperlink,
  HeadingLevel,
  ImageRun,
  LevelFormat,
  Packer,
  Paragraph,
  ShadingType,
  Table,
  TableCell,
  TableRow,
  TextRun,
  WidthType,
  type ParagraphChild,
} from "docx";
import {
  documentCellContent,
  isDocumentTable,
  isSafeDocumentLink,
  polenFileIdOf,
  type DocumentBlock,
  type DocumentContent,
  type DocumentInline,
  type DocumentTable,
  type DocumentText,
} from "@polen/shared";
import type { EditableExportContext } from "../kind-view.tsx";
import { loadExportImages, type ExportImages } from "./export-images.ts";
import { brand } from "@polen/shared/brand";

const bulletReference = "polen-bullet";
const numberReference = "polen-number";
const maxListLevel = 8;
const indentStep = 360;
const codeFont = "Courier New";
const headingLevels = [
  HeadingLevel.HEADING_1,
  HeadingLevel.HEADING_2,
  HeadingLevel.HEADING_3,
  HeadingLevel.HEADING_4,
  HeadingLevel.HEADING_5,
  HeadingLevel.HEADING_6,
] as const;
const bulletSymbols = ["•", "◦", "▪"];

type Exported = Paragraph | Table;
type ExportState = { numberInstance: number; images: ExportImages };

const maxImageWidth = 600;

function textRuns(text: DocumentText, link: boolean): TextRun[] {
  const styles = text.styles ?? {};
  return text.text.split("\n").map(
    (line, index) =>
      new TextRun({
        text: line,
        break: index > 0 ? 1 : undefined,
        bold: styles.bold === true,
        italics: styles.italic === true,
        strike: styles.strike === true,
        underline: styles.underline === true || link ? {} : undefined,
        font: styles.code === true ? codeFont : undefined,
        style: link ? "Hyperlink" : undefined,
      }),
  );
}

function inlineChildren(content: DocumentInline[]): ParagraphChild[] {
  return content.flatMap((inline): ParagraphChild[] => {
    if (inline.type === "text") return textRuns(inline, false);
    if (inline.type === "mention") return [new TextRun({ text: `@${inline.props.name}`, bold: true })];
    const children = inline.content.flatMap((text) => textRuns(text, true));
    return isSafeDocumentLink(inline.href) ? [new ExternalHyperlink({ link: inline.href, children })] : children;
  });
}

function inlineOf(block: DocumentBlock): DocumentInline[] {
  return block.content && !isDocumentTable(block.content) ? block.content : [];
}

function alignmentOf(block: DocumentBlock) {
  switch (block.props?.textAlignment) {
    case "center":
      return AlignmentType.CENTER;
    case "right":
      return AlignmentType.RIGHT;
    case "justify":
      return AlignmentType.JUSTIFIED;
    default:
      return undefined;
  }
}

function tableOf(table: DocumentTable): Table {
  const headerRows = table.headerRows ?? 1;
  const width = Math.max(1, ...table.rows.map((row) => row.cells.length));
  return new Table({
    width: { size: 100, type: WidthType.PERCENTAGE },
    rows: table.rows.map(
      (row, rowIndex) =>
        new TableRow({
          tableHeader: rowIndex < headerRows,
          children: Array.from({ length: width }, (_, cellIndex) => {
            const cell = row.cells[cellIndex];
            const content = cell ? documentCellContent(cell) : [];
            const children = rowIndex < headerRows ? content.map(boldInline) : content;
            return new TableCell({ children: [new Paragraph({ children: inlineChildren(children) })] });
          }),
        }),
    ),
  });
}

function boldInline(inline: DocumentInline): DocumentInline {
  const bold = (text: DocumentText): DocumentText => ({ ...text, styles: { ...text.styles, bold: true } });
  if (inline.type === "mention") return inline;
  return inline.type === "text" ? bold(inline) : { ...inline, content: inline.content.map(bold) };
}

function codeOf(block: DocumentBlock, depth: number): Paragraph {
  const code = inlineOf(block)
    .map((inline) => (inline.type === "text" ? inline.text : ""))
    .join("");
  return new Paragraph({
    indent: depth > 0 ? { left: indentStep * depth } : undefined,
    shading: { type: ShadingType.CLEAR, color: "auto", fill: "F2F4F2" },
    children: code
      .split("\n")
      .map((line, index) => new TextRun({ text: line, font: codeFont, size: 19, break: index > 0 ? 1 : undefined })),
  });
}

function blockOf(block: DocumentBlock, depth: number, state: ExportState, previous?: DocumentBlock): Exported[] {
  const level = Math.min(depth, maxListLevel);
  const alignment = alignmentOf(block);
  const indent = depth > 0 ? { left: indentStep * depth } : undefined;
  switch (block.type) {
    case "heading": {
      const levelIndex = Math.min(6, Math.max(1, Number(block.props?.level ?? 1))) - 1;
      return [
        new Paragraph({ heading: headingLevels[levelIndex], alignment, children: inlineChildren(inlineOf(block)) }),
      ];
    }
    case "bulletListItem":
    case "toggleListItem":
      return [
        new Paragraph({
          numbering: { reference: bulletReference, level },
          alignment,
          children: inlineChildren(inlineOf(block)),
        }),
      ];
    case "numberedListItem":
      if (previous?.type !== "numberedListItem") state.numberInstance += 1;
      return [
        new Paragraph({
          numbering: { reference: numberReference, level, instance: state.numberInstance },
          alignment,
          children: inlineChildren(inlineOf(block)),
        }),
      ];
    case "checkListItem":
      return [
        new Paragraph({
          indent: { left: indentStep * (depth + 1), hanging: 280 },
          alignment,
          children: [
            new TextRun({ text: block.props?.checked === true ? "☑ " : "☐ " }),
            ...inlineChildren(inlineOf(block)),
          ],
        }),
      ];
    case "quote":
      return [
        new Paragraph({
          indent: { left: indentStep * (depth + 1) },
          border: { left: { style: BorderStyle.SINGLE, size: 12, color: "C9CFCB", space: 8 } },
          alignment,
          children: inlineChildren(inlineOf(block)),
        }),
      ];
    case "codeBlock":
      return [codeOf(block, depth)];
    case "table":
      return isDocumentTable(block.content) ? [tableOf(block.content), new Paragraph({ children: [] })] : [];
    case "divider":
      return [
        new Paragraph({
          border: { bottom: { style: BorderStyle.SINGLE, size: 6, color: "C9CFCB", space: 1 } },
          children: [],
        }),
      ];
    case "image":
      return imageOf(block, state.images, alignment);
    case "paragraph":
      return [new Paragraph({ indent, alignment, children: inlineChildren(inlineOf(block)) })];
  }
}

function imageOf(block: DocumentBlock, images: ExportImages, alignment: ReturnType<typeof alignmentOf>): Exported[] {
  const fileId = polenFileIdOf(block.props?.url);
  const image = fileId ? images.get(fileId) : undefined;
  const caption = typeof block.props?.caption === "string" ? block.props.caption.trim() : "";
  const captionParagraph = caption
    ? [new Paragraph({ alignment, children: [new TextRun({ text: caption, italics: true, size: 20 })] })]
    : [];
  if (!image) return captionParagraph;
  const scale = Math.min(1, maxImageWidth / Math.max(1, image.width));
  return [
    new Paragraph({
      alignment,
      children: [
        new ImageRun({
          type: image.type,
          data: image.bytes,
          transformation: {
            width: Math.max(1, Math.round(image.width * scale)),
            height: Math.max(1, Math.round(image.height * scale)),
          },
          altText: { name: caption || "Image", description: caption, title: caption },
        }),
      ],
    }),
    ...captionParagraph,
  ];
}

function blocksOf(blocks: DocumentBlock[], depth: number, state: ExportState): Exported[] {
  return blocks.flatMap((block, index) => [
    ...blockOf(block, depth, state, blocks[index - 1]),
    ...blocksOf(block.children ?? [], depth + 1, state),
  ]);
}

function listLevels(format: (typeof LevelFormat)[keyof typeof LevelFormat], text: (level: number) => string) {
  return Array.from({ length: maxListLevel + 1 }, (_, level) => ({
    level,
    format,
    text: text(level),
    alignment: AlignmentType.LEFT,
    style: { paragraph: { indent: { left: indentStep * (level + 1), hanging: 280 } } },
  }));
}

export function documentToDocx(content: DocumentContent, title: string, images: ExportImages = new Map()): Document {
  return new Document({
    creator: brand.name,
    title,
    styles: { default: { document: { run: { font: "Calibri", size: 22 } } } },
    numbering: {
      config: [
        {
          reference: bulletReference,
          levels: listLevels(LevelFormat.BULLET, (level) => bulletSymbols[level % bulletSymbols.length] ?? "•"),
        },
        { reference: numberReference, levels: listLevels(LevelFormat.DECIMAL, (level) => `%${level + 1}.`) },
      ],
    },
    sections: [{ children: blocksOf(content.blocks, 0, { numberInstance: 0, images }) }],
  });
}

export default async function exportDocx(content: DocumentContent, context: EditableExportContext): Promise<Blob> {
  return Packer.toBlob(documentToDocx(content, context.title, await loadExportImages(content, context.imageSource)));
}
