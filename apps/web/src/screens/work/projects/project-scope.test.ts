import { describe, expect, it } from "vitest";
import { chosenConnectors, toggleConnector } from "./project-scope.tsx";

const available = [{ id: "mcp_drive" }, { id: "mcp_linear" }, { id: "mcp_crm" }];

describe("project connectors", () => {
  it("treats no choice as every enabled connector", () => {
    expect([...chosenConnectors(null, available)]).toEqual(["mcp_drive", "mcp_linear", "mcp_crm"]);
  });

  it("removes one connector from the shared set", () => {
    expect(toggleConnector(null, available, "mcp_linear")).toEqual(["mcp_drive", "mcp_crm"]);
  });

  it("adds a connector back in the order of the list", () => {
    expect(toggleConnector(["mcp_crm"], available, "mcp_drive")).toEqual(["mcp_drive", "mcp_crm"]);
  });

  it("drops ids of connectors that are gone", () => {
    expect(toggleConnector(["mcp_gone", "mcp_drive"], available, "mcp_crm")).toEqual(["mcp_drive", "mcp_crm"]);
  });

  it("can leave the project with no connectors", () => {
    expect(toggleConnector(["mcp_drive"], available, "mcp_drive")).toEqual([]);
  });
});
