import { artifactFileName, isEditableArtifactKind, type ArtifactSummary } from "@polen/shared";
import type { MessageKey } from "@polen/shared/i18n";
import { artifactApi } from "../../screens/work/artifacts/api.ts";
import { markdownDocument, printHtml } from "../../screens/work/artifacts/export.ts";
import { exportFileName } from "../../screens/work/editable/editable-surface.tsx";
import type { EditableExportContext } from "../../screens/work/editable/kind-view.tsx";
import { editableKindViewFor } from "../../screens/work/editable/registry.ts";
import type { PanelFile } from "../../screens/work/shared/panel-place.ts";

export type FileExport = {
  id: string;
  labelKey: MessageKey;
  helpKey: MessageKey;
} & ({ way: "file"; make: () => Promise<File> } | { way: "print"; print: () => Promise<void> });

async function fetched(url: string, name: string): Promise<File> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`The file answered ${response.status}.`);
  const blob = await response.blob();
  return new File([blob], name, { type: blob.type });
}

export type ExportLook = { theme: "light" | "dark"; prints: boolean };

export function editableExports(
  artifact: Pick<ArtifactSummary, "id" | "title" | "kind">,
  read: () => Promise<Pick<EditableExportContext, "imageSource"> & { raw: string }>,
  { theme, prints }: ExportLook,
): FileExport[] {
  const exporters = editableKindViewFor(artifact.kind)?.exporters ?? [];
  return exporters
    .filter((exporter) => prints || exporter.delivery !== "print")
    .map((exporter) => {
      const { id, labelKey, helpKey } = exporter;
      const build = async () => {
        const { raw, imageSource } = await read();
        return exporter.run(raw, { artifactId: artifact.id, title: artifact.title, theme, imageSource });
      };
      if (exporter.delivery === "print")
        return { id, labelKey, helpKey, way: "print", print: async () => printHtml(await (await build()).text()) };
      return {
        id,
        labelKey,
        helpKey,
        way: "file",
        make: async () =>
          new File([await build()], exportFileName(artifact, exporter.extension), { type: exporter.mediaType }),
      };
    });
}

export function exportsOf(
  file: Pick<PanelFile, "artifact" | "version" | "raw">,
  theme: "light" | "dark",
  prints: boolean,
): FileExport[] {
  const { artifact, version, raw } = file;
  if (isEditableArtifactKind(artifact.kind)) return editableExports(artifact, async () => ({ raw }), { theme, prints });
  const name = artifactFileName(artifact.title, artifact.kind, artifact.language);
  const page = name.replace(/\.[^.]+$/, ".html");
  return [
    {
      id: "original",
      labelKey: "phoneScreens.file.original",
      helpKey: "phoneScreens.file.originalHelp",
      way: "file",
      make: () => fetched(artifactApi.downloadUrl(artifact.id, version.version), name),
    },
    {
      id: "html",
      labelKey: "phoneScreens.file.html",
      helpKey: "work.artifact.exportHtmlHelp",
      way: "file",
      make: async () =>
        artifact.kind === "markdown"
          ? new File([await markdownDocument(artifact.title, version.content)], page, { type: "text/html" })
          : fetched(artifactApi.exportUrl(artifact.id, version.version, theme), page),
    },
  ];
}
