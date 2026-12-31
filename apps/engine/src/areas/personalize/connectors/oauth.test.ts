import { describe, expect, it } from "vitest";
import { authorizationUrlFor } from "./oauth.ts";

const drive = "https://www.googleapis.com/auth/drive";

describe("the sign-in address for a connector", () => {
  it("asks Google for a lasting sign-in and the narrowest scopes the server offers", () => {
    const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
    url.searchParams.set("client_id", "northwind.apps.googleusercontent.com");
    url.searchParams.set("scope", `${drive} ${drive}.readonly ${drive}.file`);
    const adjusted = authorizationUrlFor(url);
    expect(adjusted.searchParams.get("access_type")).toBe("offline");
    expect(adjusted.searchParams.get("prompt")).toBe("consent");
    expect(adjusted.searchParams.get("scope")).toBe(`${drive}.readonly ${drive}.file`);
    expect(adjusted.searchParams.get("client_id")).toBe("northwind.apps.googleusercontent.com");
  });

  it("keeps a single Google scope and leaves other servers untouched", () => {
    const single = new URL("https://accounts.google.com/o/oauth2/v2/auth?scope=openid");
    expect(authorizationUrlFor(single).searchParams.get("scope")).toBe("openid");
    const other = new URL(`https://auth.northwind.example/authorize?scope=${encodeURIComponent("read write")}`);
    expect(authorizationUrlFor(other).toString()).toBe(other.toString());
  });

  it("asks each Google service only for what its tools use", () => {
    const scope = (name: string) => `https://www.googleapis.com/auth/${name}`;
    const offered = ["gmail.compose", "gmail.messages.delete", "gmail.metadata", "gmail.modify", "gmail.readonly"];
    const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
    url.searchParams.set("scope", offered.map(scope).join(" "));
    const gmail = authorizationUrlFor(url, "https://gmailmcp.googleapis.com/mcp/v1");
    expect(gmail.searchParams.get("scope")).toBe(`${scope("gmail.compose")} ${scope("gmail.readonly")}`);
    const docs = new URL(url);
    docs.searchParams.set("scope", ["drive.readonly", "documents.readonly", "drive", "documents"].map(scope).join(" "));
    const adjustedDocs = authorizationUrlFor(docs, "https://docsmcp.googleapis.com/mcp/v1");
    expect(adjustedDocs.searchParams.get("scope")).toBe(scope("documents"));
  });

  it("falls back to the narrowest scopes for a Google server it does not know", () => {
    const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
    url.searchParams.set("scope", `${drive} ${drive}.readonly`);
    const adjusted = authorizationUrlFor(url, "https://tools.northwind.example/mcp");
    expect(adjusted.searchParams.get("scope")).toBe(`${drive}.readonly`);
  });
});
