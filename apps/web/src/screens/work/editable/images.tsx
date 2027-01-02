import { PictureIcon } from "../../../components/icons.tsx";
import { useQuery } from "@tanstack/react-query";
import { createContext, useContext } from "react";
import { isEditableImageMime, maxEditableImageBytes } from "@polen/shared";
import { EmptyState, ErrorState, Loading } from "../../../components/states.tsx";
import { api } from "../../../lib/api.ts";
import { useI18n } from "../../../lib/i18n.tsx";

export type EditableImage = { fileId: string; name: string };

export type EditableImageProblem = "type" | "size";

export class EditableImageError extends Error {
  readonly problem: EditableImageProblem;

  constructor(problem: EditableImageProblem) {
    super(problem === "type" ? "Use a PNG, JPEG, GIF or WebP image." : "The image is larger than 20 MB.");
    this.problem = problem;
  }
}

export function editableImageProblem(file: { type: string; size: number }): EditableImageProblem | null {
  if (!isEditableImageMime(file.type)) return "type";
  return file.size > maxEditableImageBytes ? "size" : null;
}

export async function uploadEditableImage(file: File): Promise<EditableImage> {
  const problem = editableImageProblem(file);
  if (problem) throw new EditableImageError(problem);
  const { file: stored } = await api.upload(file);
  return { fileId: stored.id, name: stored.name };
}

export function editableImageUrl(fileId: string): string {
  return `/api/files/${encodeURIComponent(fileId)}`;
}

export type EditableImageSource = (fileId: string) => string;

export async function sharedImageUrl(
  fileId: string,
  currentSource: () => EditableImageSource,
  waitMs: number,
  stepMs = 1_000,
): Promise<string> {
  const local = editableImageUrl(fileId);
  for (let waited = 0; waited < waitMs; waited += stepMs) {
    const url = currentSource()(fileId);
    if (url !== local) return url;
    await new Promise((resolve) => setTimeout(resolve, stepMs));
  }
  return currentSource()(fileId);
}

export const EditableImageSourceContext = createContext<EditableImageSource>(editableImageUrl);

export function useEditableImageSource(): EditableImageSource {
  return useContext(EditableImageSourceContext);
}

export const editableImagesKey = ["files", "editable-images"] as const;

export function ImageFromFiles({ onPick }: { onPick: (image: EditableImage) => void }) {
  const { t } = useI18n();
  const images = useQuery({
    queryKey: editableImagesKey,
    queryFn: async () => (await api.files({ kind: "image" })).files.filter((file) => isEditableImageMime(file.mime)),
  });
  if (images.isLoading) return <Loading label={t("work.editable.images.loading")} />;
  if (images.error) return <ErrorState error={images.error} onRetry={() => void images.refetch()} />;
  const files = images.data ?? [];
  if (files.length === 0) {
    return (
      <EmptyState icon={<PictureIcon size={22} />} title={t("work.editable.images.emptyTitle")}>
        {t("work.editable.images.emptyText")}
      </EmptyState>
    );
  }
  return (
    <ul className="editable-images" aria-label={t("work.editable.images.fromFiles")}>
      {files.map((file) => (
        <li key={file.id}>
          <button
            type="button"
            className="editable-image"
            title={file.name}
            onClick={() => onPick({ fileId: file.id, name: file.name })}
          >
            <img src={editableImageUrl(file.id)} alt="" loading="lazy" />
            <span className="editable-image-name">{file.name}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}
