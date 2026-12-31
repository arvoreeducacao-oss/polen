import { OfflineChat, OfflineConversation, type Conversation } from "@polen/shared";

export const offlineChatsCache = "polen-offline-chats-v1";
export const offlineChatLimit = 20;
export const offlineChatMaxAgeMs = 14 * 24 * 60 * 60 * 1000;

const indexKey = "polen.offline.chats";
const ownerKey = "polen.offline.owner";
const blockedKey = "polen.offline.blocked";

export type SavedChat = OfflineChat;
export type SavedConversation = OfflineConversation;

export function freshChats(index: readonly SavedChat[], now: number): SavedChat[] {
  return index.filter((chat) => now - chat.savedAt <= offlineChatMaxAgeMs);
}

export function rememberChat(
  index: readonly SavedChat[],
  chat: SavedChat,
  now: number,
): { kept: SavedChat[]; dropped: string[] } {
  const kept = freshChats([chat, ...index.filter((item) => item.id !== chat.id)], now).slice(0, offlineChatLimit);
  const keptIds = new Set(kept.map((item) => item.id));
  return { kept, dropped: index.map((item) => item.id).filter((id) => !keptIds.has(id)) };
}

export function shouldSaveOffline(conversation: Conversation, allowed = true): boolean {
  return allowed && conversation.kind === "chat" && !conversation.incognito;
}

function chatKey(id: string): string {
  return `/offline/chats/${encodeURIComponent(id)}`;
}

function storage(): CacheStorage | null {
  return typeof caches === "undefined" ? null : caches;
}

export function readSavedChats(now: number): SavedChat[] {
  try {
    const parsed = OfflineChat.array().safeParse(JSON.parse(readKey(indexKey) ?? "[]"));
    return parsed.success ? freshChats(parsed.data, now) : [];
  } catch {
    return [];
  }
}

function readKey(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeKey(key: string, value: string | null): void {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    return;
  }
}

function writeSavedChats(index: readonly SavedChat[]): void {
  writeKey(indexKey, index.length ? JSON.stringify(index) : null);
}

export function offlineCopiesAllowed(): boolean {
  return readKey(blockedKey) !== "1";
}

export async function applyOfflinePolicy(allowed: boolean): Promise<void> {
  if (allowed) {
    writeKey(blockedKey, null);
    return;
  }
  await clearOfflineCopies();
  writeKey(blockedKey, "1");
}

export async function saveChatOffline(state: SavedConversation, now = Date.now()): Promise<void> {
  const caches = storage();
  if (!caches || !shouldSaveOffline(state.conversation, offlineCopiesAllowed())) return;
  try {
    const cache = await caches.open(offlineChatsCache);
    const body: SavedConversation = {
      conversation: state.conversation,
      messages: state.messages,
      ...(state.versions ? { versions: state.versions } : {}),
    };
    await cache.put(
      chatKey(state.conversation.id),
      new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } }),
    );
    const { kept, dropped } = rememberChat(
      readSavedChats(now),
      {
        id: state.conversation.id,
        title: state.conversation.title,
        updatedAt: state.conversation.updatedAt,
        savedAt: now,
      },
      now,
    );
    writeSavedChats(kept);
    await Promise.all(dropped.map((id) => cache.delete(chatKey(id))));
  } catch {
    return;
  }
}

export async function readChatOffline(id: string, now = Date.now()): Promise<SavedConversation | null> {
  const caches = storage();
  if (!caches || !offlineCopiesAllowed() || !readSavedChats(now).some((chat) => chat.id === id)) return null;
  try {
    const response = await (await caches.open(offlineChatsCache)).match(chatKey(id));
    if (!response) return null;
    const parsed = OfflineConversation.safeParse(await response.json());
    return parsed.success && shouldSaveOffline(parsed.data.conversation, offlineCopiesAllowed()) ? parsed.data : null;
  } catch {
    return null;
  }
}

export async function forgetChatOffline(id: string, now = Date.now()): Promise<void> {
  writeSavedChats(readSavedChats(now).filter((chat) => chat.id !== id));
  const caches = storage();
  if (!caches) return;
  try {
    await (await caches.open(offlineChatsCache)).delete(chatKey(id));
  } catch {
    return;
  }
}

export async function clearOfflineCopies(): Promise<void> {
  writeSavedChats([]);
  writeKey(ownerKey, null);
  const caches = storage();
  if (!caches) return;
  try {
    const names = await caches.keys();
    await Promise.all(
      names.filter((name) => name.startsWith("moss-") || name.startsWith("polen-")).map((name) => caches.delete(name)),
    );
  } catch {
    return;
  }
}

export async function claimOfflineCopies(owner: string): Promise<void> {
  const current = readKey(ownerKey);
  if (current === owner) return;
  if (current !== null || readSavedChats(Date.now()).length) await clearOfflineCopies();
  writeKey(ownerKey, owner);
}
