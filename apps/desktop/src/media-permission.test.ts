import { describe, expect, it } from "vitest";
import { mediaDecision, microphoneQuestionText } from "./media-permission.ts";

const localOrigin = "http://127.0.0.1:4310";
const companyOrigin = "https://polen.northwind.example";

function decide(requestingUrl: string, mediaTypes: string[], allowed: string[] = []) {
  return mediaDecision({ requestingUrl, mediaTypes, localOrigin, companyOrigin, allowedOrigins: new Set(allowed) });
}

describe("mediaDecision", () => {
  it("lets the local engine's page use the microphone", () => {
    expect(decide(`${localOrigin}/chat/abc`, ["audio"])).toEqual({ action: "allow" });
  });

  it("asks before the company's page uses the microphone", () => {
    expect(decide(`${companyOrigin}/chat/abc`, ["audio"])).toEqual({ action: "ask", origin: companyOrigin });
  });

  it("remembers a yes for the company's page until the app quits", () => {
    expect(decide(`${companyOrigin}/chat/abc`, ["audio"], [companyOrigin])).toEqual({ action: "allow" });
  });

  it("never gives the camera, even to the app's own pages", () => {
    expect(decide(`${localOrigin}/`, ["video"])).toEqual({ action: "deny" });
    expect(decide(`${localOrigin}/`, ["audio", "video"])).toEqual({ action: "deny" });
    expect(decide(`${companyOrigin}/`, ["audio", "video"], [companyOrigin])).toEqual({ action: "deny" });
  });

  it("refuses a request that names no media type", () => {
    expect(decide(`${localOrigin}/`, [])).toEqual({ action: "deny" });
  });

  it("refuses any other page", () => {
    expect(decide("https://contoso.example/", ["audio"])).toEqual({ action: "deny" });
    expect(decide("https://polen.northwind.example.contoso.example/", ["audio"])).toEqual({ action: "deny" });
    expect(decide("about:blank", ["audio"])).toEqual({ action: "deny" });
    expect(decide("null", ["audio"])).toEqual({ action: "deny" });
  });

  it("refuses the company's address while the desktop has no company", () => {
    expect(
      mediaDecision({
        requestingUrl: `${companyOrigin}/`,
        mediaTypes: ["audio"],
        localOrigin,
        companyOrigin: null,
        allowedOrigins: new Set(),
      }),
    ).toEqual({ action: "deny" });
  });
});

describe("microphoneQuestionText", () => {
  it("names the address that asks, in the person's language", () => {
    expect(microphoneQuestionText(companyOrigin, ["pt-BR"]).title).toContain("polen.northwind.example");
    expect(microphoneQuestionText(companyOrigin, ["en"]).title).toBe("Let polen.northwind.example use the microphone?");
  });
});
