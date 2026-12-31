import { z } from "zod";
import { ScreenKey, maxScreenHtmlChars, screenKeyOf } from "@polen/shared";
import { planCanvas, type PlannedCanvas } from "./canvas.ts";
import type { ScreenbookStore, StoredObject } from "./store.ts";

const Section = z.object({ id: z.string(), name: z.string(), screens: z.array(z.string()).optional() });
const Project = z.object({ name: z.string(), sections: z.array(Section).default([]), head: z.string().optional() });

const Version = z.object({
  v: z.number().int().positive(),
  proposal: z.string().nullable().optional(),
  at: z.string(),
  by: z.string().optional(),
  width: z.number().optional(),
  height: z.number().optional(),
  parts: z.record(z.string(), z.number()).optional(),
  kept: z.record(z.string(), z.number()).optional(),
});

const Meta = z.object({
  id: z.string(),
  name: z.string(),
  section: z.string(),
  route: z.string().nullable().optional(),
  official: z.number().int().nullable().optional(),
  versions: z.array(Version).default([]),
  variantOf: z.string().nullable().optional(),
  replaces: z.string().nullable().optional(),
  archived: z
    .object({
      by: z.string().optional(),
      at: z.string(),
      reason: z.string().nullable().optional(),
      replacedBy: z.string().nullable().optional(),
    })
    .nullable()
    .optional(),
});

const Approval = z.object({
  by: z.string().optional(),
  at: z.string(),
  replaced: z.number().nullable().optional(),
  reason: z.string().nullable().optional(),
});

const Proposal = z.object({
  id: z.string(),
  title: z.string(),
  status: z.enum(["open", "approved", "archived"]),
  createdBy: z.string().optional(),
  createdAt: z.string(),
  screens: z.record(z.string(), z.number()).default({}),
  approved: z.record(z.string(), Approval).optional(),
  archived: z
    .object({ by: z.string().optional(), at: z.string(), reason: z.string().nullable().optional() })
    .optional(),
});

const Comment = z.object({
  category: z.string().optional(),
  id: z.string(),
  screen: z.string(),
  el: z.string().nullable().optional(),
  els: z.array(z.string()).nullable().optional(),
  point: z.object({ x: z.number(), y: z.number() }).nullable().optional(),
  version: z.number().nullable().optional(),
  author: z.string(),
  login: z.string().optional(),
  kind: z.enum(["human", "agent", "annotation", "guest"]),
  text: z.string(),
  images: z.array(z.object({ file: z.string(), type: z.string() })).optional(),
  replyTo: z.string().nullable().optional(),
  resolved: z.object({ by: z.string().optional(), at: z.string() }).optional(),
  at: z.string(),
});

const PartMeta = z.object({
  id: z.string(),
  versions: z
    .array(
      z.object({
        v: z.number(),
        at: z.string().nullable(),
        by: z.string().nullable().optional(),
        note: z.string().optional(),
      }),
    )
    .default([]),
});
const Sticky = z.object({
  id: z.string(),
  text: z.string(),
  color: z.string().optional(),
  section: z.string().nullable().optional(),
  x: z.number().default(0),
  y: z.number().default(0),
  by: z.string().optional(),
  at: z.string().optional(),
});
const Flow = z.object({
  from: z.string(),
  el: z.string().nullable().optional(),
  to: z.string(),
  label: z.string().nullable().optional(),
});

export type AuthorKind = "person" | "agent" | "guest";

export type DriveStatus = "draft" | "in-review" | "decided" | "delivered" | "closed";

export type PlannedVersion = {
  number: number;
  proposal: string | null;
  at: string;
  author: string;
  width: number;
  height: number;
  parts: Record<string, number>;
  kept: Record<string, number>;
  html: StoredObject | null;
  shot: StoredObject | null;
};

export type PlannedScreen = {
  key: string;
  number: number;
  name: string;
  section: string;
  position: number;
  route: string | null;
  variantOf: string | null;
  replaces: string | null;
  officialVersion: number | null;
  bornIn: string | null;
  archived: { at: string; author: string | null; reason: string | null; replacedBy: string | null } | null;
  versions: PlannedVersion[];
};

export type PlannedProposal = {
  key: string;
  title: string;
  status: DriveStatus;
  createdBy: string | null;
  createdAt: string;
  screens: Record<string, number>;
  approvals: { screen: string; version: number; at: string; author: string | null; reason: string | null }[];
};

export type PlannedComment = z.infer<typeof Comment>;
export type PlannedPart = {
  name: string;
  versions: {
    number: number;
    at: string | null;
    author: string | null;
    note: string | null;
    html: StoredObject | null;
  }[];
};
export type PlannedFlow = z.infer<typeof Flow>;
export type PlannedSticky = z.infer<typeof Sticky>;

export type ProductPlan = {
  product: string;
  title: string;
  headHtml: string;
  sections: { key: string; name: string }[];
  screens: PlannedScreen[];
  proposals: PlannedProposal[];
  comments: { total: number; open: number; annotations: number; images: number };
  parts: { name: string; versions: number }[];
  flows: number;
  stickies: number;
  entries: { comments: PlannedComment[]; parts: PlannedPart[]; flows: PlannedFlow[]; stickies: PlannedSticky[] };
  canvas: PlannedCanvas;
  blobs: { count: number; bytes: number };
  authors: Record<string, { kind: AuthorKind; versions: number; comments: number; login: string | null }>;
  warnings: string[];
};

const proposalStatus: Record<z.infer<typeof Proposal>["status"], DriveStatus> = {
  open: "in-review",
  approved: "delivered",
  archived: "closed",
};

function decode(bytes: Uint8Array | null): string | null {
  return bytes ? new TextDecoder().decode(bytes) : null;
}

function parseJson<T>(schema: z.ZodType<T>, text: string | null): T | null {
  if (text === null) return null;
  try {
    const parsed = schema.safeParse(JSON.parse(text));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

const readConcurrency = 16;

async function readAll(store: ScreenbookStore, keys: string[]): Promise<Map<string, string | null>> {
  const texts = new Map<string, string | null>();
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < keys.length) {
      const key = keys[next];
      next += 1;
      if (key !== undefined) texts.set(key, decode(await store.read(key)));
    }
  };
  await Promise.all(Array.from({ length: Math.min(readConcurrency, keys.length) }, worker));
  return texts;
}

export function authorKindOf(label: string, login: string | null, commentKind?: string): AuthorKind {
  if (commentKind === "guest") return "guest";
  if (commentKind === "human" || login) return "person";
  if (commentKind === "agent" || commentKind === "annotation") return "agent";
  if (/^(claude|agent)\b/i.test(label) || / via /.test(label)) return "agent";
  return "person";
}

export function keyFor(raw: string): string | null {
  if (ScreenKey.safeParse(raw).success) return raw;
  const key = screenKeyOf(raw);
  return ScreenKey.safeParse(key).success ? key : null;
}

export async function listProducts(store: ScreenbookStore): Promise<string[]> {
  const objects = await store.list("");
  const products = new Set<string>();
  for (const object of objects) {
    const match = /^([a-z0-9][a-z0-9-]*)\/project\.json$/.exec(object.key);
    if (match?.[1]) products.add(match[1]);
  }
  return [...products].sort();
}

export async function planProduct(store: ScreenbookStore, product: string): Promise<ProductPlan> {
  const warnings: string[] = [];
  const objects = await store.list(`${product}/`);
  const byKey = new Map(objects.map((object) => [object.key, object]));
  const project = parseJson(Project, decode(await store.read(`${product}/project.json`)));
  if (!project) throw new Error(`${product}: project.json is missing or unreadable`);
  const headHtml = project.head ? (decode(await store.read(`${product}/${project.head}`)) ?? "") : "";

  const metas: z.infer<typeof Meta>[] = [];
  const metaObjects = objects.filter((object) => /^[^/]+\/screens\/[^/]+\/meta\.json$/.test(object.key));
  const metaTexts = await readAll(
    store,
    metaObjects.map((object) => object.key),
  );
  for (const object of metaObjects) {
    const meta = parseJson(Meta, metaTexts.get(object.key) ?? null);
    if (!meta) {
      warnings.push(`unreadable screen meta ${object.key}`);
      continue;
    }
    if (meta.versions.length === 0) {
      warnings.push(`screen ${meta.id} has no versions and is left out`);
      continue;
    }
    metas.push(meta);
  }
  metas.sort((a, b) => (a.versions[0]?.at ?? "").localeCompare(b.versions[0]?.at ?? "") || a.id.localeCompare(b.id));

  const authors: ProductPlan["authors"] = {};
  const count = (label: string | undefined, field: "versions" | "comments", login: string | null, kind?: string) => {
    const name = label?.trim() || "unknown";
    const entry = (authors[name] ??= { kind: authorKindOf(name, login, kind), versions: 0, comments: 0, login });
    entry[field] += 1;
    if (login && !entry.login) entry.login = login;
  };

  const order = new Map<string, number>();
  for (const section of project.sections) {
    for (const [index, id] of (section.screens ?? []).entries()) order.set(id, index + 1);
  }

  const keys = new Map<string, string>();
  for (const meta of metas) {
    const key = keyFor(meta.id);
    if (!key) {
      warnings.push(`screen id ${meta.id} cannot become a key and is left out`);
      continue;
    }
    keys.set(meta.id, key);
  }

  const proposals: PlannedProposal[] = [];
  for (const object of objects) {
    if (!/^[^/]+\/proposals\/[^/]+\/proposal\.json$/.test(object.key)) continue;
    const proposal = parseJson(Proposal, decode(await store.read(object.key)));
    if (!proposal) {
      warnings.push(`unreadable proposal ${object.key}`);
      continue;
    }
    for (const screen of Object.keys(proposal.screens)) {
      if (!keys.has(screen)) warnings.push(`proposal ${proposal.id} points to missing screen ${screen}`);
    }
    proposals.push({
      key: proposal.id,
      title: proposal.title,
      status: proposalStatus[proposal.status],
      createdBy: proposal.createdBy ?? null,
      createdAt: proposal.createdAt,
      screens: proposal.screens,
      approvals: Object.entries(proposal.approved ?? {}).map(([screen, approval]) => ({
        screen,
        version: proposal.screens[screen] ?? 0,
        at: approval.at,
        author: approval.by ?? null,
        reason: approval.reason ?? null,
      })),
    });
  }
  const proposalKeys = new Set(proposals.map((proposal) => proposal.key));

  const blobs = { count: 0, bytes: 0 };
  const screens: PlannedScreen[] = [];
  for (const [index, meta] of metas.entries()) {
    const key = keys.get(meta.id);
    if (!key) continue;
    const versions: PlannedVersion[] = meta.versions.map((version) => {
      const html = byKey.get(`${product}/screens/${meta.id}/v${version.v}.html`) ?? null;
      const shot = byKey.get(`${product}/screens/${meta.id}/v${version.v}.png`) ?? null;
      if (!html) warnings.push(`screen ${meta.id} v${version.v} has no html`);
      if (html && html.size > maxScreenHtmlChars * 4)
        warnings.push(`screen ${meta.id} v${version.v} html is larger than a Drive screen takes`);
      if (version.proposal && !proposalKeys.has(version.proposal)) {
        warnings.push(`screen ${meta.id} v${version.v} belongs to missing proposal ${version.proposal}`);
      }
      for (const object of [html, shot]) {
        if (!object) continue;
        blobs.count += 1;
        blobs.bytes += object.size;
      }
      count(version.by, "versions", null);
      return {
        number: version.v,
        proposal: version.proposal ?? null,
        at: version.at,
        author: version.by?.trim() || "unknown",
        width: Math.round(version.width ?? 1280),
        height: Math.round(version.height ?? 800),
        parts: version.parts ?? {},
        kept: version.kept ?? {},
        html,
        shot,
      };
    });
    const official = meta.official ?? null;
    const firstProposal = meta.versions[0]?.proposal ?? null;
    screens.push({
      key,
      number: index + 1,
      name: meta.name,
      section: meta.section,
      position: order.get(meta.id) ?? 10_000 + index,
      route: meta.route ?? null,
      variantOf: meta.variantOf ? (keys.get(meta.variantOf) ?? null) : null,
      replaces: meta.replaces ? (keys.get(meta.replaces) ?? null) : null,
      officialVersion: official !== null && meta.versions.some((version) => version.v === official) ? official : null,
      bornIn: official === null && firstProposal && proposalKeys.has(firstProposal) ? firstProposal : null,
      archived: meta.archived
        ? {
            at: meta.archived.at,
            author: meta.archived.by ?? null,
            reason: meta.archived.reason ?? null,
            replacedBy: meta.archived.replacedBy ? (keys.get(meta.archived.replacedBy) ?? null) : null,
          }
        : null,
      versions,
    });
  }

  const comments = { total: 0, open: 0, annotations: 0, images: 0 };
  const commentEntries: PlannedComment[] = [];
  const commentObjects = objects.filter((object) => /^[^/]+\/comments\/[^/]+\.jsonl$/.test(object.key));
  const commentTexts = await readAll(
    store,
    commentObjects.map((object) => object.key),
  );
  for (const object of commentObjects) {
    const text = commentTexts.get(object.key) ?? "";
    const entries = text
      .split("\n")
      .filter((line) => line.trim())
      .flatMap((line) => {
        const parsed = parseJson(Comment, line);
        if (!parsed) warnings.push(`unreadable comment line in ${object.key}`);
        return parsed ? [parsed] : [];
      });
    for (const entry of entries) {
      commentEntries.push(entry);
      comments.total += 1;
      if (entry.kind === "annotation") comments.annotations += 1;
      if (!entry.replyTo && !entry.resolved && entry.kind !== "annotation") comments.open += 1;
      comments.images += entry.images?.length ?? 0;
      count(entry.author, "comments", entry.login && entry.login !== "local" ? entry.login : null, entry.kind);
    }
  }

  const parts: ProductPlan["parts"] = [];
  const partEntries: PlannedPart[] = [];
  for (const object of objects) {
    if (!/^[^/]+\/parts\/[^/]+\/meta\.json$/.test(object.key)) continue;
    const part = parseJson(PartMeta, decode(await store.read(object.key)));
    if (!part) continue;
    const name = keyFor(part.id);
    if (!name) {
      warnings.push(`part ${part.id} cannot become a key and is left out`);
      continue;
    }
    parts.push({ name, versions: part.versions.length });
    partEntries.push({
      name,
      versions: part.versions.map((version) => {
        const html = byKey.get(`${product}/parts/${part.id}/v${version.v}.html`) ?? null;
        if (!html) warnings.push(`part ${part.id} v${version.v} has no html`);
        if (html) {
          blobs.count += 1;
          blobs.bytes += html.size;
        }
        return { number: version.v, at: version.at, author: version.by ?? null, note: version.note ?? null, html };
      }),
    });
  }

  const flows = parseJson(z.array(Flow), decode(await store.read(`${product}/flows.json`))) ?? [];
  const stickies = (
    parseJson(z.array(z.unknown()), decode(await store.read(`${product}/stickies.json`))) ?? []
  ).flatMap((raw) => {
    const parsed = Sticky.safeParse(raw);
    if (!parsed.success) warnings.push("unreadable sticky");
    return parsed.success ? [parsed.data] : [];
  });

  return {
    product,
    title: project.name,
    headHtml,
    sections: project.sections.map((section) => ({ key: keyFor(section.id) ?? section.id, name: section.name })),
    screens,
    proposals,
    comments,
    parts,
    flows: flows.length,
    stickies: stickies.length,
    entries: { comments: commentEntries, parts: partEntries, flows, stickies },
    canvas: await planCanvas(store, product, warnings),
    blobs,
    authors,
    warnings,
  };
}

export type ImportSummary = {
  products: number;
  screens: number;
  versions: number;
  proposals: Record<DriveStatus, number>;
  comments: number;
  blobs: { count: number; bytes: number };
  people: string[];
  agents: string[];
  guests: string[];
  warnings: number;
};

export function summarize(plans: ProductPlan[]): ImportSummary {
  const proposals: Record<DriveStatus, number> = { draft: 0, "in-review": 0, decided: 0, delivered: 0, closed: 0 };
  const people = new Set<string>();
  const agents = new Set<string>();
  const guests = new Set<string>();
  for (const plan of plans) {
    for (const proposal of plan.proposals) proposals[proposal.status] += 1;
    for (const [name, author] of Object.entries(plan.authors)) {
      (author.kind === "agent" ? agents : author.kind === "guest" ? guests : people).add(author.login ?? name);
    }
  }
  return {
    products: plans.length,
    screens: plans.reduce((sum, plan) => sum + plan.screens.length, 0),
    versions: plans.reduce(
      (sum, plan) => sum + plan.screens.reduce((total, screen) => total + screen.versions.length, 0),
      0,
    ),
    proposals,
    comments: plans.reduce((sum, plan) => sum + plan.comments.total, 0),
    blobs: plans.reduce((sum, plan) => ({ count: sum.count + plan.blobs.count, bytes: sum.bytes + plan.blobs.bytes }), {
      count: 0,
      bytes: 0,
    }),
    people: [...people].sort(),
    agents: [...agents].sort(),
    guests: [...guests].sort(),
    warnings: plans.reduce((sum, plan) => sum + plan.warnings.length, 0),
  };
}
