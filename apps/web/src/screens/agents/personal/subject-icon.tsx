import {
  AirplaneTiltIcon,
  CalendarBlankIcon,
  ChatCircleIcon,
  CircleIcon,
  CurrencyCircleDollarIcon,
  EnvelopeSimpleIcon,
  FileTextIcon,
  ListChecksIcon,
  TableIcon,
  UsersThreeIcon,
  type Icon,
  type IconWeight,
} from "@phosphor-icons/react";
import type { AgentSubjectIcon } from "@polen/shared";

const icons: Record<AgentSubjectIcon, Icon> = {
  mail: EnvelopeSimpleIcon,
  calendar: CalendarBlankIcon,
  chat: ChatCircleIcon,
  table: TableIcon,
  file: FileTextIcon,
  task: ListChecksIcon,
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
