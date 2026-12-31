import { CaretDownIcon, CheckIcon } from "@phosphor-icons/react";
import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { nextEnabledIndex, typeaheadIndex } from "./select-keys.ts";

export type SelectOption<T extends string> = {
  value: T;
  label: string;
  icon?: ReactNode;
  disabled?: boolean;
  danger?: boolean;
};
export type SelectGroup<T extends string> = { label?: string; options: SelectOption<T>[] };

type Placement = { left: number; top: number; minWidth: number; side: "top" | "bottom" };

const menuGap = 4;
const menuMaxHeight = 320;

export function SelectMenu<T extends string>({
  id,
  value,
  groups,
  onChange,
  label,
  disabled = false,
  className = "field",
  style,
  fill = false,
  leading,
  renderTrigger,
}: {
  id?: string;
  value: T;
  groups: SelectGroup<T>[];
  onChange: (value: T) => void;
  label?: string;
  disabled?: boolean;
  className?: string;
  style?: CSSProperties;
  fill?: boolean;
  leading?: ReactNode;
  renderTrigger?: (selected: SelectOption<T> | undefined) => ReactNode;
}) {
  const listId = useId();
  const optionId = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const text = useRef<HTMLSpanElement>(null);
  const [cut, setCut] = useState(false);
  const typed = useRef({ text: "", at: 0 });
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const [placement, setPlacement] = useState<Placement | null>(null);
  const options = groups.flatMap((group) => group.options);
  const selectedIndex = options.findIndex((option) => option.value === value);
  const selected = options[selectedIndex];
  const enabled = options.map((option) => !option.disabled);

  const place = useCallback(() => {
    const box = trigger.current?.getBoundingClientRect();
    if (!box) return;
    const below = window.innerHeight - box.bottom;
    const side = below < Math.min(menuMaxHeight, 240) && box.top > below ? ("top" as const) : ("bottom" as const);
    setPlacement({
      left: box.left,
      top: side === "bottom" ? box.bottom + menuGap : box.top - menuGap,
      minWidth: box.width,
      side,
    });
  }, []);

  const show = (start: "selected" | "first" | "last") => {
    if (disabled) return;
    const first = nextEnabledIndex(enabled, -1, 1);
    const last = nextEnabledIndex(enabled, enabled.length, -1);
    setActive(start === "first" ? first : start === "last" ? last : selectedIndex >= 0 ? selectedIndex : first);
    place();
    setOpen(true);
  };

  const close = () => {
    setOpen(false);
    setActive(-1);
  };

  const choose = (index: number) => {
    const option = options[index];
    if (!option || option.disabled) return;
    if (option.value !== value) onChange(option.value);
    close();
  };

  useLayoutEffect(() => {
    if (!open || !placement || !list.current) return;
    const width = list.current.offsetWidth;
    const fitted = Math.max(8, Math.min(placement.left, window.innerWidth - width - 8));
    if (fitted !== placement.left) setPlacement({ ...placement, left: fitted });
  }, [open, placement]);

  useLayoutEffect(() => {
    if (!open || active < 0) return;
    document.getElementById(`${optionId}-${active}`)?.scrollIntoView({ block: "nearest" });
  }, [open, active, optionId]);

  useEffect(() => {
    if (!open) return;
    const onPointer = (event: MouseEvent) => {
      const target = event.target as Node;
      if (trigger.current?.contains(target) || list.current?.contains(target)) return;
      close();
    };
    const onViewport = (event: Event) => {
      if (list.current && event.target instanceof Node && list.current.contains(event.target)) return;
      close();
    };
    document.addEventListener("mousedown", onPointer);
    window.addEventListener("resize", onViewport);
    window.addEventListener("scroll", onViewport, true);
    return () => {
      document.removeEventListener("mousedown", onPointer);
      window.removeEventListener("resize", onViewport);
      window.removeEventListener("scroll", onViewport, true);
    };
  }, [open]);

  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    const key = event.key;
    if (!open) {
      if (key === "ArrowDown" || key === "ArrowUp" || key === "Enter" || key === " ") {
        event.preventDefault();
        show("selected");
        return;
      }
      if (key === "Home" || key === "End") {
        event.preventDefault();
        show(key === "Home" ? "first" : "last");
        return;
      }
    } else {
      if (key === "ArrowDown" || key === "ArrowUp") {
        event.preventDefault();
        if (event.altKey && key === "ArrowUp") {
          choose(active);
          return;
        }
        setActive((current) => nextEnabledIndex(enabled, current, key === "ArrowDown" ? 1 : -1));
        return;
      }
      if (key === "Home" || key === "End") {
        event.preventDefault();
        setActive(key === "Home" ? nextEnabledIndex(enabled, -1, 1) : nextEnabledIndex(enabled, enabled.length, -1));
        return;
      }
      if (key === "Enter" || key === " ") {
        event.preventDefault();
        choose(active);
        return;
      }
      if (key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        close();
        return;
      }
      if (key === "Tab") {
        choose(active);
        return;
      }
    }
    if (key.length === 1 && !event.metaKey && !event.ctrlKey && !event.altKey) {
      const now = Date.now();
      const text = now - typed.current.at < 700 ? typed.current.text + key : key;
      typed.current = { text, at: now };
      const from = open ? active : selectedIndex;
      const found = typeaheadIndex(
        options.map((option) => option.label),
        enabled,
        text,
        from,
      );
      if (found < 0) return;
      if (open) setActive(found);
      else choose(found);
    }
  };

  let index = -1;
  const menu =
    open && placement
      ? createPortal(
          <div
            ref={list}
            id={listId}
            role="listbox"
            aria-label={label}
            className="pop select-menu-list"
            onPointerDown={(event) => event.stopPropagation()}
            onMouseDown={(event) => event.stopPropagation()}
            data-side={placement.side}
            style={{
              left: placement.left,
              minWidth: placement.minWidth,
              ...(placement.side === "bottom"
                ? { top: placement.top }
                : { bottom: window.innerHeight - placement.top }),
            }}
          >
            {groups.map((group, groupIndex) => (
              <div key={group.label ?? groupIndex} role="group" aria-label={group.label}>
                {group.label ? <div className="select-menu-group">{group.label}</div> : null}
                {group.options.map((option) => {
                  index += 1;
                  const current = index;
                  const chosen = option.value === value;
                  return (
                    <div
                      key={option.value}
                      id={`${optionId}-${current}`}
                      role="option"
                      aria-selected={chosen}
                      aria-disabled={option.disabled || undefined}
                      className={`select-menu-option${current === active ? " active" : ""}${option.danger ? " danger" : ""}`}
                      onMouseEnter={() => !option.disabled && setActive(current)}
                      onMouseDown={(event) => event.preventDefault()}
                      onClick={() => choose(current)}
                    >
                      {option.icon ? <span className="select-menu-icon">{option.icon}</span> : null}
                      <span className="select-menu-label">{option.label}</span>
                      {chosen ? <CheckIcon size={14} className="select-menu-check" aria-hidden="true" /> : null}
                    </div>
                  );
                })}
              </div>
            ))}
          </div>,
          document.body,
        )
      : null;

  return (
    <span className={`select-menu${fill ? " fill" : ""}`}>
      <button
        ref={trigger}
        id={id}
        type="button"
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-activedescendant={open && active >= 0 ? `${optionId}-${active}` : undefined}
        aria-label={label}
        disabled={disabled}
        className={`${className} select-trigger`}
        style={style}
        title={cut && selected ? selected.label : undefined}
        onPointerEnter={() => setCut(Boolean(text.current && text.current.scrollWidth > text.current.clientWidth))}
        onFocus={() => setCut(Boolean(text.current && text.current.scrollWidth > text.current.clientWidth))}
        onClick={() => (open ? close() : show("selected"))}
        onKeyDown={onKeyDown}
        onBlur={(event) => {
          if (list.current && event.relatedTarget instanceof Node && list.current.contains(event.relatedTarget)) return;
          close();
        }}
      >
        {renderTrigger ? (
          renderTrigger(selected)
        ) : (
          <>
            {leading}
            {selected?.icon ? <span className="select-menu-icon">{selected.icon}</span> : null}
            <span className="select-trigger-label">
              <span ref={text} className="select-trigger-text">
                {selected?.label ?? ""}
              </span>
              {options.map((option) => (
                <span key={option.value} className="select-trigger-ghost" aria-hidden="true">
                  {option.label}
                </span>
              ))}
            </span>
            <CaretDownIcon size={12} className="select-trigger-caret" aria-hidden="true" />
          </>
        )}
      </button>
      {menu}
    </span>
  );
}
