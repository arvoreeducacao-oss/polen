import {
  type BoardIdAllocator,
  boardPalette,
  makeArrow,
  makeFrame,
  makeFreedraw,
  makeImage,
  makeLine,
  makeShape,
  makeText,
  stickyMarker,
  touch,
  type BoardColorName,
  type BoardIdentity,
} from "./elements.ts";
import {
  boundTextMaxWidth,
  boundTextPadding,
  centerOf,
  elementBounds,
  labelAnchor,
  routeLinear,
  simplifyPolyline,
  toRelativePoints,
  unionBounds,
  type Box,
  type BoxShape,
  type Point,
} from "./geometry.ts";
import {
  clusterPadding,
  layoutGraph,
  layoutGrid,
  type LayoutCluster,
  type LayoutDirection,
  type LayoutNode,
} from "./layout.ts";
import { boardInk, isShapeElement, type BoardArrowElement, type BoardElement } from "./scene.ts";
import { balancedWrap, measureText, wrapText } from "./text.ts";

export type DraftNodeKind = "rectangle" | "ellipse" | "diamond" | "sticky" | "text" | "start" | "end" | "image";

export type DraftNode = {
  key: string;
  kind: DraftNodeKind;
  text: string;
  color?: BoardColorName;
  fill?: string;
  stroke?: string;
  rounded?: boolean;
  dashed?: boolean;
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  cluster?: string;
  fontSize?: number;
  fileId?: string;
};

export type DraftEdge = {
  key: string;
  kind: "arrow" | "line";
  from?: string;
  to?: string;
  points?: Point[];
  text?: string;
  style?: "solid" | "dashed" | "dotted";
  thick?: boolean;
  startArrowhead?: BoardArrowElement["startArrowhead"];
  endArrowhead?: BoardArrowElement["endArrowhead"];
  color?: BoardColorName;
  hidden?: boolean;
};

export type DraftCluster = {
  key: string;
  title: string;
  render: "frame" | "box";
  parent?: string;
  color?: BoardColorName;
  x?: number;
  y?: number;
  width?: number;
  height?: number;
};

export type DraftDrawing = {
  key: string;
  points: Point[];
  color?: BoardColorName;
  cluster?: string;
};

export type BoardDraft = {
  direction: LayoutDirection;
  nodes: DraftNode[];
  edges: DraftEdge[];
  clusters: DraftCluster[];
  drawings?: DraftDrawing[];
};

export type BuildContext = {
  identity: BoardIdentity;
  allocator: BoardIdAllocator;
  existing: Map<string, BoardElement>;
  origin?: Point;
};

export type BuildResult = {
  elements: BoardElement[];
  ids: Map<string, string>;
  touched: Set<string>;
};

const nodeFontSize = 20;
const labelFontSize = 16;
const clusterTitleSpace = 32;
const stickyWidth = 220;

function defaultColor(kind: DraftNodeKind): BoardColorName | null {
  if (kind === "diamond" || kind === "sticky") return "yellow";
  if (kind === "rectangle" || kind === "ellipse") return "green";
  return null;
}

function nodeText(node: DraftNode): string {
  const fontSize = node.fontSize ?? nodeFontSize;
  if (node.kind === "sticky")
    return wrapText(node.text, (node.width ?? stickyWidth) - boundTextPadding * 2 - 16, fontSize);
  if (node.width !== undefined && node.kind !== "text") {
    return wrapText(
      node.text,
      boundTextMaxWidth(
        {
          type: node.kind === "diamond" ? "diamond" : node.kind === "ellipse" ? "ellipse" : "rectangle",
          width: node.width,
        },
        fontSize,
      ),
      fontSize,
    );
  }
  return balancedWrap(node.text, fontSize, node.kind === "diamond" ? 150 : node.kind === "text" ? 480 : 220);
}

function nodeSize(node: DraftNode, text: string): { width: number; height: number } {
  const fontSize = node.fontSize ?? nodeFontSize;
  const measured = measureText(text || " ", fontSize);
  let size: { width: number; height: number };
  switch (node.kind) {
    case "start":
      size = { width: 24, height: 24 };
      break;
    case "end":
      size = { width: 28, height: 28 };
      break;
    case "text":
      size = measured;
      break;
    case "sticky":
      size = { width: stickyWidth, height: Math.max(150, measured.height + 48) };
      break;
    case "ellipse":
      size = {
        width: Math.max(120, (measured.width + 40) * 1.45),
        height: Math.max(70, (measured.height + 24) * 1.45),
      };
      break;
    case "diamond":
      size = {
        width: Math.max(140, 2 * (measured.width + 20) + 30),
        height: Math.max(100, 2 * (measured.height + 12) + 20),
      };
      break;
    default:
      size = { width: Math.max(160, measured.width + 48), height: Math.max(70, measured.height + 36) };
  }
  return {
    width: Math.round(node.width ?? size.width),
    height: Math.round(node.height ?? size.height),
  };
}

function clusterAncestors(clusters: Map<string, DraftCluster>, key: string | undefined): string[] {
  const chain: string[] = [];
  let current = key ? clusters.get(key) : undefined;
  while (current && !chain.includes(current.key)) {
    chain.push(current.key);
    current = current.parent ? clusters.get(current.parent) : undefined;
  }
  return chain;
}

function placeText(
  container: Box & { type: BoardElement["type"] },
  size: { width: number; height: number },
  verticalAlign: "top" | "middle",
): Point {
  if (verticalAlign === "top") {
    return { x: container.x + boundTextPadding + 8, y: container.y + boundTextPadding + 4 };
  }
  const center = centerOf(container);
  return { x: center.x - size.width / 2, y: center.y - size.height / 2 };
}

function selfLoop(box: Box): Point[] {
  const right = box.x + box.width;
  const top = box.y;
  return [
    { x: right + 40, y: top + box.height * 0.35 },
    { x: right + 40, y: top - 40 },
    { x: box.x + box.width * 0.6, y: top - 40 },
  ];
}

export function buildBoard(draft: BoardDraft, context: BuildContext): BuildResult {
  const { identity, allocator, existing } = context;
  const draftClusters: DraftCluster[] = draft.clusters.map((cluster) => {
    if (cluster.render !== "frame" || cluster.parent === undefined) return cluster;
    const { parent: _parent, ...rest } = cluster;
    return rest;
  });
  const clusters = new Map(draftClusters.map((cluster) => [cluster.key, cluster]));
  const texts = new Map(draft.nodes.map((node) => [node.key, nodeText(node)]));
  const sizes = new Map(draft.nodes.map((node) => [node.key, nodeSize(node, texts.get(node.key) ?? "")]));

  const placedNodes = new Map<string, Box>();
  const placedClusters = new Map<string, Box>();
  const routes = new Map<string, Point[]>();
  for (const node of draft.nodes) {
    const size = sizes.get(node.key);
    if (size && node.x !== undefined && node.y !== undefined)
      placedNodes.set(node.key, { x: node.x, y: node.y, ...size });
  }
  for (const cluster of draftClusters) {
    if (cluster.x !== undefined && cluster.y !== undefined && cluster.width && cluster.height) {
      placedClusters.set(cluster.key, { x: cluster.x, y: cluster.y, width: cluster.width, height: cluster.height });
    }
  }

  const floating = draft.nodes.filter((node) => !placedNodes.has(node.key));
  if (floating.length > 0) {
    const floatingKeys = new Set(floating.map((node) => node.key));
    const layoutNodes: LayoutNode[] = floating.map((node) => ({
      key: node.key,
      ...(sizes.get(node.key) ?? { width: 160, height: 70 }),
      ...(node.cluster && clusters.has(node.cluster) && !placedClusters.has(node.cluster)
        ? { cluster: node.cluster }
        : {}),
    }));
    const usedClusters = new Set(layoutNodes.flatMap((node) => clusterAncestors(clusters, node.cluster)));
    const layoutClusters: LayoutCluster[] = draftClusters
      .filter((cluster) => usedClusters.has(cluster.key) && !placedClusters.has(cluster.key))
      .map((cluster) => ({
        key: cluster.key,
        ...(cluster.parent ? { parent: cluster.parent } : {}),
        titleSpace: cluster.render === "box" ? clusterTitleSpace : 0,
      }));
    const layoutEnd = (key: string | undefined): string | null => {
      if (!key) return null;
      if (floatingKeys.has(key)) return key;
      if (!clusters.has(key)) return null;
      return layoutNodes.find((node) => clusterAncestors(clusters, node.cluster).includes(key))?.key ?? null;
    };
    const layoutEdges = draft.edges.flatMap((edge) => {
      const from = layoutEnd(edge.from);
      const to = layoutEnd(edge.to);
      if (!from || !to || from === to) return [];
      const label = edge.text ? measureText(edge.text, labelFontSize) : { width: 0, height: 0 };
      const direct = from === edge.from && to === edge.to;
      return [
        {
          key: direct ? edge.key : `${edge.key}~layout`,
          from,
          to,
          labelWidth: label.width ? label.width + 12 : 0,
          labelHeight: label.height ? label.height + 6 : 0,
        },
      ];
    });
    const result =
      layoutEdges.length > 0
        ? layoutGraph({ direction: draft.direction, nodes: layoutNodes, edges: layoutEdges, clusters: layoutClusters })
        : {
            ...layoutGrid({
              nodes: layoutNodes.map((node) => {
                const top = clusterAncestors(clusters, node.cluster).at(-1);
                return top ? { ...node, cluster: top } : node;
              }),
              clusters: layoutClusters.filter((cluster) => !cluster.parent),
            }),
            edges: new Map<string, Point[]>(),
          };
    const block = unionBounds([...result.nodes.values(), ...result.clusters.values()]);
    const fixed = unionBounds([...placedNodes.values(), ...placedClusters.values()]);
    const origin = context.origin ?? (fixed ? { x: fixed.x + fixed.width + 120, y: fixed.y } : { x: 0, y: 0 });
    const shift = block ? { x: origin.x - block.x, y: origin.y - block.y } : { x: 0, y: 0 };
    const move = (box: Box): Box => ({ ...box, x: Math.round(box.x + shift.x), y: Math.round(box.y + shift.y) });
    for (const [key, box] of result.nodes) placedNodes.set(key, move(box));
    for (const [key, box] of result.clusters) placedClusters.set(key, move(box));
    for (const [key, points] of result.edges) {
      routes.set(
        key,
        points.map((point) => ({ x: point.x + shift.x, y: point.y + shift.y })),
      );
    }
  }

  const pendingClusters = draftClusters.filter((cluster) => !placedClusters.has(cluster.key));
  for (let pass = 0; pass < pendingClusters.length + 1; pass += 1) {
    for (const cluster of pendingClusters) {
      if (placedClusters.has(cluster.key)) continue;
      const members = [
        ...draft.nodes.filter((node) => node.cluster === cluster.key).map((node) => placedNodes.get(node.key)),
        ...draftClusters.filter((child) => child.parent === cluster.key).map((child) => placedClusters.get(child.key)),
      ].filter((box): box is Box => box !== undefined);
      const bounds = unionBounds(members);
      if (!bounds) continue;
      const titleSpace = cluster.render === "box" ? clusterTitleSpace : 0;
      placedClusters.set(cluster.key, {
        x: bounds.x - clusterPadding,
        y: bounds.y - clusterPadding - titleSpace,
        width: bounds.width + clusterPadding * 2,
        height: bounds.height + clusterPadding * 2 + titleSpace,
      });
    }
  }

  for (const cluster of draftClusters) {
    if (placedClusters.has(cluster.key)) continue;
    const everything = unionBounds([...placedNodes.values(), ...placedClusters.values()]);
    placedClusters.set(cluster.key, {
      x: cluster.x ?? (everything ? everything.x + everything.width + 120 : 0),
      y: cluster.y ?? (everything ? everything.y : 0),
      width: cluster.width ?? 480,
      height: cluster.height ?? 320,
    });
  }

  const ids = new Map<string, string>();
  for (const cluster of draftClusters) ids.set(cluster.key, allocator.claim(cluster.key));
  for (const node of draft.nodes) ids.set(node.key, allocator.claim(node.key));

  const elements: BoardElement[] = [];
  const created = new Map<string, BoardElement>();
  const touched = new Set<string>();
  const frameOf = (clusterKey: string | undefined): string | null => {
    const top = clusterAncestors(clusters, clusterKey).find((key) => clusters.get(key)?.render === "frame");
    return top ? (ids.get(top) ?? null) : null;
  };

  const sortedClusters = [...draftClusters].sort(
    (left, right) => clusterAncestors(clusters, left.key).length - clusterAncestors(clusters, right.key).length,
  );
  for (const cluster of sortedClusters) {
    const box = placedClusters.get(cluster.key);
    const id = ids.get(cluster.key);
    if (!box || !id) continue;
    if (cluster.render === "frame") {
      const frame = makeFrame({ id, ...box, name: cluster.title || null }, identity);
      elements.push(frame);
      created.set(id, frame);
      continue;
    }
    const palette = cluster.color ? boardPalette[cluster.color] : null;
    const rectangle = makeShape(
      "rectangle",
      {
        id,
        ...box,
        strokeColor: palette?.stroke ?? "#868e96",
        backgroundColor: palette ? palette.fill : "transparent",
        strokeStyle: "dashed",
        strokeWidth: 1,
        roughness: 0,
        frameId: frameOf(cluster.parent),
      },
      identity,
    );
    elements.push(rectangle);
    created.set(id, rectangle);
    if (cluster.title) {
      const size = measureText(cluster.title, nodeFontSize);
      const position = placeText({ ...box, type: "rectangle" }, size, "top");
      const title = makeText(
        {
          id: allocator.claim(`${id}_title`),
          ...position,
          ...size,
          text: cluster.title,
          strokeColor: palette?.stroke ?? "#495057",
          textAlign: "left",
          verticalAlign: "top",
          containerId: id,
          frameId: frameOf(cluster.parent),
        },
        identity,
      );
      rectangle.boundElements = [{ id: title.id, type: "text" }];
      elements.push(title);
      created.set(title.id, title);
    }
  }

  for (const node of draft.nodes) {
    const box = placedNodes.get(node.key);
    const id = ids.get(node.key);
    if (!box || !id) continue;
    const text = texts.get(node.key) ?? "";
    const frameId = frameOf(node.cluster);
    const colorName = node.color ?? defaultColor(node.kind);
    const palette = colorName ? boardPalette[colorName] : null;
    if (node.kind === "image") {
      const element = makeImage({ id, ...box, fileId: node.fileId ?? "", frameId }, identity);
      elements.push(element);
      created.set(id, element);
      continue;
    }
    if (node.kind === "text") {
      const element = makeText(
        {
          id,
          ...box,
          text,
          originalText: node.text,
          fontSize: node.fontSize ?? nodeFontSize,
          strokeColor: node.stroke ?? palette?.stroke ?? boardInk,
          frameId,
        },
        identity,
      );
      elements.push(element);
      created.set(id, element);
      continue;
    }
    const sticky = node.kind === "sticky";
    const marker = node.kind === "start" || node.kind === "end";
    const shapeType = node.kind === "diamond" ? "diamond" : node.kind === "ellipse" || marker ? "ellipse" : "rectangle";
    const shape = makeShape(
      shapeType,
      {
        id,
        ...box,
        strokeColor: node.stroke ?? (sticky ? (palette?.stickyStroke ?? "#e5d27a") : boardInk),
        backgroundColor: marker ? boardInk : (node.fill ?? (sticky ? palette?.sticky : palette?.fill) ?? "transparent"),
        strokeWidth: node.kind === "end" ? 4 : sticky ? 1 : 2,
        strokeStyle: node.dashed ? "dashed" : "solid",
        roughness: sticky || marker ? 0 : 1,
        frameId,
        ...(sticky ? { customData: { polen: stickyMarker, moss: stickyMarker } } : {}),
        rounded: sticky ? false : (node.rounded ?? true),
      },
      identity,
    );
    elements.push(shape);
    created.set(id, shape);
    if (!text || marker) continue;
    const fontSize = node.fontSize ?? nodeFontSize;
    const size = measureText(text, fontSize);
    const position = placeText({ ...box, type: shapeType }, size, "middle");
    const label = makeText(
      {
        id: allocator.claim(`${id}_text`),
        ...position,
        ...size,
        text,
        originalText: node.text,
        fontSize,
        textAlign: "center",
        verticalAlign: "middle",
        containerId: id,
        frameId,
      },
      identity,
    );
    shape.boundElements = [{ id: label.id, type: "text" }];
    elements.push(label);
    created.set(label.id, label);
  }

  const resolve = (key: string | undefined): BoardElement | null => {
    if (!key) return null;
    const id = ids.get(key);
    if (id) return created.get(id) ?? null;
    return existing.get(key) ?? null;
  };
  const bindable = (element: BoardElement | null): BoxShape | null => {
    if (!element) return null;
    if (element.type === "arrow" || element.type === "line" || element.type === "freedraw") return null;
    return { ...elementBounds(element), type: element.type };
  };

  for (const edge of draft.edges) {
    if (edge.hidden) continue;
    const start = resolve(edge.from);
    const end = resolve(edge.to);
    const startShape = bindable(start);
    const endShape = bindable(end);
    const explicit = edge.points ?? [];
    if (!startShape && explicit.length === 0) continue;
    if (!endShape && explicit.length === 0) continue;
    const route = routes.get(edge.key);
    let waypoints: Point[] = [];
    if (explicit.length > 2) waypoints = explicit.slice(1, -1);
    else if (route && route.length > 2) waypoints = simplifyPolyline(route).slice(1, -1);
    else if (startShape && start && end && start.id === end.id) waypoints = selfLoop(startShape);
    const startPoint = explicit[0] ?? (startShape ? centerOf(startShape) : { x: 0, y: 0 });
    const endPoint = explicit[explicit.length - 1] ?? (endShape ? centerOf(endShape) : startPoint);
    const absolute = routeLinear({ start: startShape, end: endShape, waypoints, startPoint, endPoint });
    const relative = toRelativePoints(absolute);
    const id = allocator.claim(edge.key);
    ids.set(edge.key, id);
    const palette = edge.color ? boardPalette[edge.color] : null;
    const strokeStyle: "solid" | "dashed" | "dotted" = edge.style ?? "solid";
    const common = {
      id,
      ...relative,
      strokeColor: palette?.stroke ?? boardInk,
      strokeStyle,
      strokeWidth: edge.thick ? 4 : 2,
      curved: waypoints.length > 0,
    };
    const linear =
      edge.kind === "line"
        ? makeLine(common, identity)
        : makeArrow(
            {
              ...common,
              startBinding: startShape && start ? { elementId: start.id, focus: 0, gap: 6 } : null,
              endBinding: endShape && end ? { elementId: end.id, focus: 0, gap: 6 } : null,
              startArrowhead: edge.startArrowhead ?? null,
              endArrowhead: edge.endArrowhead === undefined ? "arrow" : edge.endArrowhead,
            },
            identity,
          );
    elements.push(linear);
    created.set(id, linear);
    if (linear.type === "arrow") {
      for (const target of [start, end]) {
        if (
          !target ||
          !(isShapeElement(target) || target.type === "text" || target.type === "frame" || target.type === "image")
        )
          continue;
        const bound = target.boundElements ?? [];
        if (!bound.some((item) => item.id === id)) target.boundElements = [...bound, { id, type: "arrow" }];
        if (!created.has(target.id)) {
          touch(target, identity);
          touched.add(target.id);
        }
      }
    }
    if (edge.text && linear.type === "arrow") {
      const text = wrapText(edge.text, 220, labelFontSize);
      const size = measureText(text, labelFontSize);
      const anchor = labelAnchor(absolute);
      const label = makeText(
        {
          id: allocator.claim(`${id}_label`),
          x: Math.round(anchor.x - size.width / 2),
          y: Math.round(anchor.y - size.height / 2),
          ...size,
          text,
          originalText: edge.text,
          fontSize: labelFontSize,
          textAlign: "center",
          verticalAlign: "middle",
          containerId: id,
        },
        identity,
      );
      linear.boundElements = [{ id: label.id, type: "text" }];
      elements.push(label);
      created.set(label.id, label);
    }
  }

  for (const drawing of draft.drawings ?? []) {
    const id = allocator.claim(drawing.key);
    ids.set(drawing.key, id);
    const palette = drawing.color ? boardPalette[drawing.color] : null;
    const stroke = makeFreedraw(
      {
        id,
        ...toRelativePoints(drawing.points),
        strokeColor: palette?.stroke ?? boardInk,
        frameId: frameOf(drawing.cluster),
      },
      identity,
    );
    elements.push(stroke);
    created.set(id, stroke);
  }

  return { elements, ids, touched };
}
