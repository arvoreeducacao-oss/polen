import type { ReactNode } from "react";
import { FilesShell } from "../files/files-shell.tsx";

export function DrivePage({
  title,
  heading,
  actions,
  children,
}: {
  title: string;
  heading?: ReactNode;
  actions: ReactNode;
  children: ReactNode;
}) {
  return (
    <FilesShell heading={heading ?? <h1 className="files-top-h">{title}</h1>} actions={actions}>
      {children}
    </FilesShell>
  );
}
