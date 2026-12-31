export function asciiUserAgent(userAgent: string, productName: string, slug: string): string {
  const product = `${productName.replace(/\s/g, "")}/`;
  return userAgent
    .split(product)
    .join(`${slug}/`)
    .replace(/[^\x20-\x7e]/g, "");
}
