const encoder = new TextEncoder();

export function pdfFromJpeg(
  jpeg: Uint8Array,
  pixelWidth: number,
  pixelHeight: number,
  pixelRatio: number,
): Uint8Array<ArrayBuffer> {
  const pageWidth = Math.max(1, Math.round((pixelWidth / pixelRatio) * 0.75 * 100) / 100);
  const pageHeight = Math.max(1, Math.round((pixelHeight / pixelRatio) * 0.75 * 100) / 100);
  const content = encoder.encode(`q ${pageWidth} 0 0 ${pageHeight} 0 0 cm /Board Do Q`);
  const chunks: Uint8Array[] = [];
  const offsets: number[] = [];
  let length = 0;
  const push = (part: string | Uint8Array) => {
    const bytes = typeof part === "string" ? encoder.encode(part) : part;
    chunks.push(bytes);
    length += bytes.length;
  };
  const object = (body: string) => {
    offsets.push(length);
    push(`${offsets.length} 0 obj\n${body}\nendobj\n`);
  };
  const stream = (dictionary: string, bytes: Uint8Array) => {
    offsets.push(length);
    push(`${offsets.length} 0 obj\n<< ${dictionary} /Length ${bytes.length} >>\nstream\n`);
    push(bytes);
    push("\nendstream\nendobj\n");
  };
  push("%PDF-1.4\n");
  push(new Uint8Array([0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]));
  object("<< /Type /Catalog /Pages 2 0 R >>");
  object("<< /Type /Pages /Kids [3 0 R] /Count 1 >>");
  object(
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageWidth} ${pageHeight}] /Resources << /XObject << /Board 4 0 R >> >> /Contents 5 0 R >>`,
  );
  stream(
    `/Type /XObject /Subtype /Image /Width ${pixelWidth} /Height ${pixelHeight} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode`,
    jpeg,
  );
  stream("", content);
  const xref = length;
  push(`xref\n0 ${offsets.length + 1}\n0000000000 65535 f \n`);
  for (const offset of offsets) push(`${String(offset).padStart(10, "0")} 00000 n \n`);
  push(`trailer\n<< /Size ${offsets.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  const output = new Uint8Array(length);
  let position = 0;
  for (const chunk of chunks) {
    output.set(chunk, position);
    position += chunk.length;
  }
  return output;
}
