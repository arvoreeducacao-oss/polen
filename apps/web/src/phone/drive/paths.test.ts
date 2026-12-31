import { describe, expect, it } from "vitest";
import {
  drivePlaceOf,
  findPath,
  folderPath,
  foldersPath,
  homePath,
  minePath,
  recentPath,
  sharedPath,
  type DrivePlace,
} from "./paths.ts";

const placeAt = (path: string): DrivePlace => drivePlaceOf(new URL(path, "https://polen.test").searchParams);

describe("the places of the Drive on the phone", () => {
  it("reads each place from its own address", () => {
    expect([homePath, recentPath, foldersPath, sharedPath, minePath].map(placeAt)).toEqual([
      "home",
      "recent",
      "folders",
      "shared",
      "mine",
    ]);
  });

  it("opens the search even before the first letter, and the home for a place it does not know", () => {
    expect([findPath(), findPath("folder_1")].map(placeAt)).toEqual(["find", "find"]);
    expect(placeAt("/files?in=mine&q=fair")).toBe("find");
    expect(placeAt("/files?in=elsewhere")).toBe("home");
  });

  it("gives a folder the same address the computer uses", () => {
    expect(folderPath("folder_1")).toBe("/drive/f/folder_1");
  });
});
