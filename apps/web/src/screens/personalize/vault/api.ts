import type { PastedSecretList, SavedSecret, VaultSecretList } from "@polen/shared";
import { request } from "../../../lib/api.ts";

export const vaultKey = ["vault"] as const;

export const pastedKey = (conversationId: string) => ["vault", "pasted", conversationId] as const;

const json = (body: unknown) => JSON.stringify(body);

export const vaultApi = {
  list: () => request<VaultSecretList>("/api/vault"),
  answer: (approvalId: string, value: string) =>
    request<SavedSecret>(`/api/vault/requests/${encodeURIComponent(approvalId)}`, {
      method: "POST",
      body: json({ value }),
    }),
  replace: (name: string, value: string) =>
    request<SavedSecret>(`/api/vault/${encodeURIComponent(name)}`, { method: "PUT", body: json({ value }) }),
  pasted: (conversationId: string) =>
    request<PastedSecretList>(`/api/vault/pasted?conversationId=${encodeURIComponent(conversationId)}`),
  savePasted: (id: string, name: string) =>
    request<SavedSecret>(`/api/vault/pasted/${encodeURIComponent(id)}`, { method: "POST", body: json({ name }) }),
  dropPasted: (id: string) =>
    request<{ ok: true }>(`/api/vault/pasted/${encodeURIComponent(id)}`, { method: "DELETE" }),
  remove: (name: string) => request<{ ok: true }>(`/api/vault/${encodeURIComponent(name)}`, { method: "DELETE" }),
};
