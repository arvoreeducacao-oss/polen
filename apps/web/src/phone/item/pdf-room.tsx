import { useQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";
import type { DriveBlobRef } from "@polen/shared";
import { useDriveFileBlob } from "../../screens/drive/api.ts";
import { heaviestPdf } from "./pdf-file.ts";
import { PdfPages } from "./pdf-pages.tsx";

export function isPdf(file: { mediaType: string; size: number }): boolean {
  return file.mediaType === "application/pdf" && file.size > 0 && file.size <= heaviestPdf;
}

export function DrivePdf({ itemId, file, fallback }: { itemId: string; file: DriveBlobRef; fallback: ReactNode }) {
  const blob = useDriveFileBlob(itemId, file, true);
  if (blob.error) return fallback;
  return <PdfPages key={file.sha256} blob={blob.data} name={file.name} fallback={fallback} />;
}

export function LocalPdf({ id, name, fallback }: { id: string; name: string; fallback: ReactNode }) {
  const blob = useQuery({
    queryKey: ["files", id, "pdf"],
    queryFn: async () => {
      const response = await fetch(`/api/files/${encodeURIComponent(id)}`);
      if (!response.ok) throw new Error(`The file answered ${response.status}`);
      return await response.blob();
    },
    staleTime: Infinity,
    retry: false,
  });
  if (blob.error) return fallback;
  return <PdfPages key={id} blob={blob.data} name={name} fallback={fallback} />;
}
