export const deviceRevoked = "device_revoked";

export async function revokedAnswer(response: Response): Promise<boolean> {
  if (response.status !== 401) return false;
  const body: unknown = await response
    .clone()
    .json()
    .catch(() => null);
  return typeof body === "object" && body !== null && (body as { error?: unknown }).error === deviceRevoked;
}
