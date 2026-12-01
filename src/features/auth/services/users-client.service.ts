import type {
  CreateUserInput,
  ManagedUser,
  PasswordFormValues,
  UpdateUserInput,
  UserPermission,
} from "@/features/auth/types";

async function parseJsonOrThrow(res: Response) {
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || "Request failed.");
  }
  return data;
}

export async function fetchUsers(): Promise<ManagedUser[]> {
  const res = await fetch("/api/users", { cache: "no-store" });
  return parseJsonOrThrow(res);
}

export async function createUserRequest(input: CreateUserInput): Promise<ManagedUser> {
  const res = await fetch("/api/users", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  return parseJsonOrThrow(res);
}

export async function updateUserRequest(userId: number, input: UpdateUserInput): Promise<ManagedUser> {
  const res = await fetch(`/api/users/${userId}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  return parseJsonOrThrow(res);
}

/** Admin sets another user's password; they must keep or change it on next sign-in. */
export async function setUserPasswordRequest(userId: number, password: string): Promise<void> {
  const res = await fetch(`/api/users/${userId}/reset-password`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ password }),
  });
  await parseJsonOrThrow(res);
}

/** Signed-in user changes their own password (requires the current one). */
export async function changeOwnPasswordRequest(input: PasswordFormValues): Promise<void> {
  const res = await fetch("/api/auth/change-password", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  await parseJsonOrThrow(res);
}

/** Signed-in user keeps the admin-set password and clears the reset prompt. */
export async function keepPasswordRequest(): Promise<void> {
  const res = await fetch("/api/auth/keep-password", { method: "POST" });
  await parseJsonOrThrow(res);
}

export async function deleteUserRequest(userId: number): Promise<void> {
  const res = await fetch(`/api/users/${userId}`, { method: "DELETE" });
  await parseJsonOrThrow(res);
}

export async function fetchUserPermissions(userId: number): Promise<UserPermission[]> {
  const res = await fetch(`/api/users/${userId}/permissions`, { cache: "no-store" });
  return parseJsonOrThrow(res);
}

export async function saveUserPermissionsRequest(
  userId: number,
  permissions: UserPermission[],
): Promise<void> {
  const res = await fetch(`/api/users/${userId}/permissions`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ permissions }),
  });
  await parseJsonOrThrow(res);
}
