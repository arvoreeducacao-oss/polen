import { useEffect, type ReactNode } from "react";

export function SkillDialog({
  title,
  help,
  onClose,
  children,
}: {
  title: string;
  help?: string;
  onClose: () => void;
  children: ReactNode;
}) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div className="dialog-scrim" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <div className="dialog" role="dialog" aria-modal="true" aria-labelledby="skill-dialog-title">
        <h2 className="h2" id="skill-dialog-title">
          {title}
        </h2>
        {help ? (
          <p className="sub2" style={{ margin: "4px 0 14px" }}>
            {help}
          </p>
        ) : null}
        {children}
      </div>
    </div>
  );
}
