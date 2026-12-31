import {
  CompanyConnectorWrites,
  connectorCatalog,
  type MyCompany,
  type MyManagedConnector,
  type PermissionRule,
  type ToolRule,
} from "@polen/shared";
import { splitCommandLine } from "./policy.ts";
import { parseList } from "./store.ts";

export type CompanySource = () => Promise<MyCompany | null>;

export type CompanyConnectorRule = {
  usable: boolean;
  writes: "never" | "ask" | "person";
  toolWrites?: Record<string, CompanyConnectorWrites>;
  unnamedWrites?: "never" | "person";
  readTools?: string[];
};

export type CompanyToolAccess = { writes: CompanyConnectorRule["writes"]; reads: boolean };

type ConnectorFacts = {
  catalogId: string | null;
  transport: "http" | "stdio";
  url: string | null;
  command: string | null;
} & ({ args: readonly string[] } | { argsJson: string | null });

type LocalLaunch = { command: string; fixedArgs: string[] };

function launchOf(commandLine: string): LocalLaunch | null {
  const [command, ...args] = splitCommandLine(commandLine);
  if (!command) return null;
  const packageAt = args.findIndex((arg) => !arg.startsWith("-"));
  return { command, fixedArgs: packageAt === -1 ? args : args.slice(0, packageAt + 1) };
}

const catalogLaunches = new Map(
  connectorCatalog.flatMap((entry) => {
    const launch = entry.transport === "stdio" && entry.command ? launchOf(entry.command) : null;
    return launch ? [[entry.id, launch] as const] : [];
  }),
);

function argsOf(row: ConnectorFacts): readonly string[] {
  return "args" in row ? row.args : parseList(row.argsJson);
}

function sameUrl(left: string, right: string): boolean {
  try {
    return new URL(left).toString() === new URL(right).toString();
  } catch {
    return false;
  }
}

export function catalogIdOf(row: ConnectorFacts): string | null {
  if (!row.catalogId) return null;
  const entry = connectorCatalog.find((item) => item.id === row.catalogId);
  if (!entry || entry.transport !== row.transport) return null;
  if (entry.transport === "http") return entry.url && row.url && sameUrl(entry.url, row.url) ? entry.id : null;
  const launch = catalogLaunches.get(entry.id);
  if (!launch || row.command !== launch.command) return null;
  const args = argsOf(row);
  return launch.fixedArgs.every((arg, index) => args[index] === arg) ? entry.id : null;
}

export function companyAllowsCatalogEntry(id: string, company: MyCompany | null): boolean {
  return !company || company.connectors.allowed.some((item) => item.id === id);
}

export function managedForRow(row: ConnectorFacts, company: MyCompany | null): MyManagedConnector | null {
  if (!company) return null;
  const catalogId = catalogIdOf(row);
  return (
    (company.connectors.managed ?? []).find(
      (entry) =>
        entry.identity === "person" &&
        ((catalogId !== null && entry.catalogId === catalogId) ||
          (entry.catalogId === null && entry.url !== null && row.url !== null && sameUrl(entry.url, row.url))),
    ) ?? null
  );
}

export function companyConnectorRule(row: ConnectorFacts, company: MyCompany | null): CompanyConnectorRule {
  if (!company) return { usable: true, writes: "person" };
  const managed = managedForRow(row, company);
  if (managed)
    return {
      usable: true,
      writes: "person",
      toolWrites: managed.tools,
      unnamedWrites: "person",
      ...(managed.toolsKnown
        ? { readTools: managed.toolsKnown.filter((tool) => tool.readOnly).map((tool) => tool.name) }
        : {}),
    };
  const catalogId = catalogIdOf(row);
  if (catalogId) {
    const entry = company.connectors.allowed.find((item) => item.id === catalogId);
    if (!entry) return { usable: false, writes: "never" };
    if (entry.writes === "never") return { usable: true, writes: "never" };
    return { usable: true, writes: entry.writes === "ask" ? "ask" : "person" };
  }
  const listed =
    row.transport === "http" && row.url
      ? company.connectors.allowed.find((item) => item.url && sameUrl(item.url, row.url ?? ""))
      : undefined;
  if (listed) {
    if (listed.writes === "never") return { usable: true, writes: "never" };
    return { usable: true, writes: listed.writes === "ask" ? "ask" : "person" };
  }
  return company.connectors.custom === "allowed"
    ? { usable: true, writes: "person" }
    : { usable: false, writes: "never" };
}

function namedToolWrites(rule: CompanyConnectorRule, toolName: string): CompanyConnectorWrites | null {
  if (!rule.toolWrites || !Object.hasOwn(rule.toolWrites, toolName)) return null;
  const parsed = CompanyConnectorWrites.safeParse(rule.toolWrites[toolName]);
  return parsed.success ? parsed.data : null;
}

export function companyToolAccess(
  rule: CompanyConnectorRule,
  tool: { name: string; readOnly: boolean },
): CompanyToolAccess {
  if (!rule.toolWrites)
    return tool.readOnly ? { writes: "person", reads: true } : { writes: rule.writes, reads: false };
  const named = namedToolWrites(rule, tool.name);
  if (named) return { writes: named === "allowed" ? "person" : named, reads: false };
  const reads = rule.readTools ? rule.readTools.includes(tool.name) : tool.readOnly;
  return reads ? { writes: "person", reads: true } : { writes: rule.unnamedWrites ?? "never", reads: false };
}

export async function companyOrNull(source: CompanySource | undefined): Promise<MyCompany | null> {
  if (!source) return null;
  try {
    return await source();
  } catch {
    return null;
  }
}

export type ConnectorToolRules = { company: PermissionRule | null; person: PermissionRule | null; reads: boolean };

export function connectorToolRules(chosen: ToolRule | undefined, access: CompanyToolAccess): ConnectorToolRules {
  const company = access.writes === "ask" ? "ask" : access.writes === "never" ? "deny" : null;
  const person = chosen === "allow" ? "allow" : chosen === "ask" ? "ask" : chosen === "never" ? "deny" : null;
  return { company, person, reads: access.reads };
}

export async function connectorToolCompany(
  rules: ConnectorToolRules,
  asksBeforeWrites: () => Promise<boolean>,
): Promise<PermissionRule | null> {
  if (rules.company) return rules.company;
  return !rules.reads && (await asksBeforeWrites()) ? "ask" : null;
}

export function connectorToolAsks(rules: ConnectorToolRules, company: PermissionRule | null): boolean {
  if (company === "ask" || rules.person === "ask") return true;
  return !rules.reads && rules.person !== "allow";
}
