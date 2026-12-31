import { z } from "zod";
import type { ProviderTool } from "../../providers/types.ts";

export function toolDefinition(name: string, description: string, schema: z.ZodObject): ProviderTool {
  const {
    $schema: _schema,
    type: _type,
    ...inputSchema
  } = z.toJSONSchema(schema, { io: "input" }) as Record<string, unknown>;
  return { name, description, inputSchema };
}

const shownIssues = 5;

function valueAt(input: unknown, path: readonly PropertyKey[]): unknown {
  let value = input;
  for (const key of path) {
    if (typeof value !== "object" || value === null) return undefined;
    value = (value as Record<PropertyKey, unknown>)[key];
  }
  return value;
}

function describeIssue(issue: z.core.$ZodIssue, input: unknown): string {
  const path = issue.path.length > 0 ? issue.path.join(".") : "input";
  const value = valueAt(input, issue.path);
  if (issue.code === "invalid_type" && value === undefined) {
    const parent = valueAt(input, issue.path.slice(0, -1));
    const keys = typeof parent === "object" && parent !== null && !Array.isArray(parent) ? Object.keys(parent) : [];
    const has = keys.length > 0 ? ` That object has: ${keys.join(", ")}.` : "";
    return `${path} is missing; it must be a ${issue.expected}.${has}`;
  }
  if (issue.code === "invalid_type" && issue.expected === "array" && typeof value === "string") {
    return `${path} must be a JSON array, not a string that holds JSON.`;
  }
  return `${path}: ${issue.message}.`;
}

export function parseToolInput<T extends z.ZodType>(
  schema: T,
  input: unknown,
): { ok: true; data: z.infer<T> } | { ok: false; message: string } {
  const parsed = schema.safeParse(input);
  if (parsed.success) return { ok: true, data: parsed.data };
  const issues = parsed.error.issues.slice(0, shownIssues).map((issue) => describeIssue(issue, input));
  const more = parsed.error.issues.length - shownIssues;
  return {
    ok: false,
    message: `Invalid input. ${issues.join(" ")}${more > 0 ? ` And ${more} more.` : ""} Fix the input and call the tool again.`,
  };
}
