import type { PermissionCard, PermissionCardInput } from "@/features/auth/types";

async function parseJsonOrThrow<T>(res: Response): Promise<T> {
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || "Request failed.");
  return data as T;
}

const jsonInit = (method: string, body: unknown): RequestInit => ({
  method,
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body),
});

export async function fetchPermissionCards(): Promise<PermissionCard[]> {
  return parseJsonOrThrow(await fetch("/api/permission-cards", { cache: "no-store" }));
}

export async function createPermissionCardRequest(input: PermissionCardInput): Promise<void> {
  await parseJsonOrThrow(await fetch("/api/permission-cards", jsonInit("POST", input)));
}

export async function updatePermissionCardRequest(id: number, input: PermissionCardInput): Promise<void> {
  await parseJsonOrThrow(await fetch(`/api/permission-cards/${id}`, jsonInit("PUT", input)));
}

export async function deletePermissionCardRequest(id: number): Promise<void> {
  await parseJsonOrThrow(await fetch(`/api/permission-cards/${id}`, { method: "DELETE" }));
}
