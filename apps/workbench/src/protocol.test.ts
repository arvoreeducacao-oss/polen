import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { workbenchProtocol } from "./protocol.ts";

const known: Record<number, string> = {
  1: "1238aa59f93a7ae8",
  2: "f732d3677134717c",
  3: "f732d3677134717c",
  4: "f732d3677134717c",
  5: "f732d3677134717c",
  6: "f732d3677134717c",
};

it("raises workbenchProtocol when the contract with the engine changes", () => {
  const contract = readFileSync(new URL("./protocol.ts", import.meta.url), "utf8").replace(
    /export const workbenchProtocol = \d+;/,
    "",
  );
  const hash = createHash("sha256").update(contract).digest("hex").slice(0, 16);
  expect({ [workbenchProtocol]: hash }).toEqual({ [workbenchProtocol]: known[workbenchProtocol] });
});
