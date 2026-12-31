import { parse, register } from "pele/core";
import flowchart from "pele/diagrams/flowchart";
import sequence from "pele/diagrams/sequence";
import state from "pele/diagrams/state";
import { z } from "zod";
import type { BoardDraft, DraftCluster, DraftEdge, DraftNode } from "./build.ts";
import type { LayoutDirection } from "./layout.ts";
import { measureText, wrapText } from "./text.ts";

export const maxMermaidLength = 50_000;
const maxMermaidEdges = 500;

let registered = false;

function ensureRegistered(): void {
  if (registered) return;
  register(flowchart, state, sequence);
  registered = true;
}

const entities: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', "#39": "'", apos: "'", nbsp: " " };

export function cleanMermaidLabel(text: string | undefined): string {
  if (!text) return "";
  return text
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<[^>]*>/g, "")
    .replace(/&(amp|lt|gt|quot|#39|apos|nbsp);/g, (_match, name: string) => entities[name] ?? "")
    .replace(/\*\*|__|`/g, "")
    .split("\n")
    .map((line) => line.trim())
    .join("\n")
    .trim();
}

function direction(value: string | undefined): LayoutDirection {
  const upper = (value ?? "").toUpperCase();
  if (upper === "LR" || upper === "RL" || upper === "BT") return upper;
  return "TB";
}

const hexColor = /^#[0-9a-fA-F]{3,8}$/;

function styleColors(styles: readonly string[]): { fill?: string; stroke?: string; dashed?: boolean } {
  const result: { fill?: string; stroke?: string; dashed?: boolean } = {};
  for (const style of styles) {
    const [name, raw] = style.split(":").map((part) => part.trim());
    const value = raw?.replace(/;$/, "");
    if (!name || !value) continue;
    if (name === "fill" && hexColor.test(value)) result.fill = value.toLowerCase();
    if (name === "stroke" && hexColor.test(value)) result.stroke = value.toLowerCase();
    if (name === "stroke-dasharray") result.dashed = true;
  }
  return result;
}

const FlowNode = z.looseObject({
  id: z.string(),
  text: z.string().optional(),
  type: z.string().optional(),
  styles: z.array(z.string()).default([]),
  classes: z.array(z.string()).default([]),
});
const FlowEdge = z.looseObject({
  start: z.string(),
  end: z.string(),
  type: z.string().optional(),
  text: z.string().default(""),
  stroke: z.string().optional(),
});
const FlowSubgraph = z.looseObject({ id: z.string(), nodes: z.array(z.string()), title: z.string().default("") });
const FlowchartModel = z.looseObject({
  type: z.literal("flowchart"),
  direction: z.string().optional(),
  nodes: z.map(z.string(), FlowNode),
  edges: z.array(FlowEdge),
  subgraphs: z.array(FlowSubgraph).default([]),
  classes: z.map(z.string(), z.looseObject({ styles: z.array(z.string()).default([]) })).default(new Map()),
});

type StateStatement = {
  stmt: string;
  id?: string;
  type?: string;
  description?: string | string[];
  descriptions?: string[];
  doc?: StateStatement[];
  start?: boolean;
  note?: { position?: string; text: string };
  state1?: StateStatement;
  state2?: StateStatement;
  value?: string;
};
const StateStatement: z.ZodType<StateStatement> = z.lazy(() =>
  z.looseObject({
    stmt: z.string(),
    id: z.string().optional(),
    type: z.string().optional(),
    description: z.union([z.string(), z.array(z.string())]).optional(),
    descriptions: z.array(z.string()).optional(),
    doc: z
      .array(
        z
          .union([StateStatement, z.string()])
          .transform((item): StateStatement => (typeof item === "string" ? { stmt: "text" } : item)),
      )
      .optional(),
    start: z.boolean().optional(),
    note: z.looseObject({ position: z.string().optional(), text: z.string() }).optional(),
    state1: StateStatement.optional(),
    state2: StateStatement.optional(),
    value: z.string().optional(),
  }),
);
const StateModel = z.looseObject({
  type: z.literal("state"),
  direction: z.string().optional(),
  rootDoc: z.array(
    z
      .union([StateStatement, z.string()])
      .transform((item): StateStatement => (typeof item === "string" ? { stmt: "text" } : item)),
  ),
  states: z.map(z.string(), z.looseObject({ description: z.union([z.string(), z.array(z.string())]).optional() })),
});

const SequenceModel = z.looseObject({
  type: z.literal("sequence"),
  actors: z.map(z.string(), z.looseObject({ description: z.string().optional(), type: z.string().optional() })),
  messages: z.array(
    z.looseObject({
      from: z.string().optional(),
      to: z.string().optional(),
      message: z.union([z.string(), z.looseObject({ text: z.string() })]).optional(),
      type: z.number().optional(),
      placement: z.number().optional(),
    }),
  ),
});

function flowchartDraft(model: z.infer<typeof FlowchartModel>): BoardDraft {
  const clusterKeys = new Set(model.subgraphs.map((subgraph) => subgraph.id));
  const parentOf = new Map<string, string>();
  for (const subgraph of model.subgraphs) {
    for (const member of subgraph.nodes) if (!parentOf.has(member)) parentOf.set(member, subgraph.id);
  }
  const clusters: DraftCluster[] = model.subgraphs.map((subgraph) => {
    const parent = parentOf.get(subgraph.id);
    return {
      key: subgraph.id,
      title: cleanMermaidLabel(subgraph.title || subgraph.id),
      render: "box",
      ...(parent ? { parent } : {}),
    };
  });
  const nodes: DraftNode[] = [];
  for (const node of model.nodes.values()) {
    if (clusterKeys.has(node.id)) continue;
    const classStyles = node.classes.flatMap((name) => model.classes.get(name)?.styles ?? []);
    const colors = styleColors([...classStyles, ...node.styles]);
    const type = node.type ?? "square";
    const kind =
      type === "diamond" ? "diamond" : ["circle", "doublecircle", "ellipse"].includes(type) ? "ellipse" : "rectangle";
    const cluster = parentOf.get(node.id);
    nodes.push({
      key: node.id,
      kind,
      text: cleanMermaidLabel(node.text ?? node.id),
      rounded: kind !== "rectangle" || ["round", "stadium"].includes(type),
      ...colors,
      ...(cluster ? { cluster } : {}),
    });
  }
  const edges: DraftEdge[] = model.edges.map((edge, index) => {
    const type = edge.type ?? "arrow_point";
    const head = type.endsWith("cross")
      ? "bar"
      : type.endsWith("circle")
        ? "circle"
        : type.endsWith("point")
          ? "arrow"
          : null;
    return {
      key: `e${index + 1}`,
      kind: "arrow",
      from: edge.start,
      to: edge.end,
      text: cleanMermaidLabel(edge.text),
      style: edge.stroke === "dotted" ? "dashed" : "solid",
      thick: edge.stroke === "thick",
      hidden: edge.stroke === "invisible",
      startArrowhead: type.startsWith("double_") ? head : null,
      endArrowhead: head,
    };
  });
  return { direction: direction(model.direction), nodes, edges, clusters };
}

function stateText(statement: StateStatement): string {
  const description = Array.isArray(statement.description) ? statement.description.join("\n") : statement.description;
  return cleanMermaidLabel(description || statement.descriptions?.join("\n") || statement.id || "");
}

function stateDraft(model: z.infer<typeof StateModel>): BoardDraft {
  const nodes = new Map<string, DraftNode>();
  const clusters = new Map<string, DraftCluster>();
  const edges: DraftEdge[] = [];
  const pseudoKey = (statement: StateStatement, parent: string | undefined) =>
    `${parent ?? "root"}_${statement.start ? "start" : "end"}`;

  const ensureState = (statement: StateStatement, parent: string | undefined): string | null => {
    if (statement.start !== undefined) {
      const key = pseudoKey(statement, parent);
      if (!nodes.has(key)) {
        nodes.set(key, {
          key,
          kind: statement.start ? "start" : "end",
          text: "",
          ...(parent ? { cluster: parent } : {}),
        });
      }
      return key;
    }
    const id = statement.id;
    if (!id) return null;
    if (clusters.has(id)) return id;
    const existing = nodes.get(id);
    const declared = model.states.get(id)?.description;
    const text = stateText({ ...statement, description: statement.description || declared || undefined });
    if (existing) {
      if (text && text !== id) existing.text = text;
      return id;
    }
    const type = statement.type ?? "default";
    const kind = type === "choice" ? "diamond" : "rectangle";
    nodes.set(id, {
      key: id,
      kind,
      text: type === "fork" || type === "join" ? "" : text,
      ...(type === "fork" || type === "join" ? { width: 120, height: 10, fill: "#1e1e1e", rounded: false } : {}),
      ...(type === "choice" ? { width: 60, height: 60, text: "" } : {}),
      ...(parent ? { cluster: parent } : {}),
    });
    return id;
  };

  const walk = (statements: readonly StateStatement[], parent: string | undefined) => {
    for (const statement of statements) {
      if (statement.stmt === "state" && statement.id && statement.doc) {
        if (!clusters.has(statement.id)) {
          nodes.delete(statement.id);
          clusters.set(statement.id, {
            key: statement.id,
            title: stateText(statement),
            render: "box",
            ...(parent ? { parent } : {}),
          });
        }
        walk(statement.doc, statement.id);
        continue;
      }
      if (statement.stmt === "state") {
        const key = ensureState(statement, parent);
        if (key && statement.note?.text) {
          const noteKey = `${key}_note`;
          nodes.set(noteKey, {
            key: noteKey,
            kind: "sticky",
            text: cleanMermaidLabel(statement.note.text),
            ...(parent ? { cluster: parent } : {}),
          });
          edges.push({ key: `${noteKey}_link`, kind: "line", from: noteKey, to: key, style: "dashed" });
        }
        continue;
      }
      if (statement.stmt === "relation" && statement.state1 && statement.state2) {
        const from = ensureState(statement.state1, parent);
        const to = ensureState(statement.state2, parent);
        if (!from || !to) continue;
        edges.push({
          key: `t${edges.length + 1}`,
          kind: "arrow",
          from,
          to,
          text: cleanMermaidLabel(
            Array.isArray(statement.description) ? statement.description.join("\n") : statement.description,
          ),
        });
      }
    }
  };
  walk(model.rootDoc, undefined);
  const dirStatement = model.rootDoc.find((statement) => statement.stmt === "dir");
  return {
    direction: direction(dirStatement?.value ?? model.direction),
    nodes: [...nodes.values()],
    edges,
    clusters: [...clusters.values()],
  };
}

const dottedTypes = new Set([1, 4, 6, 25, 34]);
const openTypes = new Set([5, 6]);
const crossTypes = new Set([3, 4]);
const bidirectionalTypes = new Set([33, 34]);
const plainMessageTypes = new Set([0, 1, 3, 4, 5, 6, 24, 25, 33, 34]);

function sequenceDraft(model: z.infer<typeof SequenceModel>): BoardDraft {
  const columnGap = 280;
  const participantHeight = 64;
  const actorKeys = [...model.actors.keys()];
  const centers = new Map(actorKeys.map((key, index) => [key, index * columnGap + 100]));
  const nodes: DraftNode[] = [];
  const edges: DraftEdge[] = [];
  for (const [key, actor] of model.actors) {
    const text = cleanMermaidLabel(actor.description || key);
    const size = measureText(text, 20);
    const width = Math.max(150, size.width + 40);
    nodes.push({
      key,
      kind: "rectangle",
      text,
      x: (centers.get(key) ?? 0) - width / 2,
      y: 0,
      width,
      height: participantHeight,
      color: actor.type === "actor" ? "blue" : "green",
    });
  }
  let y = participantHeight + 60;
  model.messages.forEach((message, index) => {
    const type = message.type ?? 0;
    const text = cleanMermaidLabel(typeof message.message === "string" ? message.message : message.message?.text);
    const from = message.from ? centers.get(message.from) : undefined;
    const to = message.to ? centers.get(message.to) : undefined;
    if (type === 2 && from !== undefined) {
      const wrapped = wrapText(text, 220, 18);
      const size = measureText(wrapped, 18);
      const right = to ?? from;
      const span = message.placement === 2 ? Math.abs(right - from) + 160 : Math.max(180, size.width + 40);
      const width = Math.max(180, span);
      const x =
        message.placement === 0 ? from - width - 20 : message.placement === 1 ? from + 20 : Math.min(from, right) - 80;
      const height = Math.max(60, size.height + 32);
      nodes.push({ key: `note${index + 1}`, kind: "sticky", text, x, y, width, height, fontSize: 18 });
      y += height + 30;
      return;
    }
    if (!plainMessageTypes.has(type) || from === undefined || to === undefined) return;
    const label = text ? measureText(wrapText(text, 220, 16), 16) : { width: 0, height: 0 };
    y += label.height;
    const points =
      from === to
        ? [
            { x: from, y },
            { x: from + 70, y },
            { x: from + 70, y: y + 36 },
            { x: from + 4, y: y + 36 },
          ]
        : [
            { x: from, y },
            { x: to, y },
          ];
    edges.push({
      key: `m${index + 1}`,
      kind: "arrow",
      points,
      text,
      style: dottedTypes.has(type) ? "dashed" : "solid",
      startArrowhead: bidirectionalTypes.has(type) ? "arrow" : null,
      endArrowhead: openTypes.has(type) ? null : crossTypes.has(type) ? "bar" : "arrow",
    });
    y += from === to ? 86 : 56;
  });
  for (const key of actorKeys) {
    const x = centers.get(key) ?? 0;
    edges.push({
      key: `${key}_lifeline`,
      kind: "line",
      points: [
        { x, y: participantHeight + 8 },
        { x, y: y + 20 },
      ],
      style: "dashed",
      color: "gray",
    });
  }
  return {
    direction: "TB",
    nodes,
    edges: [...edges.filter((edge) => edge.kind === "line"), ...edges.filter((edge) => edge.kind !== "line")],
    clusters: [],
  };
}

export type MermaidDraftResult = { ok: true; draft: BoardDraft } | { ok: false; error: string };

export function mermaidToDraft(source: string): MermaidDraftResult {
  if (source.length > maxMermaidLength)
    return { ok: false, error: "The Mermaid diagram is longer than 50,000 characters." };
  ensureRegistered();
  let model: unknown;
  try {
    model = parse(source, { maxEdges: maxMermaidEdges, limit: maxMermaidLength });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (
      message.includes("not supported") ||
      message.includes("not registered") ||
      message.includes("No diagram type")
    ) {
      return {
        ok: false,
        error:
          "Only Mermaid flowchart, stateDiagram and sequenceDiagram can be drawn on a board. Send a list of elements for anything else.",
      };
    }
    return { ok: false, error: `The Mermaid diagram does not parse: ${message.slice(0, 400)}` };
  }
  const type = (model as { type?: unknown } | null)?.type;
  const schema =
    type === "flowchart" ? FlowchartModel : type === "state" ? StateModel : type === "sequence" ? SequenceModel : null;
  if (!schema) {
    return {
      ok: false,
      error:
        "Only Mermaid flowchart, stateDiagram and sequenceDiagram can be drawn on a board. Send a list of elements for anything else.",
    };
  }
  const parsed = schema.safeParse(model);
  if (!parsed.success) return { ok: false, error: "The Mermaid diagram could not be read." };
  const data = parsed.data;
  if (data.type === "flowchart") return { ok: true, draft: flowchartDraft(data) };
  if (data.type === "state") return { ok: true, draft: stateDraft(data) };
  return { ok: true, draft: sequenceDraft(data) };
}
