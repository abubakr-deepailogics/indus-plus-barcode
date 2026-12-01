"use client";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { PasswordForm } from "@/features/auth/components/PasswordForm";
import type { ManagedUser, PasswordFormValues } from "@/features/auth/types";

/**
 * Manage Users password dialog. For your own account it asks for the current
 * password (a normal change); for anyone else the admin just sets a new one,
 * which that user must keep or change on their next sign-in.
 */
export function PasswordDialog({
  user,
  isSelf,
  onClose,
  onSubmit,
}: {
  user: ManagedUser | null;
  isSelf: boolean;
  onClose: () => void;
  onSubmit: (values: PasswordFormValues) => Promise<void>;
}) {
  return (
    <Dialog open={!!user} onOpenChange={(open) => !open && onClose()}>
      <DialogContent data-client-brand>
        <DialogHeader>
          <DialogTitle>{isSelf ? "Change your password" : "Set new password"}</DialogTitle>
          <DialogDescription>
            {isSelf
              ? "Enter your current password and choose a new one."
              : `Set a new password for ${user?.email}. They will be asked to keep or change it on their next sign-in.`}
          </DialogDescription>
        </DialogHeader>
        {/* key: fresh, empty fields every time the dialog opens for a user */}
        <PasswordForm
          key={user?.id}
          requireCurrent={isSelf}
          allowGenerate
          submitLabel={isSelf ? "Change password" : "Set password"}
          onSubmit={async (values) => {
            await onSubmit(values);
            onClose();
          }}
          secondaryAction={
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
          }
        />
      </DialogContent>
    </Dialog>
  );
}
