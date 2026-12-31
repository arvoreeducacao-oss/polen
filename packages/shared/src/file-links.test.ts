import { describe, expect, it } from "vitest";
import {
  fileUrlInTextPattern,
  pendingImageIdPattern,
  polenFileIdOf,
  polenFileUrl,
  textHasPendingImage,
  textUsesFile,
} from "./file-links.ts";

const id = "file_0123456789abcdef";

describe("file links", () => {
  it("writes the prefix that apps installed before the rename can open", () => {
    expect(polenFileUrl(id)).toBe(`moss-file:${id}`);
  });

  it("reads both the new and the old prefix", () => {
    expect(polenFileIdOf(`polen-file:${id}`)).toBe(id);
    expect(polenFileIdOf(`moss-file:${id}`)).toBe(id);
  });

  it("refuses other prefixes and malformed ids", () => {
    expect(polenFileIdOf(`other-file:${id}`)).toBeNull();
    expect(polenFileIdOf("polen-file:file_short")).toBeNull();
    expect(polenFileIdOf(42)).toBeNull();
  });

  it("finds a file in text under either prefix", () => {
    expect(textUsesFile(`url(polen-file:${id})`, id)).toBe(true);
    expect(textUsesFile(`url(moss-file:${id})`, id)).toBe(true);
    expect(textUsesFile("url(polen-file:file_ffffffffffffffff)", id)).toBe(false);
  });

  it("matches every reference in a text under either prefix", () => {
    const other = "file_fedcba9876543210";
    const found = [...`a polen-file:${id} b moss-file:${other}`.matchAll(fileUrlInTextPattern)].map(
      (match) => match[1],
    );
    expect(found).toEqual([id, other]);
  });

  it("recognises pending images under either prefix", () => {
    expect(textHasPendingImage('<img src="polen-image:art_abcd">')).toBe(true);
    expect(textHasPendingImage('<img src="moss-image:art_abcd">')).toBe(true);
    expect(textHasPendingImage("<img>")).toBe(false);
    const found = [..."polen-image:art_abcd moss-image:art_wxyz".matchAll(pendingImageIdPattern)].map(
      (match) => match[1],
    );
    expect(found).toEqual(["art_abcd", "art_wxyz"]);
  });
});
