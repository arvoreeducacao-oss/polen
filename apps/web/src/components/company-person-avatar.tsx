import { useQuery } from "@tanstack/react-query";
import { DrivePersonFaces, maxDrivePersonFaces, type DrivePersonFace } from "@polen/shared";
import { request } from "../lib/api.ts";
import { useCompanyMe } from "../screens/company/queries.ts";
import { PersonAvatar } from "./person-avatar.tsx";

type FaceWaiter = { resolve: (face: DrivePersonFace | null) => void; reject: (error: unknown) => void };
type FaceKind = "org" | "person";

const waiting = new Map<string, FaceWaiter[]>();
let flushScheduled = false;

const faceKey = (kind: FaceKind, id: string) => `${kind}:${id}`;

async function fetchFaces(keys: readonly string[]): Promise<DrivePersonFace[]> {
  const ids = (kind: FaceKind) =>
    keys.filter((key) => key.startsWith(`${kind}:`)).map((key) => key.slice(kind.length + 1));
  const params = new URLSearchParams();
  const org = ids("org");
  const person = ids("person");
  if (org.length > 0) params.set("org", org.join(","));
  if (person.length > 0) params.set("person", person.join(","));
  return DrivePersonFaces.parse(await request(`/api/drive/people/faces?${params.toString()}`)).faces;
}

function flushFaces(): void {
  flushScheduled = false;
  const batch = [...waiting.entries()];
  waiting.clear();
  for (let start = 0; start < batch.length; start += maxDrivePersonFaces) {
    const chunk = batch.slice(start, start + maxDrivePersonFaces);
    fetchFaces(chunk.map(([key]) => key)).then(
      (faces) => {
        const byKey = new Map<string, DrivePersonFace>();
        for (const face of faces) {
          byKey.set(faceKey("person", face.id), face);
          if (face.orgId) byKey.set(faceKey("org", face.orgId), face);
        }
        for (const [key, waiters] of chunk) for (const waiter of waiters) waiter.resolve(byKey.get(key) ?? null);
      },
      (error: unknown) => {
        for (const [, waiters] of chunk) for (const waiter of waiters) waiter.reject(error);
      },
    );
  }
}

function loadFace(key: string): Promise<DrivePersonFace | null> {
  return new Promise((resolve, reject) => {
    waiting.set(key, [...(waiting.get(key) ?? []), { resolve, reject }]);
    if (flushScheduled) return;
    flushScheduled = true;
    setTimeout(flushFaces, 0);
  });
}

function useFace(kind: FaceKind, id: string | null) {
  return useQuery({
    queryKey: ["people", "face", kind, id],
    queryFn: () => loadFace(faceKey(kind, id ?? "")),
    enabled: id !== null && id !== "",
    staleTime: 10 * 60_000,
    retry: false,
  });
}

function usePersonFace(orgId: string | null) {
  return useFace("org", orgId);
}

export function useDrivePersonPicture(personId: string | null): string | null {
  return useFace("person", personId).data?.picture ?? null;
}

export function useMyPicture(): string | null {
  const orgId = useCompanyMe().data?.person.id ?? null;
  return usePersonFace(orgId).data?.picture ?? null;
}

export function CompanyPersonAvatar({
  orgId,
  name,
  className,
}: {
  orgId: string | null;
  name: string;
  className?: string;
}) {
  const face = usePersonFace(orgId);
  return (
    <PersonAvatar seed={face.data?.id ?? null} name={name} picture={face.data?.picture ?? null} className={className} />
  );
}

export function DrivePersonAvatar({
  personId,
  name,
  className,
}: {
  personId: string;
  name: string;
  className?: string;
}) {
  const picture = useDrivePersonPicture(personId);
  return <PersonAvatar seed={personId} name={name} picture={picture} className={className} />;
}
