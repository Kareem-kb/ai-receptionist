import { LanguageSwitcher } from "@/i18n/LanguageSwitcher";
import { supabase } from "@/shared/lib/supabase";
import { Button } from "@/shared/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/shared/ui/card";
import { Label } from "@/shared/ui/label";
import { PasswordInput } from "@/shared/ui/password-input";
import type { Session } from "@supabase/supabase-js";
import { KeyRound } from "lucide-react";
import { type FormEvent, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";

export default function ResetPasswordPage({
  session,
}: {
  session: Session | null;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    document.title = `${t("resetPassword.title")} | AI Receptionist`;
  }, [t]);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    if (password.length < 8) {
      setError(t("resetPassword.minimumLength"));
      return;
    }
    if (password !== confirmation) {
      setError(t("resetPassword.mismatch"));
      return;
    }

    setSaving(true);
    const { error: updateError } = await supabase.auth.updateUser({ password });
    if (updateError) {
      setError(t("resetPassword.updateFailed"));
      setSaving(false);
      return;
    }
    await supabase.auth.signOut();
    navigate("/login?passwordUpdated=1", { replace: true });
  };

  return (
    <main className="relative flex min-h-svh items-center justify-center bg-muted/30 p-4 sm:p-8">
      <div className="absolute inset-e-4 top-4 sm:inset-e-8 sm:top-8">
        <LanguageSwitcher />
      </div>
      <Card className="w-full max-w-md shadow-sm">
        <CardHeader>
          <div className="mb-4 flex size-10 items-center justify-center rounded-xl bg-primary text-primary-foreground">
            <KeyRound className="size-5" />
          </div>
          <CardTitle className="text-2xl">{t("resetPassword.title")}</CardTitle>
          <CardDescription>
            {session
              ? t("resetPassword.description")
              : t("resetPassword.invalidLink")}
          </CardDescription>
        </CardHeader>
        <CardContent>
          {session ? (
            <form className="space-y-5" onSubmit={submit} noValidate>
              <div className="grid gap-2">
                <Label htmlFor="new-password">
                  {t("resetPassword.newPassword")}
                </Label>
                <PasswordInput
                  id="new-password"
                  autoComplete="new-password"
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  showLabel={t("resetPassword.showPassword")}
                  hideLabel={t("resetPassword.hidePassword")}
                />
              </div>
              <div className="grid gap-2">
                <Label htmlFor="confirm-password">
                  {t("resetPassword.confirmPassword")}
                </Label>
                <PasswordInput
                  id="confirm-password"
                  autoComplete="new-password"
                  value={confirmation}
                  onChange={(event) => setConfirmation(event.target.value)}
                  showLabel={t("resetPassword.showPassword")}
                  hideLabel={t("resetPassword.hidePassword")}
                />
              </div>
              {error ? (
                <p role="alert" className="text-sm text-destructive">
                  {error}
                </p>
              ) : null}
              <Button
                type="submit"
                className="w-full"
                size="lg"
                disabled={saving}
              >
                {saving ? t("resetPassword.saving") : t("resetPassword.save")}
              </Button>
            </form>
          ) : (
            <Button
              className="w-full"
              onClick={() => navigate("/login", { replace: true })}
            >
              {t("resetPassword.requestNewLink")}
            </Button>
          )}
        </CardContent>
      </Card>
    </main>
  );
}
