export const polenFileUrlPrefix = "polen-file:";
export const legacyFileUrlPrefix = "moss-file:";
export const polenFileIdPattern = /^file_[0-9a-z]{16}$/;
export const fileUrlInTextPattern = /(?:polen|moss)-file:(file_[0-9a-z]{16})/g;

export function polenFileUrl(fileId: string): string {
  return `${legacyFileUrlPrefix}${fileId}`;
}

export function polenFileIdOf(url: unknown): string | null {
  if (typeof url !== "string") return null;
  const prefix = [polenFileUrlPrefix, legacyFileUrlPrefix].find((candidate) => url.startsWith(candidate));
  if (!prefix) return null;
  const id = url.slice(prefix.length);
  return polenFileIdPattern.test(id) ? id : null;
}

export function textUsesFile(text: string, fileId: string): boolean {
  return text.includes(`${polenFileUrlPrefix}${fileId}`) || text.includes(`${legacyFileUrlPrefix}${fileId}`);
}

export const polenImageUrlPrefix = "polen-image:";
export const legacyImageUrlPrefix = "moss-image:";
export const pendingImageIdPattern = /(?:polen|moss)-image:(art_[0-9a-z]{4,40})/g;

export function textHasPendingImage(text: string): boolean {
  return text.includes(polenImageUrlPrefix) || text.includes(legacyImageUrlPrefix);
}
