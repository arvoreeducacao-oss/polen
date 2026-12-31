import { liveViewLimits, showLiveViewToolName, ShowLiveViewInput, type LiveViewPart } from "@polen/shared";
import { brand } from "@polen/shared/brand";
import type { ToolHandler } from "../../../chat/turn-runner.ts";
import { newId } from "../../../ids.ts";
import { parseToolInput, toolDefinition } from "../tool-schema.ts";

export const liveViewInstructions = [
  `Live views: when part of a reply is easier to use than to read, such as numbers to compare, a list to pick from, a filter to switch or a value to slide, call ${showLiveViewToolName} at that point of the answer with the data you already have, then keep writing. It also fits explanations: a slider that redoes the math next to the paragraph that explains it.`,
  `Keep the text around a live view short and about what matters in it; do not repeat its numbers. Use at most three in one answer, never one for a plain answer, and never for something the person asked to keep as a file (use the artifact and spreadsheet tools for that).`,
  `When the person's message starts with what is on screen in a live view, "this" and "that" point at it: answer about what they see.`,
].join("\n");

const htmlRules = [
  "The view as an HTML fragment with its own <style> and <script>, no <html>, <head> or <body>.",
  "It runs isolated with no network: no outside scripts, fonts, images, links or fetch. Draw charts with inline SVG or HTML and CSS; no chart library is available.",
  "Do not draw an outer card, border, shadow or page background; the app frames it. Start with an <h3> that names what is on screen and may change with the filter.",
  "Match the app with its theme variables, which work in light and dark: var(--text), var(--muted), var(--faint), var(--line), var(--bg) for soft fills, var(--surface), var(--accent) for highlights, var(--accent-soft), var(--good), var(--good-soft), var(--bad), var(--bad-soft). Ready classes: .row, .seg (buttons with aria-pressed), .kpis with .kpi holding .k, .v and .d, .btn, .btn.primary, .chip, .muted, table, input[type=range].",
  "Fit a column about 700 px wide and still work at 340 px. Write every text in the person's language.",
  "Embed all the data every control needs, and recompute on the spot when the person changes a filter, a selection or a slider. The view never asks you again and never calls anything.",
  "After every change call polen.setState(label, state): label is one short line of what is on screen now, such as 'Quarter, North region', and state a small JSON object of the choices. It reaches you with the person's next message.",
  "A button that asks for an action calls polen.ask(text) with the request in the person's own words, naming what they picked. It becomes their next message to you, and anything that leaves the computer still asks for their approval. Never show the action as done.",
  "polen.table holds the table below, and polen.theme is 'light' or 'dark'. Scripts run after the markup is in place.",
].join(" ");

export const showLiveViewDefinition = toolDefinition(
  showLiveViewToolName,
  `Put a live view inside your answer at this point of the text: a small interactive screen the person uses without writing, such as a chart with filters, a list to pick from or a slider that redoes a calculation. It is part of the answer, not a file; the person can still open it as a spreadsheet or beside the chat and save it to the Drive. Write the text that leads to it, call this, then keep writing.`,
  ShowLiveViewInput.extend({
    title: ShowLiveViewInput.shape.title.describe(
      "A short heading of what the view shows, in the person's language. It shows while the view is being built and names the file if they keep it.",
    ),
    html: ShowLiveViewInput.shape.html.describe(htmlRules),
    table: ShowLiveViewInput.shape.table.describe(
      "The numbers or rows the view shows, as columns and rows of plain values. It is shown instead of the view if the view fails, and it becomes the spreadsheet when the person opens it as one. Leave it out for a view without data.",
    ),
    source: ShowLiveViewInput.shape.source.describe(
      "Where the data came from, such as the name of the connector you read. Leave it out for an explanation.",
    ),
  }),
);

export function liveViewDraft(partialInput: unknown, callId: string): LiveViewPart | null {
  if (typeof partialInput !== "object" || partialInput === null || Array.isArray(partialInput)) return null;
  const input = partialInput as Record<string, unknown>;
  const title = typeof input.title === "string" ? input.title.trim().slice(0, liveViewLimits.title) : "";
  return {
    type: "live_view",
    id: `draft_${callId}`.slice(0, 100),
    status: "building",
    title,
    html: "",
    table: null,
    source: null,
  };
}

export function showLiveViewTool(): ToolHandler {
  return {
    definition: showLiveViewDefinition,
    quiet: true,
    draft: liveViewDraft,
    run: async (input) => {
      const parsed = parseToolInput(ShowLiveViewInput, input);
      const id = newId("lv");
      if (!parsed.ok) {
        const dropped: LiveViewPart = {
          type: "live_view",
          id,
          status: "dropped",
          title: "",
          html: "",
          table: null,
          source: null,
        };
        return { output: parsed.message, isError: true, parts: [dropped] };
      }
      const part: LiveViewPart = {
        type: "live_view",
        id,
        status: "ready",
        title: parsed.data.title,
        html: parsed.data.html,
        table: parsed.data.table ?? null,
        source: parsed.data.source ?? null,
      };
      return {
        output: `The live view "${parsed.data.title}" (${id}) is in the answer and works now. ${brand.name} shows the person the table instead if it fails. Keep writing the answer around it without repeating its numbers.`,
        isError: false,
        parts: [part],
      };
    },
  };
}
