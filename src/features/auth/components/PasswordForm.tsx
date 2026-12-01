"use client";

import { useId, useState } from "react";
import { Check, Copy, WandSparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { PasswordInput } from "@/features/auth/components/PasswordInput";
import {
  generateStrongPassword,
  isPasswordStrongEnough,
  PASSWORD_POLICY_MESSAGE,
} from "@/lib/password-policy";
import { copyToClipboard } from "@/lib/clipboard";
import type { PasswordFormValues } from "@/features/auth/types";

/**
 * Shared password form: new + confirm, plus the current password when the
 * user is changing their own. Validates locally, then hands off to
 * `onSubmit`; a thrown error is shown inline.
 */
export function PasswordForm({
  requireCurrent,
  allowGenerate = false,
  submitLabel,
  onSubmit,
  secondaryAction,
}: {
  requireCurrent: boolean;
  /** Show Generate + Copy helpers for the new password. */
  allowGenerate?: boolean;
  submitLabel: string;
  onSubmit: (values: PasswordFormValues) => Promise<void>;
  /** Rendered beside the submit button (e.g. Cancel, Keep current password). */
  secondaryAction?: React.ReactNode;
}) {
  const id = useId();
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  // The value last copied, so the "copied" tick clears itself as soon as the
  // password is edited or regenerated — no effect/timer needed.
  const [copiedValue, setCopiedValue] = useState<string | null>(null);
  const canCopy = isPasswordStrongEnough(newPassword) && newPassword === confirmPassword;

  function handleGenerate() {
    const password = generateStrongPassword();
    setNewPassword(password);
    setConfirmPassword(password);
    setError(null);
  }

  async function handleCopy() {
    if (await copyToClipboard(newPassword)) {
      setCopiedValue(newPassword);
    } else {
      setError("Couldn't copy to clipboard. Please copy the password manually.");
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (submitting) return;
    setError(null);

    if (!isPasswordStrongEnough(newPassword)) {
      setError(PASSWORD_POLICY_MESSAGE);
      return;
    }
    if (newPassword !== confirmPassword) {
      setError("New passwords do not match.");
      return;
    }
    if (requireCurrent && newPassword === currentPassword) {
      setError("New password must be different from the current one.");
      return;
    }

    setSubmitting(true);
    try {
      await onSubmit({ currentPassword: requireCurrent ? currentPassword : "", newPassword });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong. Please try again.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-4">
      {requireCurrent && (
        <div className="flex flex-col gap-2">
          <Label htmlFor={`${id}-current`}>Current password</Label>
          <PasswordInput
            id={`${id}-current`}
            autoComplete="current-password"
            required
            value={currentPassword}
            onChange={(e) => setCurrentPassword(e.target.value)}
          />
        </div>
      )}
      <div className="flex flex-col gap-2">
        <div className="flex items-center justify-between gap-2">
          <Label htmlFor={`${id}-new`}>New password</Label>
          {allowGenerate && (
            <div className="flex items-center gap-1">
              {canCopy && (
                <Button type="button" variant="ghost" size="sm" onClick={handleCopy}>
                  {copiedValue === newPassword ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
                  {copiedValue === newPassword ? "Copied" : "Copy"}
                </Button>
              )}
              <Button type="button" variant="ghost" size="sm" onClick={handleGenerate}>
                <WandSparkles className="size-3.5" />
                Generate
              </Button>
            </div>
          )}
        </div>
        <PasswordInput
          id={`${id}-new`}
          autoComplete="new-password"
          required
          value={newPassword}
          onChange={(e) => setNewPassword(e.target.value)}
        />
        <p className="text-xs text-muted-foreground">
          At least 8 characters, with upper and lower case letters and a number.
        </p>
      </div>
      <div className="flex flex-col gap-2">
        <Label htmlFor={`${id}-confirm`}>Confirm new password</Label>
        <PasswordInput
          id={`${id}-confirm`}
          autoComplete="new-password"
          required
          value={confirmPassword}
          onChange={(e) => setConfirmPassword(e.target.value)}
        />
      </div>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        {secondaryAction}
        <Button type="submit" disabled={submitting}>
          {submitting ? "Saving..." : submitLabel}
        </Button>
      </div>
    </form>
  );
}
