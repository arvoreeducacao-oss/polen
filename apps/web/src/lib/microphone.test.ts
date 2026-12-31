import { describe, expect, it } from "vitest";
import {
  audioInputs,
  deviceIsGone,
  labelsHidden,
  microphoneConstraints,
  parseSavedMicrophone,
  resolveMicrophone,
  systemDefaultName,
} from "./microphone.ts";

const input = (deviceId: string, label: string) => ({ deviceId, label, kind: "audioinput" as const });

describe("microphone choice", () => {
  const devices = [
    input("default", "Default - Northwind Desk Mic"),
    input("communications", "Communications - Northwind Desk Mic"),
    input("mic-desk", "Northwind Desk Mic"),
    input("mic-headset", "Northwind Headset"),
    { deviceId: "speaker", label: "Speakers", kind: "audiooutput" as const },
  ];

  it("lists real inputs only, without the browser's virtual ones", () => {
    expect(audioInputs(devices)).toEqual([
      { deviceId: "mic-desk", label: "Northwind Desk Mic" },
      { deviceId: "mic-headset", label: "Northwind Headset" },
    ]);
  });

  it("names the system default from the virtual entry", () => {
    expect(systemDefaultName(devices)).toBe("Northwind Desk Mic");
    expect(systemDefaultName([input("mic-desk", "Northwind Desk Mic")])).toBe("");
  });

  it("keeps unnamed inputs apart before permission", () => {
    const hidden = audioInputs([input("", ""), input("", "")]);
    expect(hidden).toHaveLength(2);
    expect(labelsHidden(hidden)).toBe(true);
    expect(labelsHidden(audioInputs(devices))).toBe(false);
    expect(labelsHidden([])).toBe(false);
  });

  it("finds the saved microphone by id, then by name", () => {
    const options = audioInputs(devices);
    expect(resolveMicrophone({ deviceId: "mic-headset", label: "Northwind Headset" }, options)).toBe("mic-headset");
    expect(resolveMicrophone({ deviceId: "old-id", label: "Northwind Headset" }, options)).toBe("mic-headset");
    expect(resolveMicrophone({ deviceId: "old-id", label: "Unplugged Mic" }, options)).toBeNull();
    expect(resolveMicrophone({ deviceId: "old-id", label: "" }, options)).toBeNull();
    expect(resolveMicrophone(null, options)).toBeNull();
  });

  it("asks for the exact device only when one is chosen", () => {
    expect(microphoneConstraints("mic-desk")).toEqual({
      echoCancellation: true,
      noiseSuppression: true,
      deviceId: { exact: "mic-desk" },
    });
    expect(microphoneConstraints(null)).toEqual({ echoCancellation: true, noiseSuppression: true });
  });

  it("reads back only a well-formed saved choice", () => {
    expect(parseSavedMicrophone({ deviceId: "mic-desk", label: "Northwind Desk Mic" })).toEqual({
      deviceId: "mic-desk",
      label: "Northwind Desk Mic",
    });
    expect(parseSavedMicrophone({ deviceId: "", label: "x" })).toBeNull();
    expect(parseSavedMicrophone({ deviceId: 3, label: "x" })).toBeNull();
    expect(parseSavedMicrophone("mic-desk")).toBeNull();
  });

  it("falls back only when the device is gone, not when access is refused", () => {
    expect(deviceIsGone({ name: "OverconstrainedError" })).toBe(true);
    expect(deviceIsGone({ name: "NotFoundError" })).toBe(true);
    expect(deviceIsGone({ name: "NotAllowedError" })).toBe(false);
    expect(deviceIsGone(null)).toBe(false);
  });
});
