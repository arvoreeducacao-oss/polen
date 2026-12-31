import { ArtifactKind } from "@polen/shared";

export const knownArtifactKindsKey = "polen-drive-artifact-kinds";
export const maxKnownArtifactKinds = 300;

type KnownKinds = Record<string, ArtifactKind>;

export function parseKnownKinds(raw: string | null): KnownKinds {
  if (!raw) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return {};
    const kinds: KnownKinds = {};
    for (const [id, kind] of Object.entries(parsed)) {
      const valid = ArtifactKind.safeParse(kind);
      if (valid.success) kinds[id] = valid.data;
    }
    return kinds;
  } catch {
    return {};
  }
}

export function withKnownKind(kinds: KnownKinds, itemId: string, kind: ArtifactKind): KnownKinds {
  const rest = Object.entries(kinds).filter(([id]) => id !== itemId);
  const kept = rest.slice(Math.max(0, rest.length - (maxKnownArtifactKinds - 1)));
  return Object.fromEntries([...kept, [itemId, kind]]);
}

function readKinds(): KnownKinds {
  try {
    return parseKnownKinds(window.localStorage.getItem(knownArtifactKindsKey));
  } catch {
    return {};
  }
}

export function knownArtifactKind(itemId: string | undefined): ArtifactKind | null {
  if (!itemId) return null;
  return readKinds()[itemId] ?? null;
}

export function rememberArtifactKind(itemId: string, kind: ArtifactKind): void {
  const kinds = readKinds();
  if (kinds[itemId] === kind && Object.keys(kinds).at(-1) === itemId) return;
  try {
    window.localStorage.setItem(knownArtifactKindsKey, JSON.stringify(withKnownKind(kinds, itemId, kind)));
  } catch {
    return;
  }
}
