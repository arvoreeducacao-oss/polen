import type { PushState } from "../approvals/push-switch.tsx";

export type InstallPlatform = "ios" | "android" | null;
export type OnboardingStep = "install" | "notifications" | null;

export const installSnoozeMs = 14 * 24 * 60 * 60 * 1000;

const installSnoozedKey = "polen.install.snoozedUntil";
const installDoneKey = "polen.install.done";
const pushIntroDoneKey = "polen.push.introDone";

export type OnboardingInput = {
  phone: boolean;
  server: boolean;
  installed: boolean;
  platform: InstallPlatform;
  installSnoozedUntil: number;
  installDone: boolean;
  push: PushState;
  pushIntroDone: boolean;
  now: number;
};

export function onboardingStep(input: OnboardingInput): OnboardingStep {
  if (!input.phone || !input.server) return null;
  if (!input.installed) {
    if (!input.platform || input.installDone || input.installSnoozedUntil > input.now) return null;
    return "install";
  }
  return input.push === "off" && !input.pushIntroDone ? "notifications" : null;
}

function read(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function write(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    return;
  }
}

export function storedOnboarding(): Pick<OnboardingInput, "installSnoozedUntil" | "installDone" | "pushIntroDone"> {
  return {
    installSnoozedUntil: Number(read(installSnoozedKey)) || 0,
    installDone: read(installDoneKey) === "1",
    pushIntroDone: read(pushIntroDoneKey) === "1",
  };
}

export function snoozeInstall(now: number): void {
  write(installSnoozedKey, String(now + installSnoozeMs));
}

export function finishInstall(): void {
  write(installDoneKey, "1");
}

export function finishPushIntro(): void {
  write(pushIntroDoneKey, "1");
}
