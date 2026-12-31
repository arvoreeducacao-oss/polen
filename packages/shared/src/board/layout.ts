import dagre from "@dagrejs/dagre";
import type { Box, Point } from "./geometry.ts";

export type LayoutDirection = "TB" | "BT" | "LR" | "RL";

export type LayoutNode = { key: string; width: number; height: number; cluster?: string };
export type LayoutEdge = { key: string; from: string; to: string; labelWidth: number; labelHeight: number };
export type LayoutCluster = { key: string; parent?: string; titleSpace: number };

export type LayoutResult = {
  nodes: Map<string, Box>;
  edges: Map<string, Point[]>;
  clusters: Map<string, Box>;
};

export const clusterPadding = 24;
const gridGap = 40;
const blockGap = 80;

export function layoutGraph(input: {
  direction: LayoutDirection;
  nodes: readonly LayoutNode[];
  edges: readonly LayoutEdge[];
  clusters: readonly LayoutCluster[];
}): LayoutResult {
  const graph = new dagre.graphlib.Graph({ multigraph: true, compound: true });
  const hasClusters = input.clusters.length > 0;
  graph.setGraph({
    rankdir: input.direction,
    nodesep: hasClusters ? 80 : 60,
    ranksep: hasClusters ? 110 : 90,
    edgesep: 24,
    marginx: 0,
    marginy: 0,
  });
  graph.setDefaultEdgeLabel(() => ({}));
  const clusterKeys = new Set(input.clusters.map((cluster) => cluster.key));
  for (const cluster of input.clusters) graph.setNode(cluster.key, {});
  for (const cluster of input.clusters) {
    if (cluster.parent && clusterKeys.has(cluster.parent)) graph.setParent(cluster.key, cluster.parent);
  }
  for (const node of input.nodes) {
    graph.setNode(node.key, { width: node.width, height: node.height });
    if (node.cluster && clusterKeys.has(node.cluster)) graph.setParent(node.key, node.cluster);
  }
  const nodeKeys = new Set(input.nodes.map((node) => node.key));
  for (const edge of input.edges) {
    if (!nodeKeys.has(edge.from) || !nodeKeys.has(edge.to)) continue;
    graph.setEdge(
      edge.from,
      edge.to,
      edge.labelWidth > 0 ? { width: edge.labelWidth, height: edge.labelHeight, labelpos: "c" } : {},
      edge.key,
    );
  }
  dagre.layout(graph);

  const nodes = new Map<string, Box>();
  for (const node of input.nodes) {
    const placed = graph.node(node.key) as { x: number; y: number } | undefined;
    if (!placed) continue;
    nodes.set(node.key, {
      x: Math.round(placed.x - node.width / 2),
      y: Math.round(placed.y - node.height / 2),
      width: node.width,
      height: node.height,
    });
  }
  const edges = new Map<string, Point[]>();
  for (const edge of input.edges) {
    const routed = graph.edge({ v: edge.from, w: edge.to, name: edge.key }) as { points?: Point[] } | undefined;
    if (routed?.points)
      edges.set(
        edge.key,
        routed.points.map((point) => ({ x: point.x, y: point.y })),
      );
  }
  const clusters = new Map<string, Box>();
  for (const cluster of input.clusters) {
    const placed = graph.node(cluster.key) as { x?: number; y?: number; width?: number; height?: number } | undefined;
    if (!placed || placed.x === undefined || placed.y === undefined || !placed.width || !placed.height) continue;
    clusters.set(cluster.key, {
      x: Math.round(placed.x - placed.width / 2 - clusterPadding),
      y: Math.round(placed.y - placed.height / 2 - clusterPadding - cluster.titleSpace),
      width: Math.round(placed.width + clusterPadding * 2),
      height: Math.round(placed.height + clusterPadding * 2 + cluster.titleSpace),
    });
  }
  return { nodes, edges, clusters };
}

function gridOf(nodes: readonly LayoutNode[], origin: Point): Map<string, Box> {
  const placed = new Map<string, Box>();
  if (nodes.length === 0) return placed;
  const columns = Math.max(1, Math.ceil(Math.sqrt(nodes.length)));
  const cellWidth = Math.max(...nodes.map((node) => node.width));
  let y = origin.y;
  for (let row = 0; row * columns < nodes.length; row += 1) {
    const slice = nodes.slice(row * columns, row * columns + columns);
    const rowHeight = Math.max(...slice.map((node) => node.height));
    slice.forEach((node, column) => {
      placed.set(node.key, { x: origin.x + column * (cellWidth + gridGap), y, width: node.width, height: node.height });
    });
    y += rowHeight + gridGap;
  }
  return placed;
}

export function layoutGrid(input: {
  nodes: readonly LayoutNode[];
  clusters: readonly LayoutCluster[];
}): Pick<LayoutResult, "nodes" | "clusters"> {
  const nodes = new Map<string, Box>();
  const clusters = new Map<string, Box>();
  let x = 0;
  for (const cluster of input.clusters) {
    const members = input.nodes.filter((node) => node.cluster === cluster.key);
    const top = clusterPadding + cluster.titleSpace;
    const grid = gridOf(members, { x: x + clusterPadding, y: top });
    for (const [key, box] of grid) nodes.set(key, box);
    const boxes = [...grid.values()];
    const right = boxes.length ? Math.max(...boxes.map((box) => box.x + box.width)) : x + clusterPadding + 160;
    const bottom = boxes.length ? Math.max(...boxes.map((box) => box.y + box.height)) : top + 100;
    clusters.set(cluster.key, { x, y: 0, width: right + clusterPadding - x, height: bottom + clusterPadding });
    x = right + clusterPadding + blockGap;
  }
  const clusterKeys = new Set(input.clusters.map((cluster) => cluster.key));
  const loose = input.nodes.filter((node) => !node.cluster || !clusterKeys.has(node.cluster));
  for (const [key, box] of gridOf(loose, { x, y: 0 })) nodes.set(key, box);
  return { nodes, clusters };
}
