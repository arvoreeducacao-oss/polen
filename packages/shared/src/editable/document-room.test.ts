import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { documentBlocksOfRoom, documentRoomFragmentName, writeDocumentBlocksToRoom } from "./document-room.ts";
import type { DocumentBlock } from "./document.ts";

function roomWith(build: (group: Y.XmlElement) => void): Y.Doc {
  const doc = new Y.Doc();
  const group = new Y.XmlElement("blockGroup");
  doc.getXmlFragment(documentRoomFragmentName).insert(0, [group]);
  build(group);
  return doc;
}

function container(id: string | null, type: string, words: string, attributes: Record<string, unknown> = {}) {
  const block = new Y.XmlElement("blockContainer");
  const content = new Y.XmlElement(type);
  for (const [key, value] of Object.entries(attributes)) content.setAttribute(key, value as string);
  content.insert(0, [new Y.XmlText(words)]);
  block.insert(0, [content]);
  if (id !== null) block.setAttribute("id", id);
  return block;
}

describe("reading a document room", () => {
  it("keeps the row ids of a table with only text columns", () => {
    const cell = (value: string) => [{ type: "text" as const, text: value, styles: {} }];
    const block = {
      id: "terms001",
      type: "table",
      props: {},
      children: [],
      content: {
        type: "tableContent",
        headerRows: 1,
        rows: [{ cells: [cell("Term")] }, { cells: [cell("Product name")] }],
        rowIds: ["head01", "name01"],
      },
    } as unknown as DocumentBlock;
    const doc = new Y.Doc();
    writeDocumentBlocksToRoom(doc, [block]);
    const [table] = documentBlocksOfRoom(doc);
    expect(table?.content).toMatchObject({ rowIds: ["head01", "name01"] });
    expect(table?.content).not.toHaveProperty("columns");
  });

  it("skips blocks with no id or a type the document does not know", () => {
    const doc = roomWith((group) =>
      group.insert(0, [
        container("intro1", "paragraph", "Northwind launch"),
        container(null, "paragraph", "No id"),
        container("embed1", "iframe", "Not a document block"),
      ]),
    );
    expect(documentBlocksOfRoom(doc)).toEqual([
      {
        id: "intro1",
        type: "paragraph",
        props: {},
        content: [{ type: "text", text: "Northwind launch", styles: {} }],
        children: [],
      },
    ]);
  });

  it("keeps only plain prop values", () => {
    const doc = roomWith((group) =>
      group.insert(0, [
        container("head01", "heading", "Plan", { level: 2, textColor: "red", extra: { nested: true } }),
      ]),
    );
    expect(documentBlocksOfRoom(doc)[0]?.props).toEqual({ level: 2, textColor: "red" });
  });

  it("drops a link mark with no address and keeps its text", () => {
    const doc = roomWith((group) => {
      const block = container("intro1", "paragraph", "");
      group.insert(0, [block]);
      const content = block.get(0) as Y.XmlElement;
      (content.get(0) as Y.XmlText).insert(0, "site", { link: { href: 42 }, bold: {} });
    });
    expect(documentBlocksOfRoom(doc)[0]?.content).toEqual([{ type: "text", text: "site", styles: { bold: true } }]);
  });

  it("keeps the text of a link whose address is not http, https or mailto", () => {
    const doc = roomWith((group) => {
      const block = container("intro1", "paragraph", "");
      group.insert(0, [block]);
      const content = block.get(0) as Y.XmlElement;
      (content.get(0) as Y.XmlText).insert(0, "open me", { link: { href: "javascript:alert(1)" } });
    });
    expect(documentBlocksOfRoom(doc)[0]?.content).toEqual([{ type: "text", text: "open me", styles: {} }]);
  });
});
