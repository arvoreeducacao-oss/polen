import { describe, expect, it } from "vitest";
import { editableKinds } from "../editable/registry.ts";
import { artifactInstructions } from "./tools.ts";

describe("artifact instructions", () => {
  it("names every editable kind this Pólen has, with its tool, and tells the model to prefer it", () => {
    const text = artifactInstructions([
      { kind: "document", noun: "document" },
      { kind: "spreadsheet", noun: "spreadsheet" },
    ]);
    expect(text).toContain("document (create_document), spreadsheet (create_spreadsheet)");
    expect(text).toContain("Never stand in for an editable file with create_artifact, HTML, React or Markdown.");
    expect(text).not.toContain("documents longer than");
  });

  it("teaches window.polen with literal names that declaredAsks can read", () => {
    const text = artifactInstructions([]);
    expect(text).toContain("polen.notify(");
    expect(text).toContain("polen.menuBar.set(");
    expect(text).toContain("polen.shortcut.set(");
    expect(text).toContain("polen.window.alwaysOnTop(");
    expect(text).toContain('polen.connectors.call("<connector>", "<tool>", input)');
    expect(text).toContain("polen.storage.set(key, value)");
    expect(text).toContain("never built from variables");
    expect(text).toContain("keep the app usable when the answer is no");
  });

  it("says storage works in the chat preview and the installed app, and the rest only in the app", () => {
    const text = artifactInstructions([]);
    expect(text).toContain(
      "localStorage, sessionStorage, IndexedDB and cookies do not work in html or react artifacts",
    );
    expect(text).toContain(
      "polen.storage works in the chat preview, in Files, in the company Drive and in the installed app",
    );
    expect(text).toContain("The other window.polen features exist only inside an installed app");
    expect(text).toContain("in the chat preview and in the Drive window.polen has only storage");
    expect(text).not.toContain("in the chat preview it does not");
  });

  it("says storage is per person and storage.shared is seen and changed by everyone, with the last write winning", () => {
    const text = artifactInstructions([]);
    expect(text).toContain("polen.storage is per person");
    expect(text).toContain("polen.storage.shared.set(key, value)");
    expect(text).toContain("polen.storage.shared.list(prefix)");
    expect(text).toContain(
      "polen.storage.shared is seen and changed by everyone who can open the artifact, and the last write wins",
    );
    expect(text).toContain('rejects with the code "shared_unavailable"');
  });

  it("tells the AI to have the person open a form to the people who answer it before sending the link", () => {
    const text = artifactInstructions([]);
    expect(text).toContain("Only people who can open the artifact can answer or join");
    expect(text).toContain(
      "choose Share and give access to everyone at the company or to the people who should answer",
    );
  });

  it("says nothing about editable files when none is registered", () => {
    expect(artifactInstructions([])).not.toContain("editable");
  });

  it("follows the registry, so a kind shows up as soon as it registers", () => {
    const text = artifactInstructions(editableKinds);
    for (const entry of editableKinds) expect(text).toContain(`${entry.noun} (create_${entry.kind})`);
    expect(editableKinds.map((entry) => entry.kind)).toContain("document");
  });
});
