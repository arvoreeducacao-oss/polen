import {
  AirplaneTiltIcon,
  CalendarBlankIcon,
  CircleIcon,
  CurrencyCircleDollarIcon,
  EnvelopeSimpleIcon,
  FileTextIcon,
  TableIcon,
  UsersThreeIcon,
  type Icon,
  type IconWeight,
} from "@phosphor-icons/react";
import { ChatIcon, TasksIcon } from "../../../components/icons.tsx";
import type { AgentSubjectIcon } from "@polen/shared";

const icons: Record<AgentSubjectIcon, Icon> = {
  mail: EnvelopeSimpleIcon,
  calendar: CalendarBlankIcon,
  chat: ChatIcon,
  table: TableIcon,
  file: FileTextIcon,
  task: TasksIcon,
  travel: AirplaneTiltIcon,
  people: UsersThreeIcon,
  money: CurrencyCircleDollarIcon,
  other: CircleIcon,
};

export function SubjectIcon({
  icon,
  size = 15,
  weight = "bold",
}: {
  icon: AgentSubjectIcon;
  size?: number;
  weight?: IconWeight;
}) {
  const Glyph = icons[icon];
  return <Glyph size={size} weight={weight} aria-hidden="true" />;
}
