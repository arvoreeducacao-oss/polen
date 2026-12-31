import { describe, expect, it } from "vitest";
import { migrations } from "./migrations.ts";

const fromBeforeTheRule = new Set(["sync_0003_drop_change_log", "apps_0003_data_by_artifact"]);

const takesAway = /\b(drop\s+(table|column)|rename\s+(to|column))\b/i;
const needsValue = /\badd\s+column\b(?=.*\bnot\s+null\b)(?!.*\bdefault\b)/is;

const statementText = (statement: unknown) =>
  typeof statement === "string" ? statement : (statement as { sql: string }).sql;

describe("migrations", () => {
  it("only add, so the previous version can still open the data", () => {
    const breaking = migrations
      .filter((migration) =>
        migration.statements.some((statement) => {
          const text = statementText(statement);
          return takesAway.test(text) || needsValue.test(text);
        }),
      )
      .map((migration) => migration.id)
      .filter((id) => !fromBeforeTheRule.has(id));
    expect(breaking).toEqual([]);
  });
});
