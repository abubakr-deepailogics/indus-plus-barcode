import type { ManagedUser } from "@/features/auth/types";

/** Up to two initials from the display name, falling back to the email. */
export function initialsFor(user: Pick<ManagedUser, "displayName" | "email">): string {
  const name = user.displayName.trim();
  if (name) {
    return name
      .split(/\s+/)
      .slice(0, 2)
      .map((part) => part[0])
      .join("")
      .toUpperCase();
  }
  return user.email.slice(0, 2).toUpperCase();
}
