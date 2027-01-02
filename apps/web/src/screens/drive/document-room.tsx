import { StopIcon } from "@phosphor-icons/react";
import { ArrowClockwiseIcon, WifiSlashIcon } from "../../components/icons.tsx";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import {
  Deck,
  Design,
  HtmlDeck,
  DocumentContent,
  documentWidth,
  DocumentRoomEntry,
  DocumentRoomSeeded,
  DocumentRoomStatus,
  DocumentRoomTicket,
  documentRoomSocketPath,
  type DocumentRoomSeed,
  Video,
} from "@polen/shared";
import { BoardScene } from "@polen/shared/board";
import { liveRoomState } from "@polen/shared/live-room";
import { Workbook } from "@polen/shared/spreadsheet";
import { DrivePersonAvatar } from "../../components/company-person-avatar.tsx";
import { RastroSeal } from "../../components/rastro.tsx";
import { ApiError, request } from "../../lib/api.ts";
import { useI18n } from "../../lib/i18n.tsx";
import { driveKeys } from "./api.ts";
import {
  DocumentRoomConnection,
  RoomEditorBridge,
  base64Of,
  modelWorkFrom,
  roomStateOf,
  roomUserFrom,
  roomUserOf,
  type DocumentRoomBinding,
  type ModelWork,
  type RoomLink,
  type RoomUser,
} from "../work/editable/document/document-room.ts";

const maxStartsOver = 3;
const spareTicketMs = 45_000;
export const offlineLockMs = 30_000;
export const reconnectingGraceMs = 2_000;

const roomApi = {
  status: async (itemId: string) =>
    DocumentRoomStatus.parse(await request<unknown>(`/api/drive/items/${encodeURIComponent(itemId)}/room`)),
  enter: async (itemId: string) =>
    DocumentRoomEntry.parse(await request<unknown>(`/api/drive/items/${encodeURIComponent(itemId)}/room?enter=1`)),
  seed: async (itemId: string, body: DocumentRoomSeed) =>
    DocumentRoomSeeded.parse(
      await request<unknown>(`/api/drive/items/${encodeURIComponent(itemId)}/room/seed`, {
        method: "POST",
        body: JSON.stringify(body),
      }),
    ),
  ticket: async (itemId: string, identity: string) =>
    DocumentRoomTicket.parse(
      await request<unknown>(`/api/drive/items/${encodeURIComponent(itemId)}/room/ticket`, {
        method: "POST",
        body: JSON.stringify({ identity }),
      }),
    ),
};

function roomSocketUrl(ticket: string): string {
  const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
  return `${protocol}//${window.location.host}${documentRoomSocketPath}?ticket=${encodeURIComponent(ticket)}`;
}

export const roomKinds = ["document", "spreadsheet", "board", "presentation", "deck", "design", "video"] as const;

export type RoomKind = (typeof roomKinds)[number];

export function isRoomKind(kind: string): kind is RoomKind {
  return (roomKinds as readonly string[]).includes(kind);
}

function jsonOf(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

export function seedStateOf(kind: RoomKind, raw: string): Uint8Array | null {
  if (kind === "spreadsheet") {
    const workbook = Workbook.safeParse(jsonOf(raw));
    return workbook.success ? liveRoomState("spreadsheet", workbook.data) : null;
  }
  if (kind === "board") {
    const scene = BoardScene.safeParse(jsonOf(raw));
    return scene.success ? liveRoomState("board", scene.data) : null;
  }
  if (kind === "presentation") {
    const deck = Deck.safeParse(jsonOf(raw));
    return deck.success ? liveRoomState("presentation", deck.data) : null;
  }
  if (kind === "deck") {
    const deck = HtmlDeck.safeParse(jsonOf(raw));
    return deck.success ? liveRoomState("deck", deck.data) : null;
  }
  if (kind === "design") {
    const design = Design.safeParse(jsonOf(raw));
    return design.success ? liveRoomState("design", design.data) : null;
  }
  if (kind === "video") {
    const video = Video.safeParse(jsonOf(raw));
    return video.success ? liveRoomState("video", video.data) : null;
  }
  const content = DocumentContent.safeParse(jsonOf(raw));
  return content.success ? roomStateOf(content.data.blocks, documentWidth(content.data)) : null;
}

async function seededIdentity(itemId: string, version: number, raw: string, kind: RoomKind): Promise<string | null> {
  const state = seedStateOf(kind, raw);
  if (!state) return null;
  try {
    const seeded = await roomApi.seed(itemId, { baseVersion: version, state: base64Of(state) });
    return seeded.identity;
  } catch (error) {
    if (error instanceof ApiError && error.code === "room_exists") return (await roomApi.status(itemId)).identity;
    throw error;
  }
}

export const roomStatusPollMs = 10_000;

export function useRoomStatus(itemId: string | null) {
  return useQuery({
    queryKey: ["drive", "room-status", itemId ?? ""],
    queryFn: () => roomApi.status(itemId ?? ""),
    enabled: itemId !== null,
    refetchInterval: roomStatusPollMs,
    retry: false,
  });
}

type RoomHealth = {
  offlineMs: number | null;
  reconnecting: boolean;
  locked: boolean;
  pending: boolean;
  retry: () => void;
};

export type DocumentRoomState =
  | { state: "off" }
  | ({ state: "joining" } & RoomHealth)
  | ({
      state: "ready";
      binding: DocumentRoomBinding;
      link: RoomLink;
      people: RoomUser[];
      modelWork: ModelWork | null;
      stopModel: (round: string) => void;
    } & RoomHealth);

type Found = { identity: string; version: number };
type Unseeded = { currentVersion: number; version: number };
type SpareTicket = { identity: string; ticket: string; at: number };
type Joined = { connection: DocumentRoomConnection; binding: DocumentRoomBinding };

function othersIn(connection: DocumentRoomConnection, me: string): RoomUser[] {
  const people = new Map<string, RoomUser>();
  for (const [clientId, state] of connection.awareness.getStates()) {
    if (clientId === connection.doc.clientID) continue;
    const user = roomUserFrom(state);
    if (user && user.personId !== me && !people.has(user.personId)) people.set(user.personId, user);
  }
  return [...people.values()];
}

function modelWorkIn(connection: DocumentRoomConnection): ModelWork | null {
  for (const [clientId, state] of connection.awareness.getStates()) {
    if (clientId === connection.doc.clientID) continue;
    const work = modelWorkFrom(state);
    if (work) return work;
  }
  return null;
}

export function useDocumentRoom({
  itemId,
  version,
  raw,
  enabled = raw !== null,
  canWrite,
  person,
  seed = true,
  kind = "document",
}: {
  itemId: string;
  version: number;
  raw: string | null;
  enabled?: boolean;
  canWrite: boolean;
  person: { id: string; name: string } | null;
  seed?: boolean;
  kind?: RoomKind;
}): DocumentRoomState {
  const client = useQueryClient();
  const [found, setFound] = useState<Found | null>(null);
  const [unseeded, setUnseeded] = useState<Unseeded | null>(null);
  const [off, setOff] = useState(false);
  const [startsOver, setStartsOver] = useState(0);
  const [joined, setJoined] = useState<Joined | null>(null);
  const [synced, setSynced] = useState(false);
  const [link, setLink] = useState<RoomLink>("connecting");
  const [people, setPeople] = useState<RoomUser[]>([]);
  const [modelWork, setModelWork] = useState<ModelWork | null>(null);
  const [pending, setPending] = useState(false);
  const [offlineSince, setOfflineSince] = useState<number | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const spareTicket = useRef<SpareTicket | null>(null);
  const wanted = enabled && person !== null && !off;
  const personId = person?.id ?? null;
  const personName = person?.name ?? null;
  const canSeed = canWrite && seed;
  const identity = found?.identity ?? null;
  const askedFor = found?.version ?? version;

  useEffect(() => {
    setOff(false);
    setStartsOver(0);
  }, [itemId, version, enabled]);

  useEffect(() => {
    if (startsOver >= maxStartsOver) setOff(true);
  }, [startsOver]);

  useEffect(() => {
    if (offlineSince === null) return;
    setNow(Date.now());
    const grace = setTimeout(() => setNow(Date.now()), reconnectingGraceMs);
    const tick = setInterval(() => setNow(Date.now()), 5_000);
    return () => {
      clearTimeout(grace);
      clearInterval(tick);
    };
  }, [offlineSince]);

  useEffect(() => {
    if (!wanted) return;
    let live = true;
    roomApi
      .enter(itemId)
      .then((entry) => {
        if (!live) return;
        if (!entry.identity) {
          setUnseeded({ currentVersion: entry.currentVersion, version: askedFor });
          return;
        }
        if (entry.ticket) {
          spareTicket.current = { identity: entry.identity, ticket: entry.ticket, at: Date.now() };
        }
        setFound({ identity: entry.identity, version: askedFor });
      })
      .catch(() => {
        if (live) setOff(true);
      });
    return () => {
      live = false;
      setFound(null);
      setUnseeded(null);
    };
  }, [wanted, itemId, askedFor, startsOver]);

  useEffect(() => {
    if (!wanted || !unseeded || unseeded.version !== version) return;
    if (!canSeed || unseeded.currentVersion !== version) {
      if (unseeded.currentVersion > version) {
        void client.invalidateQueries({ queryKey: driveKeys.item(itemId), exact: true });
      }
      setOff(true);
      return;
    }
    if (raw === null) return;
    let live = true;
    seededIdentity(itemId, version, raw, kind)
      .then((next) => {
        if (!live) return;
        if (next) setFound({ identity: next, version });
        else setOff(true);
      })
      .catch(() => {
        if (live) setOff(true);
      });
    return () => {
      live = false;
    };
  }, [wanted, unseeded, itemId, version, raw, canSeed, kind, client]);

  useEffect(() => {
    if (!wanted || !identity || personId === null || personName === null) return;
    const user = roomUserOf(personId, personName);
    const connection = new DocumentRoomConnection({
      ticket: async () => {
        const spare = spareTicket.current;
        spareTicket.current = null;
        if (spare?.identity === identity && Date.now() - spare.at < spareTicketMs) return spare.ticket;
        return (await roomApi.ticket(itemId, identity)).ticket;
      },
      socketUrl: roomSocketUrl,
      onLink: (next) => {
        setLink(next);
        setOfflineSince((since) => (next === "offline" ? (since ?? Date.now()) : null));
      },
      onPending: setPending,
      onSynced: () => setSynced(true),
      onEnd: (end) => {
        setJoined(null);
        setFound(null);
        if (end === "access_lost") setOff(true);
        else setStartsOver((count) => count + 1);
      },
    });
    connection.awareness.setLocalStateField("user", user);
    const refresh = () => {
      setPeople(othersIn(connection, personId));
      setModelWork(modelWorkIn(connection));
    };
    connection.awareness.on("change", refresh);
    setJoined({
      connection,
      binding: {
        doc: connection.doc,
        fragment: connection.fragment,
        awareness: connection.awareness,
        user,
        canWrite,
        bridge: new RoomEditorBridge(),
      },
    });
    setSynced(false);
    setPeople([]);
    setModelWork(null);
    setPending(false);
    setOfflineSince(null);
    connection.start();
    return () => {
      connection.awareness.off("change", refresh);
      connection.stop();
      setJoined(null);
      setOfflineSince(null);
    };
  }, [wanted, identity, itemId, personId, personName, canWrite]);

  if (!wanted) return { state: "off" };
  const offlineMs = offlineSince === null ? null : Math.max(0, now - offlineSince);
  const health: RoomHealth = {
    offlineMs,
    reconnecting: offlineMs !== null && offlineMs >= reconnectingGraceMs && offlineMs < offlineLockMs,
    locked: offlineMs !== null && offlineMs >= offlineLockMs,
    pending,
    retry: () => joined?.connection.retryNow(),
  };
  if (!joined || !synced) return { state: "joining", ...health };
  return {
    state: "ready",
    binding: joined.binding,
    link,
    people,
    modelWork,
    stopModel: (round) => joined.connection.awareness.setLocalStateField("stopRound", round),
    ...health,
  };
}

export function useHere(people: readonly RoomUser[]) {
  const { t, plural } = useI18n();
  const named = useMemo(
    () => people.map((person) => ({ ...person, name: person.name.trim() || t("drive.room.someone") })),
    [people, t],
  );
  const [first, second] = named;
  const label = !first
    ? null
    : !second
      ? t("drive.room.here.one", { first: first.name })
      : named.length === 2
        ? t("drive.room.here.two", { first: first.name, second: second.name })
        : plural("drive.room.here.more", named.length - 2, { first: first.name, second: second.name });
  return { named, label };
}

export function RoomPresence({ people }: { people: readonly RoomUser[] }) {
  const { named, label } = useHere(people);
  if (!label) return null;
  return (
    <div className="room-presence" role="status" aria-label={label} title={label}>
      <span className="room-faces" aria-hidden="true">
        {named.slice(0, 4).map((person) => (
          <span
            key={person.personId}
            className="room-face"
            title={person.name}
            style={{ "--person": person.model ? "var(--accent)" : `var(--${person.hue})` } as CSSProperties}
          >
            {person.model ? (
              <RastroSeal size={28} radius={999} />
            ) : (
              <DrivePersonAvatar personId={person.personId} name={person.name} />
            )}
          </span>
        ))}
      </span>
    </div>
  );
}

export function RoomReconnecting() {
  const { t } = useI18n();
  return (
    <span className="room-reconnecting" role="status">
      <WifiSlashIcon size={15} weight="bold" aria-hidden="true" />
      <span className="top-label wide">{t("drive.room.reconnecting")}</span>
    </span>
  );
}

export function offlineSince(
  offlineMs: number,
  { t, plural }: Pick<ReturnType<typeof useI18n>, "t" | "plural">,
): string {
  const minutes = Math.floor(offlineMs / 60_000);
  return minutes < 1
    ? t("drive.room.offline.seconds", { count: Math.floor(offlineMs / 5_000) * 5 })
    : plural("drive.room.offline.minutes", minutes);
}

export function modelWorkLabel(work: ModelWork, t: ReturnType<typeof useI18n>["t"]): string {
  return work.label
    ? t("drive.room.model.filling", { column: work.label, done: work.done, total: work.total })
    : t("drive.room.model.writing", { done: work.done, total: work.total });
}

export function RoomOfflineNotice({
  offlineMs,
  pending,
  onRetry,
}: {
  offlineMs: number;
  pending: boolean;
  onRetry: () => void;
}) {
  const words = useI18n();
  const { t } = words;
  return (
    <div className="drive-item-alert">
      <div className="notice error room-offline-notice" role="alert">
        <WifiSlashIcon size={16} weight="bold" aria-hidden="true" />
        <span className="nx">
          <span className="nt">{offlineSince(offlineMs, words)}</span> {t("drive.room.offline.readOnly")}
          {pending ? ` ${t("drive.room.offline.pending")}` : null}
        </span>
        <button type="button" className="btn sm" onClick={onRetry}>
          <ArrowClockwiseIcon size={14} weight="bold" />
          {t("drive.room.offline.retry")}
        </button>
      </div>
    </div>
  );
}

export function RoomModelWork({
  work,
  canStop,
  onStop,
}: {
  work: ModelWork;
  canStop: boolean;
  onStop: (round: string) => void;
}) {
  const { t } = useI18n();
  const [stopping, setStopping] = useState<string | null>(null);
  return (
    <span className="room-model-work" role="status">
      <span className="room-model-dot" aria-hidden="true" />
      <span className="top-label wide">{modelWorkLabel(work, t)}</span>
      {canStop ? (
        <button
          type="button"
          className="room-model-stop"
          disabled={stopping === work.round}
          onClick={() => {
            setStopping(work.round);
            onStop(work.round);
          }}
        >
          <StopIcon size={12} weight="fill" aria-hidden="true" />
          {stopping === work.round ? t("drive.room.model.stopping") : t("drive.room.model.stop")}
        </button>
      ) : null}
    </span>
  );
}
