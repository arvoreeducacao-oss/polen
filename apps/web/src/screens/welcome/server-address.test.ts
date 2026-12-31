import { describe, expect, it } from "vitest";
import { serverAddress } from "./server-address.ts";

describe("serverAddress", () => {
  it("adds https and keeps only the origin", () => {
    expect(serverAddress("polen.northwind.example.com")).toBe("https://polen.northwind.example.com");
    expect(serverAddress(" https://polen.northwind.example.com/chat?x=1 ")).toBe("https://polen.northwind.example.com");
  });

  it("takes plain http only for a server on this computer", () => {
    expect(serverAddress("http://127.0.0.1:8443/sign-in")).toBe("http://127.0.0.1:8443");
    expect(serverAddress("http://localhost:8443")).toBe("http://localhost:8443");
  });

  it("refuses anything that isn't an https web address", () => {
    expect(serverAddress("")).toBeNull();
    expect(serverAddress("http://polen.northwind.example.com")).toBeNull();
    expect(serverAddress("localhost")).toBeNull();
    expect(serverAddress("ftp://polen.northwind.example.com")).toBeNull();
  });
});
