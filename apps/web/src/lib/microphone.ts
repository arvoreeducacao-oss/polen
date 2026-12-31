export type MicrophoneOption = { deviceId: string; label: string };
export type SavedMicrophone = { deviceId: string; label: string };

const storageKey = "polen.microphone";
export const microphoneChangeEvent = "polen:microphone";
const virtualDeviceIds = new Set(["default", "communications"]);
const defaultPrefix = /^default\s*-\s*/i;

type DeviceLike = Pick<MediaDeviceInfo, "deviceId" | "kind" | "label">;

export function readSavedMicrophone(): SavedMicrophone | null {
  try {
    const raw = window.localStorage.getItem(storageKey);
    if (!raw) return null;
    return parseSavedMicrophone(JSON.parse(raw));
  } catch {
    return null;
  }
}

export function parseSavedMicrophone(value: unknown): SavedMicrophone | null {
  if (typeof value !== "object" || value === null) return null;
  const { deviceId, label } = value as Record<string, unknown>;
  if (typeof deviceId !== "string" || deviceId.length === 0 || deviceId.length > 512) return null;
  if (typeof label !== "string" || label.length > 512) return null;
  return { deviceId, label };
}

export function saveMicrophone(choice: SavedMicrophone | null): void {
  try {
    if (choice) window.localStorage.setItem(storageKey, JSON.stringify(choice));
    else window.localStorage.removeItem(storageKey);
  } catch {
    return;
  }
  window.dispatchEvent(new Event(microphoneChangeEvent));
}

export function audioInputs(devices: readonly DeviceLike[]): MicrophoneOption[] {
  const seen = new Set<string>();
  const options: MicrophoneOption[] = [];
  for (const device of devices) {
    if (device.kind !== "audioinput" || virtualDeviceIds.has(device.deviceId)) continue;
    const key = device.deviceId || `unnamed-${options.length}`;
    if (seen.has(key)) continue;
    seen.add(key);
    options.push({ deviceId: device.deviceId, label: device.label });
  }
  return options;
}

export function systemDefaultName(devices: readonly DeviceLike[]): string {
  const virtual = devices.find((device) => device.kind === "audioinput" && device.deviceId === "default");
  return virtual?.label.replace(defaultPrefix, "").trim() ?? "";
}

export function labelsHidden(options: readonly MicrophoneOption[]): boolean {
  return options.length > 0 && options.every((option) => option.label === "");
}

export function resolveMicrophone(saved: SavedMicrophone | null, options: readonly MicrophoneOption[]): string | null {
  if (!saved) return null;
  if (options.some((option) => option.deviceId === saved.deviceId)) return saved.deviceId;
  if (!saved.label) return null;
  return options.find((option) => option.label === saved.label)?.deviceId ?? null;
}

export function microphoneConstraints(deviceId: string | null): MediaTrackConstraints {
  const base: MediaTrackConstraints = { echoCancellation: true, noiseSuppression: true };
  return deviceId ? { ...base, deviceId: { exact: deviceId } } : base;
}

export function deviceIsGone(error: unknown): boolean {
  const name = typeof error === "object" && error !== null && "name" in error ? String(error.name) : "";
  return name === "OverconstrainedError" || name === "NotFoundError" || name === "NotReadableError";
}

export async function listMicrophones(): Promise<DeviceLike[]> {
  if (!navigator.mediaDevices?.enumerateDevices) return [];
  return await navigator.mediaDevices.enumerateDevices().catch(() => []);
}

export async function openMicrophone(): Promise<{ stream: MediaStream; usedDefault: boolean }> {
  const saved = readSavedMicrophone();
  if (saved) {
    const options = audioInputs(await listMicrophones());
    const chosen = resolveMicrophone(saved, options) ?? (labelsHidden(options) ? saved.deviceId : null);
    if (chosen) {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: microphoneConstraints(chosen) });
        return { stream, usedDefault: false };
      } catch (error) {
        if (!deviceIsGone(error)) throw error;
      }
    }
  }
  const stream = await navigator.mediaDevices.getUserMedia({ audio: microphoneConstraints(null) });
  return { stream, usedDefault: saved !== null };
}
