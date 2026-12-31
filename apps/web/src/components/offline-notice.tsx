import { CloudSlashIcon } from "@phosphor-icons/react";
import type { ReactNode } from "react";

export function OfflineNotice({ children }: { children: ReactNode }) {
  return (
    <div className="notice offline-notice" role="status">
      <CloudSlashIcon size={18} aria-hidden="true" />
      <div className="nx">{children}</div>
    </div>
  );
}
