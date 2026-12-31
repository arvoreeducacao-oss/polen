import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { I18nProvider } from "../../../lib/i18n.tsx";
import {
  EditableImageError,
  ImageFromFiles,
  editableImageProblem,
  editableImageUrl,
  editableImagesKey,
  sharedImageUrl,
  uploadEditableImage,
} from "./images.tsx";

describe("editable images", () => {
  it("takes PNG, JPEG, GIF and WebP up to 20 MB", () => {
    expect(editableImageProblem({ type: "image/png", size: 1024 })).toBeNull();
    expect(editableImageProblem({ type: "image/webp", size: 20 * 1024 * 1024 })).toBeNull();
    expect(editableImageProblem({ type: "image/svg+xml", size: 10 })).toBe("type");
    expect(editableImageProblem({ type: "application/pdf", size: 10 })).toBe("type");
    expect(editableImageProblem({ type: "image/jpeg", size: 20 * 1024 * 1024 + 1 })).toBe("size");
  });

  it("refuses a file it cannot place before uploading anything", async () => {
    const svg = new File(["<svg/>"], "logo.svg", { type: "image/svg+xml" });
    await expect(uploadEditableImage(svg)).rejects.toBeInstanceOf(EditableImageError);
  });

  it("waits for a live image to reach the Drive, and keeps the local file when it never does", async () => {
    let onDrive = false;
    const source = () => (fileId: string) =>
      onDrive ? `/api/drive/items/item_1/blobs/${fileId}` : editableImageUrl(fileId);
    setTimeout(() => {
      onDrive = true;
    }, 15);
    expect(await sharedImageUrl("file_0123456789abcdef", source, 200, 10)).toBe(
      "/api/drive/items/item_1/blobs/file_0123456789abcdef",
    );
    onDrive = false;
    expect(await sharedImageUrl("file_0123456789abcdef", source, 30, 10)).toBe("/api/files/file_0123456789abcdef");
  });

  it("points at the file Pólen stores", () => {
    expect(editableImageUrl("file_0123456789abcdef")).toBe("/api/files/file_0123456789abcdef");
  });

  it("lists only the images a document or a deck can hold, and says when there are none", () => {
    const render = (files: { id: string; name: string; mime: string }[]) => {
      const client = new QueryClient();
      client.setQueryData(editableImagesKey, files);
      return renderToStaticMarkup(
        <QueryClientProvider client={client}>
          <I18nProvider locale="en">
            <ImageFromFiles onPick={() => undefined} />
          </I18nProvider>
        </QueryClientProvider>,
      );
    };
    const markup = render([{ id: "file_0123456789abcdef", name: "map.png", mime: "image/png" }]);
    expect(markup).toContain('src="/api/files/file_0123456789abcdef"');
    expect(markup).toContain("map.png");
    expect(render([])).toContain("No images in Files yet");
  });
});
