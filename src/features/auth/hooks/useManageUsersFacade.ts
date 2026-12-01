"use client";

import { useCallback, useEffect, useState } from "react";
import type { CreateUserInput, ManagedUser, PasswordFormValues } from "@/features/auth/types";
import {
  changeOwnPasswordRequest,
  createUserRequest,
  deleteUserRequest,
  fetchUsers,
  setUserPasswordRequest,
  updateUserRequest,
} from "@/features/auth/services/users-client.service";

export function useManageUsersFacade() {
  const [users, setUsers] = useState<ManagedUser[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setUsers(await fetchUsers());
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load users.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const createUser = useCallback(
    async (input: CreateUserInput) => {
      const user = await createUserRequest(input);
      setUsers((prev) => [user, ...prev]);
      return user;
    },
    [],
  );

  const toggleAdmin = useCallback(async (user: ManagedUser) => {
    const updated = await updateUserRequest(user.id, { isAdmin: !user.isAdmin });
    setUsers((prev) => prev.map((u) => (u.id === updated.id ? updated : u)));
  }, []);

  const toggleActive = useCallback(async (user: ManagedUser) => {
    const updated = await updateUserRequest(user.id, { isActive: !user.isActive });
    setUsers((prev) => prev.map((u) => (u.id === updated.id ? updated : u)));
  }, []);

  // Own account: a normal change (current password required, no forced
  // reset). Anyone else: admin sets it and flags it for keep/change on next
  // sign-in, mirrored locally so the row reflects it without a reload.
  const setPassword = useCallback(
    async (user: ManagedUser, isSelf: boolean, values: PasswordFormValues) => {
      if (isSelf) {
        await changeOwnPasswordRequest(values);
        return;
      }
      await setUserPasswordRequest(user.id, values.newPassword);
      setUsers((prev) => prev.map((u) => (u.id === user.id ? { ...u, mustResetPassword: true } : u)));
    },
    [],
  );

  const deleteUser = useCallback(async (user: ManagedUser) => {
    await deleteUserRequest(user.id);
    setUsers((prev) => prev.filter((u) => u.id !== user.id));
  }, []);

  return {
    users,
    loading,
    error,
    createUser,
    toggleAdmin,
    toggleActive,
    setPassword,
    deleteUser,
    reload: load,
  };
}
