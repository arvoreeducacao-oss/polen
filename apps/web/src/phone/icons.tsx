import { rastroGrain, rastroTrail } from "@polen/shared/brand";
import { composeBox, composePen } from "./app-icons.ts";

export type PhoneIconProps = { size?: number; className?: string };

export function ComposeIcon({ size = 24, className }: PhoneIconProps) {
  return (
    <svg
      className={className}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="currentColor"
      stroke="currentColor"
      aria-hidden="true"
    >
      <path d={composeBox} fill="none" strokeWidth="2" strokeLinecap="round" />
      <path d={composePen} strokeWidth="1" strokeLinejoin="round" />
    </svg>
  );
}

export function AgentIcon({ size = 24, className }: PhoneIconProps) {
  return (
    <svg className={className} width={size} height={size} viewBox="10 5 84 84" aria-hidden="true">
      <path d={rastroTrail} fill="none" stroke="currentColor" strokeWidth="8.6" strokeLinecap="round" />
      <circle cx={rastroGrain.cx} cy={rastroGrain.cy} r="9.5" fill="currentColor" />
    </svg>
  );
}
