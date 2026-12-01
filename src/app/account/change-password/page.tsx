"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/features/auth/context/auth-context";
import { PasswordForm } from "@/features/auth/components/PasswordForm";
import {
  changeOwnPasswordRequest,
  keepPasswordRequest,
} from "@/features/auth/services/users-client.service";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";

export default function ChangePasswordPage() {
  const router = useRouter();
  const { user, refresh } = useAuth();
  // Set when an admin assigned this password: the user may keep it as-is.
  const isAdminSetPassword = !!user?.mustResetPassword;
  const [keeping, setKeeping] = useState(false);
  const [keepError, setKeepError] = useState<string | null>(null);

  async function finish() {
    await refresh();
    router.replace("/");
  }

  async function handleKeep() {
    setKeepError(null);
    setKeeping(true);
    try {
      await keepPasswordRequest();
      await finish();
    } catch (err) {
      setKeepError(err instanceof Error ? err.message : "Something went wrong. Please try again.");
      setKeeping(false);
    }
  }

  return (
    <div className="flex flex-1 items-center justify-center p-4">
      <Card className="w-full max-w-sm">
        <CardHeader>
          <CardTitle>{isAdminSetPassword ? "Keep or change password" : "Change password"}</CardTitle>
          <CardDescription>
            {isAdminSetPassword
              ? "Your password was set by an administrator. Keep it, or choose a new one."
              : "Update your account password."}
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          <PasswordForm
            requireCurrent
            submitLabel="Change password"
            onSubmit={async (values) => {
              await changeOwnPasswordRequest(values);
              await finish();
            }}
            secondaryAction={
              isAdminSetPassword && (
                <Button type="button" variant="outline" disabled={keeping} onClick={handleKeep}>
                  {keeping ? "Saving..." : "Keep current password"}
                </Button>
              )
            }
          />
          {keepError && (
            <p role="alert" className="text-sm text-destructive">
              {keepError}
            </p>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
