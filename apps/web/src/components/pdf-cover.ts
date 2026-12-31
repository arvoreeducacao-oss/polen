const coverWidth = 200;
export const maxPdfCoverBytes = 15 * 1024 * 1024;

export async function pdfCover(url: string): Promise<string> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`The file answered ${response.status}`);
  const bytes = new Uint8Array(await response.arrayBuffer());
  const { renderPageAsImage } = await import("unpdf");
  return renderPageAsImage(bytes, 1, { width: coverWidth, toDataURL: true });
}
