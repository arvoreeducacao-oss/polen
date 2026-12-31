import {
  BoardModelInput,
  BoardOp,
  applyBoardOps,
  boardEditSummary,
  boardFromModelInput,
  boardKindSpec,
  boardToModelView,
} from "@polen/shared/board";
import { defineEditableKind } from "../kind-module.ts";

export const boardInstructions = [
  "Boards are freeform whiteboards for flows, diagrams, maps and walls of sticky notes. They open in the panel, where the person draws and moves things too.",
  "create_board takes mermaid (flowchart, stateDiagram or sequenceDiagram) or elements: rectangle, ellipse, diamond, sticky, text, frame, arrow, line and drawing (a pen stroke through points). Leave x and y out and the board lays the elements out. Give elements short ids so arrows (from, to) and frames can point at them.",
  "To change a board, read it with read_artifact for the current ids and positions, then call edit_board with the version you read. Keep what the person drew and change only what they asked for.",
  "edit_board does what the board's editor does: update sets text, colors, fill, outline, line width and style, sloppiness, edges, opacity, rotation, font, alignment, arrowheads, link, lock and frame; order brings elements forward or back; duplicate, align, distribute and flip work on several elements; canvas sets the background color and the grid.",
].join("\n");

export const boardKind = defineEditableKind({
  spec: boardKindSpec,
  noun: "board",
  instructions: boardInstructions,
  createInput: BoardModelInput,
  operation: BoardOp,
  create: (input) => {
    const built = boardFromModelInput(input);
    if (!built.ok) throw new Error(built.error);
    return built.scene;
  },
  apply: (content, operations) => {
    const result = applyBoardOps(content, operations);
    if (!result.ok) return { ok: false, message: result.error };
    return { ok: true, content: result.scene, summary: boardEditSummary(result) };
  },
  modelView: boardToModelView,
});
