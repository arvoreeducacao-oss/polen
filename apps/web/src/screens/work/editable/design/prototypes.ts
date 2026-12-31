import type { Design, DesignDevice, DesignFrame } from "@polen/shared";
import { frameIsPlayable } from "./play.ts";
import { flowLinks } from "./toolbar-filters.ts";

export type FlowDevice = Exclude<DesignDevice, "custom">;

export type PrototypeFlow = {
  kind: "flow";
  id: string;
  name: string;
  device: FlowDevice;
  detail: { device: FlowDevice } | { frame: string } | null;
  start: string;
  frames: ReadonlySet<string>;
};

export type PrototypeChoice = PrototypeFlow | { kind: "page"; id: string; name: string };

type PrototypeSource = Pick<Design, "frames" | "sections" | "start" | "prototypes">;

const phoneWidth = 480;
const tabletWidth = 1024;

export function flowDevice(frame: Pick<DesignFrame, "device" | "width">): FlowDevice {
  if (frame.device !== "custom") return frame.device;
  if (frame.width <= phoneWidth) return "phone";
  return frame.width <= tabletWidth ? "tablet" : "desktop";
}

function linkedGroups(frames: readonly DesignFrame[]): (frame: DesignFrame) => string {
  const parents = new Map(frames.map((frame) => [frame.id, frame.id]));
  const rootOf = (id: string): string => {
    let root = id;
    for (let parent = parents.get(root); parent !== undefined && parent !== root; parent = parents.get(root)) {
      root = parent;
    }
    return root;
  };
  const linked = new Set<string>();
  for (const { from, to } of flowLinks(frames)) {
    linked.add(from).add(to);
    parents.set(rootOf(from), rootOf(to));
  }
  return (frame) => (linked.has(frame.id) ? rootOf(frame.id) : flowDevice(frame));
}

function flowsOf(
  members: readonly DesignFrame[],
  sectionName: string | null,
  groupOf: (frame: DesignFrame) => string,
  start: string | null,
): PrototypeFlow[] {
  const groups = new Map<string, DesignFrame[]>();
  for (const frame of members.filter(frameIsPlayable)) {
    const key = groupOf(frame);
    groups.set(key, [...(groups.get(key) ?? []), frame]);
  }
  const still = groups.size === 0;
  if (still) {
    const first = members.find((frame) => frame.id === start);
    if (first) groups.set(first.id, [first]);
  }
  for (const frame of members) {
    if (!frameIsPlayable(frame) && groupOf(frame) !== flowDevice(frame)) groups.get(groupOf(frame))?.push(frame);
  }
  const all = [...groups.values()];
  const devices = all.map((frames) => flowDevice(frames[0] as DesignFrame));
  const devicesDiffer = new Set(devices).size === all.length;
  return all.map((frames, index) => {
    const first = frames[0] as DesignFrame;
    const device = devices[index] as FlowDevice;
    const alone = all.length === 1;
    const detail = alone || sectionName === null ? null : devicesDiffer ? { device } : { frame: first.name };
    return {
      kind: "flow",
      id: first.id,
      name: sectionName ?? first.name,
      device,
      detail,
      start: frames.find((frame) => frame.id === start)?.id ?? first.id,
      frames: new Set((still ? members : frames).map((frame) => frame.id)),
    };
  });
}

export function prototypeChoices(design: PrototypeSource): PrototypeChoice[] {
  const groupOf = linkedGroups(design.frames);
  const places = new Map(design.frames.map((frame) => [frame.id, frame]));
  const sections: { id: string | null; name: string | null }[] = [...(design.sections ?? []), { id: null, name: null }];
  const flows = sections.flatMap(({ id, name }) =>
    flowsOf(
      design.frames.filter((frame) => (frame.section ?? null) === id),
      name,
      groupOf,
      design.start,
    ),
  );
  const top = (flow: PrototypeFlow) => Math.min(...[...flow.frames].map((id) => places.get(id)?.y ?? 0));
  const ordered = flows
    .map((flow, index) => ({ flow, index, top: top(flow) }))
    .sort((first, second) => first.top - second.top || first.index - second.index)
    .map(({ flow }) => flow);
  const pages = (design.prototypes ?? []).map(({ id, name }): PrototypeChoice => ({ kind: "page", id, name }));
  return [...ordered, ...pages];
}

export function flowOfFrame(choices: readonly PrototypeChoice[], frameId: string | null): PrototypeFlow | null {
  if (!frameId) return null;
  return (
    choices.find((choice): choice is PrototypeFlow => choice.kind === "flow" && choice.frames.has(frameId)) ?? null
  );
}

export function activePrototype(
  choices: readonly PrototypeChoice[],
  chosenId: string | null,
  start: string | null,
): PrototypeChoice | null {
  return choices.find((choice) => choice.id === chosenId) ?? flowOfFrame(choices, start) ?? choices[0] ?? null;
}

export function prototypeStart(choice: PrototypeChoice, selectedId: string | null): string | null {
  if (choice.kind === "page") return null;
  return selectedId && choice.frames.has(selectedId) ? selectedId : choice.start;
}
