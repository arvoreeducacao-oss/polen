import {
  fillWidget,
  makeWidgetToolName,
  readingInput,
  widgetFormats,
  widgetLimits,
  WidgetRecipe,
  widgetSizes,
  type WidgetClock,
  WidgetId,
  type WidgetPart,
  type WidgetView,
  type WidgetViewPiece,
} from "@polen/shared";
import { callToolName, describeToolsName } from "../../chat/tool-gateway.ts";
import type { ToolHandler } from "../../chat/turn-runner.ts";
import { newId } from "../../ids.ts";
import type { ConnectorReads } from "../personalize/connectors/connector-reads.ts";
import { parseToolInput, toolDefinition } from "../work/tool-schema.ts";

export const MakeWidgetInput = WidgetRecipe.omit({ schemaVersion: true }).extend({ changes: WidgetId.optional() });

export const widgetInstructions = [
  `Phone widgets: when the person asks for a widget, for the phone or for the home screen, make it with ${makeWidgetToolName}. Read it with ${describeToolsName} and run it with ${callToolName}. First read the connected app once with the tool the widget will use, so you know the real fields; then send the recipe. An empty list now is no reason to stop: make the widget all the same, with whenEmpty, because it reads again later. Never make a page in its place.`,
  `The widget shows in your answer in its three sizes. To change it, send the whole recipe again with the change. Say in one sentence what it shows and do not repeat its numbers. You cannot put it on the phone yourself. When the result says the card has the button, the person taps it, and from then on the widget reads by itself. When it says the widget stays in the answer, tell the person only if they asked for the phone.`,
].join("\n");

const fieldNotes = {
  title: "What the widget is, in a few words of the person's language, such as Meetings today.",
  note: "A short text beside the title, such as {#count} left.",
  link: "Where a tap on the widget goes: a full https address, usually the app's own page.",
  reading:
    "What the widget reads. tool is the full name of a connected app's tool that only reads, as you see it, and input its arguments. items is the path of the list inside the answer; leave it out when the answer is the list. where keeps only some rows and sort orders them. Prefer the tool's own filters for whose rows they are, and ask for few rows.",
  words:
    "The app's codes in the person's words, such as in_progress to Doing. A slot with the word format uses them, and so does the category of a split. When rows are grouped, group by the code and name each code here. Never let a query pick the name, as MAX(label) does: one code can have several names, and the widget would show the wrong one.",
  faces:
    "What each size shows, from top to bottom. small has about five short lines and fits one idea: a number, a ring, a split, a next or a few bars. medium is wide with the same height: a next and two rows, or four rows. large takes about ten rows, or five with a detail. What does not fit is left out.",
  whenEmpty: "What to show when no row is left, such as Nothing left today.",
  changes:
    "When this is a new version of a widget you made in this conversation, the id its result gave. It then takes the place of the earlier one on the phone.",
} as const;

const recipeRules = [
  "Texts are templates: {path} puts a field of the row or of the whole answer, with dots for inner fields.",
  `{path|format} shapes it: ${widgetFormats.join(", ")}. day says today, tomorrow or the weekday; time is the hour; first is the first word; money takes the currency, as in {value|money:USD}; percent takes a share from 0 to 1.`,
  "{#count}, {#count field=value}, {#sum field}, {#avg field}, {#min field}, {#max field} and {#first field} read all the rows that passed.",
  "In input and where, {today}, {today+1}, {week}, {month} and {now} become dates when the widget reads, and {now+2} is two hours ahead; never write a fixed date. With after {now}, what is over goes away by itself.",
  "next puts the first row big, with a button; a list after it starts at the second row. bars_by_date counts rows, or sums a field, by day, week or month. ring draws how much of a goal is done, with the count inside, such as 6/8: use it alone or first. split divides one bar by category, with the name and number of each: by is the field with the category, sum adds a field instead of counting rows, and rest is what to call the ones that do not fit, such as Others.",
  "A widget has no script, picture or color to choose, and it only reads.",
].join(" ");

export const makeWidgetDefinition = toolDefinition(
  makeWidgetToolName,
  `Make a widget for the person's phone from a connected app's data, and show it in your answer in its three sizes. ${recipeRules}`,
  MakeWidgetInput.extend({
    title: MakeWidgetInput.shape.title.describe(fieldNotes.title),
    note: MakeWidgetInput.shape.note.describe(fieldNotes.note),
    link: MakeWidgetInput.shape.link.describe(fieldNotes.link),
    reading: MakeWidgetInput.shape.reading.describe(fieldNotes.reading),
    words: MakeWidgetInput.shape.words.describe(fieldNotes.words),
    faces: MakeWidgetInput.shape.faces.describe(fieldNotes.faces),
    whenEmpty: MakeWidgetInput.shape.whenEmpty.describe(fieldNotes.whenEmpty),
    changes: MakeWidgetInput.shape.changes.describe(fieldNotes.changes),
  }),
);

const refusals = {
  unknown:
    "is not a tool of a connected app in this conversation. Use the full name of a tool from a connected app, or ask the person to connect the app.",
  changes: "can change things in the app. A widget only reads: pick a tool that only reads.",
  asks: "asks the person every time. A widget reads by itself, so it cannot use a tool that asks. Tell the person.",
} as const;

export function pieceInWords(piece: WidgetViewPiece): string {
  switch (piece.type) {
    case "text":
      return piece.text;
    case "number":
      return [piece.value, piece.label].filter(Boolean).join(" ");
    case "progress":
      return `bar at ${Math.round(piece.share * 100)}%`;
    case "ring":
      return [`ring ${piece.center}`, piece.label].filter(Boolean).join(" ");
    case "split":
      return `split: ${piece.slices.map((slice) => `${slice.label} ${slice.value}`).join(", ")}`;
    case "bars":
      return `bars: ${piece.bars.map((bar) => `${bar.label} ${bar.value}`).join(", ")}`;
    case "next":
      return [piece.lead, piece.title, piece.detail, piece.button ? `[${piece.button.label}]` : null]
        .filter(Boolean)
        .join(" · ");
    case "list":
      return piece.rows.map((row) => [row.lead, row.title, row.detail].filter(Boolean).join(" · ")).join(" / ");
    case "button":
      return `[${piece.label}]`;
  }
}

function inWords(view: WidgetView): string {
  const head = [view.title, view.note].filter(Boolean).join(", ");
  return [head, ...widgetSizes.map((size) => `${size}: ${view.faces[size].map(pieceInWords).join(" | ")}`)].join("\n");
}

function droppedWidget(): WidgetPart {
  return { type: "widget", id: newId("wg"), status: "dropped", title: "", recipe: null, view: null, source: null };
}

function refused(output: string) {
  return { output, isError: true, parts: [droppedWidget()] };
}

export function widgetDraft(partialInput: unknown, callId: string): WidgetPart | null {
  if (typeof partialInput !== "object" || partialInput === null || Array.isArray(partialInput)) return null;
  const { title } = partialInput as Record<string, unknown>;
  return {
    type: "widget",
    id: `draft_${callId}`.slice(0, 100),
    status: "building",
    title: typeof title === "string" ? title.trim().slice(0, widgetLimits.title) : "",
    recipe: null,
    view: null,
    source: null,
  };
}

const readTimeoutMs = 45_000;

const withButton = "The card has a button that puts it on the person's phone.";
const withoutButton = "It stays in the answer: the company did not set this app up to fill widgets on the phone.";

export function makeWidgetTool(options: {
  reads: ConnectorReads;
  clock: () => Promise<WidgetClock>;
  earlier: (conversationId: string, id: string) => Promise<WidgetPart | null>;
}): ToolHandler {
  return {
    definition: makeWidgetDefinition,
    gated: true,
    quiet: true,
    readOnly: true,
    draft: widgetDraft,
    run: async (input, context) => {
      const parsed = parseToolInput(MakeWidgetInput, input);
      if (!parsed.ok) return refused(parsed.message);
      const { changes, ...asked } = parsed.data;
      const recipe: WidgetRecipe = { schemaVersion: 1, ...asked };
      const found = await options.reads.find(context.conversationId, recipe.reading.tool);
      if ("refused" in found) return refused(`"${recipe.reading.tool}" ${refusals[found.refused]}`);
      const clock = await options.clock();
      const signal = AbortSignal.any([context.signal, AbortSignal.timeout(readTimeoutMs)]);
      const answer = await options.reads.read(found.tool, readingInput(recipe, clock), signal).catch(() => null);
      if (!answer) return refused("The app did not answer. Try once more, and tell the person if it fails again.");
      if (answer.needsAuth)
        return refused(
          `${found.tool.connectorName} needs the person to sign in again. Call ${recipe.reading.tool} yourself so the card shows, then make the widget.`,
        );
      if (answer.isError) return refused(`The reading failed: ${answer.output.slice(0, 600)}`);
      const filled = fillWidget(recipe, answer.output, clock);
      const fields = filled.fields.length > 0 ? ` Fields of a row: ${filled.fields.join(", ")}.` : "";
      if (!filled.view || filled.problems.length > 0)
        return refused(
          `The widget is not in the answer yet. ${filled.problems.join(" ")}${fields} Fix the recipe and call again.`,
        );
      const id = newId("wg");
      const changed = changes ? await options.earlier(context.conversationId, changes) : null;
      const part: WidgetPart = {
        type: "widget",
        id,
        status: "ready",
        title: recipe.title,
        recipe,
        view: filled.view,
        source: found.tool.connectorName.slice(0, 80),
        family: changed?.family ?? changed?.id ?? id,
        forPhone: found.tool.feedsWidgets !== null,
      };
      const leftOut = filled.leftOut.length > 0 ? `\nNo room, so left out: ${filled.leftOut.join(", ")}.` : "";
      return {
        output: `The widget is in the answer, with what the app says now. Its id is ${id}. ${part.forPhone ? withButton : withoutButton} From ${filled.rows} rows it shows:\n${inWords(filled.view)}${leftOut}`,
        isError: false,
        parts: [part],
      };
    },
  };
}
