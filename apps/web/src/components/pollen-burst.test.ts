import { afterEach, describe, expect, it, vi } from "vitest";
import { setMotionChoice } from "./motion.tsx";
import { pollenGrains, releasePollen } from "./pollen-burst.tsx";

type Listener = () => void;

class FakeElement {
  className = "";
  children: FakeElement[] = [];
  parent: FakeElement | null = null;
  listeners: Listener[] = [];
  style = {
    values: new Map<string, string>(),
    left: "",
    top: "",
    setProperty(name: string, value: string) {
      this.values.set(name, value);
    },
  };
  get childElementCount() {
    return this.children.length;
  }
  append(child: FakeElement) {
    child.parent = this;
    this.children.push(child);
  }
  remove() {
    if (this.parent) this.parent.children = this.parent.children.filter((child) => child !== this);
    this.parent = null;
  }
  addEventListener(_name: string, listener: Listener) {
    this.listeners.push(listener);
  }
}

function stubPage() {
  const body = new FakeElement();
  vi.stubGlobal("document", { body, createElement: () => new FakeElement() });
  vi.stubGlobal("window", {
    setTimeout: () => 0,
    matchMedia: () => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined }),
  });
  return body;
}

const origin = { getBoundingClientRect: vi.fn(() => ({ left: 100, top: 40, width: 60, height: 36 })) };

afterEach(() => {
  setMotionChoice("system");
  vi.unstubAllGlobals();
  origin.getBoundingClientRect.mockClear();
});

describe("pollenGrains", () => {
  it("keeps to about ten small grains in the honey palette", () => {
    expect(pollenGrains).toHaveLength(10);
    for (const grain of pollenGrains) {
      expect(["honey", "grain", "edge"]).toContain(grain.tone);
      expect(grain.size).toBeLessThanOrEqual(6);
    }
  });
});

describe("releasePollen", () => {
  it("spawns nothing when the person chose reduced motion", () => {
    setMotionChoice("reduced");
    const body = stubPage();
    releasePollen(origin as unknown as HTMLElement);
    expect(body.children).toHaveLength(0);
    expect(origin.getBoundingClientRect).not.toHaveBeenCalled();
  });

  it("releases every grain at the centre of the button and removes them when the animation ends", () => {
    setMotionChoice("full");
    const body = stubPage();
    releasePollen(origin as unknown as HTMLElement);
    const [burst] = body.children;
    expect(burst?.style.left).toBe("130px");
    expect(burst?.style.top).toBe("58px");
    expect(burst?.children).toHaveLength(pollenGrains.length);
    for (const grain of [...(burst?.children ?? [])]) for (const listener of grain.listeners) listener();
    expect(burst?.children).toHaveLength(0);
    expect(body.children).toHaveLength(0);
  });
});
