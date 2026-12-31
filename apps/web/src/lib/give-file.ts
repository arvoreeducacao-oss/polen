export type FileGiven = "given" | "dismissed" | "failed";

export function insideApp(): boolean {
  return typeof window !== "undefined" && window.ReactNativeWebView !== undefined;
}

function shares(files: File[]): boolean {
  return typeof navigator.canShare === "function" && navigator.canShare({ files });
}

export function canGiveFile(file: File): boolean {
  return shares([file]) || !insideApp();
}

export function needsNewTap(...files: File[]): boolean {
  return shares(files) && navigator.userActivation?.isActive === false;
}

export function downloadFile(file: File): void {
  const url = URL.createObjectURL(file);
  const link = document.createElement("a");
  link.href = url;
  link.download = file.name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function giveFile(...files: File[]): Promise<FileGiven> {
  if (!shares(files)) {
    files.forEach(downloadFile);
    return "given";
  }
  try {
    await navigator.share({ files });
    return "given";
  } catch (error) {
    return error instanceof DOMException && error.name === "AbortError" ? "dismissed" : "failed";
  }
}
