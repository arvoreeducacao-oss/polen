import type { ReactNode, Ref } from "react";

export function FilesShell({
  heading,
  actions,
  scrollRef,
  children,
}: {
  heading: ReactNode;
  actions: ReactNode;
  scrollRef?: Ref<HTMLDivElement>;
  children: ReactNode;
}) {
  return (
    <div className="files-body">
      <div className="files-top">
        <div className="files-top-title">{heading}</div>
        <span className="sp" />
        {actions}
      </div>
      <div className="scroll" ref={scrollRef}>
        <div className="files-in drive-page">{children}</div>
      </div>
    </div>
  );
}
