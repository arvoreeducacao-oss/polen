const widest = 360;
const screenShare = 0.846;
const slack = 8;
const flick = 0.4;
const longestMs = 320;
const shortestMs = 140;
const curve = "cubic-bezier(0.32, 0.72, 0, 1)";
const drift = 60;
const farOpacity = 0.35;

export type SlidePath = "still" | "slide" | "other";

export function menuWidth(screen: number): number {
  return Math.round(Math.min(screen * screenShare, widest));
}

export function slidePath({ dx, dy, open }: { dx: number; dy: number; open: boolean }): SlidePath {
  if (Math.hypot(dx, dy) <= slack) return "still";
  const sideways = Math.abs(dx) > Math.abs(dy) * 1.4;
  return sideways && dx < 0 === open ? "slide" : "other";
}

export function settlesOpen({ at, width, speed }: { at: number; width: number; speed: number }): boolean {
  if (Math.abs(speed) > flick) return speed > 0;
  return at > width / 2;
}

export function settleMs({ left, width, speed }: { left: number; width: number; speed: number }): number {
  if (left <= 0) return 0;
  const steady = longestMs * Math.sqrt(left / width);
  const thrown = Math.abs(speed) > flick ? (left / Math.abs(speed)) * 2 : steady;
  return Math.round(Math.min(longestMs, Math.max(shortestMs, Math.min(steady, thrown))));
}

export type MenuParts = { page: HTMLElement; under: HTMLElement; veil: HTMLElement };

export type MenuSlide = {
  width: () => number;
  hold: () => number;
  follow: (at: number) => void;
  settle: (open: boolean, speed?: number) => void;
  refit: () => void;
  stop: () => void;
};

const moved = ["transition", "transform", "opacity"];

export function createMenuSlide({
  page,
  under,
  veil,
  reduced,
  onRaised,
}: MenuParts & { reduced: () => boolean; onRaised: (raised: boolean) => void }): MenuSlide {
  let raised = false;
  let goal: boolean | null = false;
  let timer = 0;

  const width = () => menuWidth(page.clientWidth);
  const place = () => (raised ? new DOMMatrixReadOnly(getComputedStyle(page).transform).m41 : 0);

  const put = (at: number, ms: number) => {
    const shown = at / width();
    const over = (...names: string[]) => (ms > 0 ? names.map((name) => `${name} ${ms}ms ${curve}`).join(", ") : "none");
    page.style.transition = over("transform");
    under.style.transition = over("transform", "opacity");
    veil.style.transition = over("opacity");
    page.style.transform = `translate3d(${at}px, 0, 0)`;
    under.style.transform = `translate3d(${(shown - 1) * drift}px, 0, 0)`;
    under.style.opacity = String(farOpacity + (1 - farOpacity) * shown);
    veil.style.opacity = String(shown);
  };

  const raise = () => {
    window.clearTimeout(timer);
    if (raised) return;
    raised = true;
    document.documentElement.dataset.phoneMenu = "on";
    onRaised(true);
    put(0, 0);
    place();
  };

  const lower = () => {
    window.clearTimeout(timer);
    if (!raised) return;
    raised = false;
    delete document.documentElement.dataset.phoneMenu;
    for (const part of [page, under, veil]) for (const name of moved) part.style.removeProperty(name);
    onRaised(false);
  };

  return {
    width,
    hold: () => {
      goal = null;
      if (reduced()) return place();
      raise();
      const at = place();
      put(at, 0);
      return at;
    },
    follow: (at) => {
      if (!reduced()) put(Math.min(Math.max(at, 0), width()), 0);
    },
    settle: (open, speed = 0) => {
      if (goal === open) return;
      goal = open;
      if (!open && !raised) return;
      raise();
      const to = open ? width() : 0;
      const ms = reduced() ? 0 : settleMs({ left: Math.abs(to - place()), width: width(), speed });
      put(to, ms);
      if (open) return;
      if (ms === 0) lower();
      else timer = window.setTimeout(lower, ms + 20);
    },
    refit: () => {
      if (goal) put(width(), 0);
    },
    stop: lower,
  };
}
