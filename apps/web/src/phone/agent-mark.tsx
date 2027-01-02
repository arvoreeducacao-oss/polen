import { RobotIcon } from "@phosphor-icons/react";
import { AgentIcon, CompanyAgentsIcon } from "../components/icons.tsx";
import { usePhoneScreens } from "./phone-screens.ts";

export function AgentMark({ of, size }: { of: "person" | "company"; size: number }) {
  const phone = usePhoneScreens();
  if (!phone) return <RobotIcon size={size} />;
  const Shape = of === "person" ? AgentIcon : CompanyAgentsIcon;
  return <Shape size={size} weight="fill" />;
}
