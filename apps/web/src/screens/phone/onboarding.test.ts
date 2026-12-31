import { describe, expect, it } from "vitest";
import { onboardingStep, type OnboardingInput } from "./onboarding.ts";

const base: OnboardingInput = {
  phone: true,
  server: true,
  installed: false,
  platform: "ios",
  installSnoozedUntil: 0,
  installDone: false,
  push: "install",
  pushIntroDone: false,
  now: 1_000,
};

describe("phone onboarding", () => {
  it("invites a phone browser to install Pólen", () => {
    expect(onboardingStep(base)).toBe("install");
    expect(onboardingStep({ ...base, platform: "android" })).toBe("install");
  });

  it("stays quiet on a computer, on a local engine, or where the browser cannot install", () => {
    expect(onboardingStep({ ...base, phone: false })).toBeNull();
    expect(onboardingStep({ ...base, server: false })).toBeNull();
    expect(onboardingStep({ ...base, platform: null })).toBeNull();
  });

  it("respects not now until the snooze ends, and never asks again once added", () => {
    expect(onboardingStep({ ...base, installSnoozedUntil: 2_000 })).toBeNull();
    expect(onboardingStep({ ...base, installSnoozedUntil: 500 })).toBe("install");
    expect(onboardingStep({ ...base, installDone: true })).toBeNull();
  });

  it("asks the installed app to turn on notifications once, only while they are off", () => {
    const installed = { ...base, installed: true, platform: null };
    expect(onboardingStep({ ...installed, push: "off" })).toBe("notifications");
    expect(onboardingStep({ ...installed, push: "on" })).toBeNull();
    expect(onboardingStep({ ...installed, push: "blocked" })).toBeNull();
    expect(onboardingStep({ ...installed, push: "checking" })).toBeNull();
    expect(onboardingStep({ ...installed, push: "off", pushIntroDone: true })).toBeNull();
  });
});
