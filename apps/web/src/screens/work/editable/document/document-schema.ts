import { BlockNoteSchema, defaultBlockSpecs, defaultInlineContentSpecs, defaultStyleSpecs } from "@blocknote/core";
import { mentionInlineSpec } from "./mention.tsx";
import { checkStyleSpec, dateStyleSpec, imageStyleSpec, optionStyleSpec, typedTableSpec } from "./table-columns.tsx";

const {
  paragraph,
  heading,
  quote,
  bulletListItem,
  numberedListItem,
  checkListItem,
  toggleListItem,
  codeBlock,
  divider,
  image,
} = defaultBlockSpecs;
export const documentSchema = BlockNoteSchema.create({
  blockSpecs: {
    paragraph,
    heading,
    quote,
    bulletListItem,
    numberedListItem,
    checkListItem,
    toggleListItem,
    codeBlock,
    table: typedTableSpec,
    divider,
    image,
  },
  inlineContentSpecs: { ...defaultInlineContentSpecs, mention: mentionInlineSpec },
  styleSpecs: {
    ...defaultStyleSpecs,
    option: optionStyleSpec,
    date: dateStyleSpec,
    check: checkStyleSpec,
    imageFile: imageStyleSpec,
  },
});

export type DocumentEditorBlock = typeof documentSchema.PartialBlock;
