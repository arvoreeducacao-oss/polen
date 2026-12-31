import type { ReactNode } from "react";
import { MenuOpener } from "./menu/menu-opener.tsx";

export function PhoneTop({
  title,
  menu = <MenuOpener />,
  children,
}: {
  title: string;
  menu?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <header className="ph-top">
      {menu}
      <h1 className="ph-cut">{title}</h1>
      {children}
    </header>
  );
}
