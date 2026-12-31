import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { api } from "../../lib/api.ts";
import { usePhoneWidth } from "../../lib/layout.tsx";
import { keys } from "../../lib/queries.ts";
import { needsHomeScreen, runningInstalled, usePushNotifications } from "../approvals/push-switch.tsx";
import { InstallSheet } from "./install-sheet.tsx";
import { NotificationsIntro } from "./notifications-intro.tsx";
import {
  finishInstall,
  finishPushIntro,
  onboardingStep,
  snoozeInstall,
  storedOnboarding,
  type InstallPlatform,
} from "./onboarding.ts";
import "./phone.css";

type InstallPromptEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
};

export function PhoneOnboarding() {
  const phone = usePhoneWidth();
  const me = useQuery({ queryKey: keys.me, queryFn: api.me, retry: false });
  const push = usePushNotifications();
  const [stored, setStored] = useState(storedOnboarding);
  const [installEvent, setInstallEvent] = useState<InstallPromptEvent | null>(null);
  const [installed] = useState(runningInstalled);
  const [now] = useState(() => Date.now());
  const [sheetPlatform, setSheetPlatform] = useState<Exclude<InstallPlatform, null>>("ios");
  const [pushOpen, setPushOpen] = useState(false);

  useEffect(() => {
    const onPrompt = (event: Event) => {
      event.preventDefault();
      setInstallEvent(event as InstallPromptEvent);
    };
    const onInstalled = () => {
      finishInstall();
      setStored(storedOnboarding());
      setInstallEvent(null);
    };
    window.addEventListener("beforeinstallprompt", onPrompt);
    window.addEventListener("appinstalled", onInstalled);
    return () => {
      window.removeEventListener("beforeinstallprompt", onPrompt);
      window.removeEventListener("appinstalled", onInstalled);
    };
  }, []);

  const platform: InstallPlatform = needsHomeScreen(navigator.userAgent, installed)
    ? "ios"
    : installEvent
      ? "android"
      : null;
  const step = onboardingStep({
    phone,
    server: me.data?.mode === "server",
    installed,
    platform,
    ...stored,
    push: push.state,
    now,
  });

  if (step === "install" && platform && platform !== sheetPlatform) setSheetPlatform(platform);
  if (step === "notifications" && !pushOpen) setPushOpen(true);

  useEffect(() => {
    if (!pushOpen || (push.state !== "on" && push.state !== "blocked")) return;
    finishPushIntro();
    setStored(storedOnboarding());
    setPushOpen(false);
  }, [pushOpen, push.state]);

  const snooze = () => {
    snoozeInstall(Date.now());
    setStored(storedOnboarding());
  };

  const added = () => {
    finishInstall();
    setStored(storedOnboarding());
  };

  const install = async () => {
    if (!installEvent) return;
    await installEvent.prompt();
    const choice = await installEvent.userChoice;
    setInstallEvent(null);
    if (choice.outcome === "accepted") added();
    else snooze();
  };

  return (
    <>
      <InstallSheet
        open={step === "install"}
        platform={sheetPlatform}
        onNotNow={snooze}
        onAdded={added}
        onInstall={() => void install()}
      />
      {pushOpen ? (
        <NotificationsIntro
          state={push.state}
          onTurnOn={() => void push.turnOn()}
          onLater={() => {
            finishPushIntro();
            setStored(storedOnboarding());
            setPushOpen(false);
          }}
        />
      ) : null}
    </>
  );
}
