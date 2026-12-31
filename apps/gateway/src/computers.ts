import { createHash } from "node:crypto";
import type { Person } from "@polen/identity";
import type { AgentComputerSpec, ComputerSchedule, ComputerVersion } from "@polen/shared";

export type ComputerTarget = { name: string; url: URL };

export type ComputerOwner = { sub: string | null; email: string; name: string | null };

export type ComputerListing = { name: string; owner: ComputerOwner; lastActiveAt: string | null };

export type OpenResult =
  { state: "ready"; target: ComputerTarget } | { state: "starting"; name: string } | { state: "failed"; name: string };

export type OpenOptions = { renewBehind?: boolean };

export interface Computers {
  nameFor(person: Person): string;
  open(person: Person, spec?: AgentComputerSpec, options?: OpenOptions): Promise<OpenResult>;
  lost?(name: string): void;
  running(name: string): Promise<ComputerTarget | null>;
  touch(name: string): void;
  report(name: string, schedule: ComputerSchedule): void;
  ownerOf(name: string): Promise<ComputerOwner | null>;
  list(): Promise<ComputerListing[]>;
  version?(name: string): Promise<ComputerVersion>;
  changing?(name: string): Promise<boolean>;
  update?(name: string): Promise<boolean>;
  close(): void;
}

export class LocalComputers implements Computers {
  private readonly byEmail: ReadonlyMap<string, { owner: ComputerOwner; target: ComputerTarget }>;
  private readonly byName: ReadonlyMap<string, { owner: ComputerOwner; target: ComputerTarget }>;

  constructor(
    people: readonly {
      email: string;
      name: string;
      url: string;
      sub?: string | undefined;
      displayName?: string | undefined;
    }[],
  ) {
    const entries = people.map((person) => ({
      owner: { sub: person.sub ?? null, email: person.email.toLowerCase(), name: person.displayName ?? null },
      target: { name: person.name, url: new URL(person.url) },
    }));
    this.byEmail = new Map(entries.map((entry) => [entry.owner.email, entry]));
    this.byName = new Map(entries.map((entry) => [entry.target.name, entry]));
  }

  nameFor(person: Person): string {
    return this.byEmail.get(person.email.toLowerCase())?.target.name ?? computerNameFor("local", person);
  }

  async open(person: Person): Promise<OpenResult> {
    const entry = this.byEmail.get(person.email.toLowerCase());
    return entry ? { state: "ready", target: entry.target } : { state: "failed", name: this.nameFor(person) };
  }

  async running(name: string): Promise<ComputerTarget | null> {
    return this.byName.get(name)?.target ?? null;
  }

  touch(): void {
    return;
  }

  report(): void {
    return;
  }

  async ownerOf(name: string): Promise<ComputerOwner | null> {
    return this.byName.get(name)?.owner ?? null;
  }

  async list(): Promise<ComputerListing[]> {
    return [...this.byName.values()].map((entry) => ({
      name: entry.target.name,
      owner: entry.owner,
      lastActiveAt: null,
    }));
  }

  close(): void {
    return;
  }
}

export const computerNamePrefix = "moss-";

export function computerNameFor(issuer: string, person: Pick<Person, "sub">): string {
  return `${computerNamePrefix}${createHash("sha256").update(`${issuer}\n${person.sub}`).digest("hex").slice(0, 20)}`;
}

export class StaticComputers implements Computers {
  private readonly target: ComputerTarget;

  constructor(options: { name: string; url: string }) {
    this.target = { name: options.name, url: new URL(options.url) };
  }

  nameFor(): string {
    return this.target.name;
  }

  async open(): Promise<OpenResult> {
    return { state: "ready", target: this.target };
  }

  async running(name: string): Promise<ComputerTarget | null> {
    return name === this.target.name ? this.target : null;
  }

  touch(): void {
    return;
  }

  report(): void {
    return;
  }

  async ownerOf(): Promise<ComputerOwner | null> {
    return null;
  }

  async list(): Promise<ComputerListing[]> {
    return [];
  }

  close(): void {
    return;
  }
}
