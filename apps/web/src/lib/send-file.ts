import { requestMarkerHeader, requestMarkerValue, signInTarget } from "@polen/shared";
import { ApiError, goToSignIn } from "./api.ts";
import { computerStateOf, setComputerState } from "./computer.ts";
import { clearOfflineCopies } from "./offline-store.ts";

type Answer = { error?: string; file?: { id: string } };

function answerOf(text: string): Answer {
  try {
    return JSON.parse(text) as Answer;
  } catch {
    return {};
  }
}

export function sendFile(file: File, onShare: (share: number) => void, signal: AbortSignal): Promise<string> {
  return new Promise((resolve, reject) => {
    const call = new XMLHttpRequest();
    const form = new FormData();
    form.set("file", file);
    call.open("POST", "/api/files");
    call.setRequestHeader(requestMarkerHeader, requestMarkerValue);
    call.upload.onprogress = (event) => {
      if (event.lengthComputable) onShare(event.loaded / event.total);
    };
    call.onload = () => {
      const { error = "unknown", file: stored } = answerOf(call.responseText);
      if (call.status >= 200 && call.status < 300 && stored) return resolve(stored.id);
      if (call.status === 401) {
        void clearOfflineCopies();
        goToSignIn(signInTarget((name) => call.getResponseHeader(name)));
      }
      const computer = computerStateOf(error);
      if (computer) setComputerState(computer);
      reject(new ApiError(call.status, error));
    };
    call.onerror = () => reject(new ApiError(0, "offline"));
    call.onabort = () => reject(new ApiError(0, "stopped"));
    signal.addEventListener("abort", () => call.abort(), { once: true });
    call.send(form);
  });
}
