"use client";

import { useState, useTransition } from "react";

import { updateSignupMode } from "@/app/actions/settings/updateSignupMode";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { useT } from "@/hooks/i18n/useT";
import { MENSAGEM_DA_RECUSA_DE_ESCRITA, ehRecusaDeEscrita } from "@/lib/auth/recusa-de-escrita-de-admin";
import type { ModoDeCadastro } from "@/lib/auth/politica-de-cadastro";

/**
 * The toggle saves immediately, without a confirmation button. It can be
 * reversed with one click, and the record of who changed it (and from what to what) stays …
 */
export function FormularioDeCadastro({ modoInicial: initialMode }: { modoInicial: ModoDeCadastro }) {
  const t = useT();
  const [modo, setModo] = useState<ModoDeCadastro>(initialMode);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function changeMode(nextMode: ModoDeCadastro) {
    const previousMode = modo;
    setError(null);
    // Optimistic, with an explicit rollback on error: without rollback, a write
    // failure would leave the screen saying "closed" while sign-up remained open — …
    setModo(nextMode);
    startTransition(async () => {
      const r = await updateSignupMode({ signup_mode: nextMode });
      if (!r.ok) {
        setModo(previousMode);
        setError(t(ehRecusaDeEscrita(r.error) ? MENSAGEM_DA_RECUSA_DE_ESCRITA[r.error] : "Couldn't save. Try again in a moment."));
      }
    });
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("Who can create an account")}</CardTitle>
        <CardDescription>
          {t(
            "This applies to the entire installation, not just one company. Anyone who already has an account keeps logging in normally.",
          )}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex items-start justify-between gap-4 rounded-lg border p-4">
          <div className="space-y-1">
            <Label htmlFor="so-convite" className="text-base">
              {t("Sign-up by invite only")}
            </Label>
            <p className="text-sm text-muted-foreground">
              {modo === "so_convite"
                ? t(
                    "On: only people who received an invite can enter. Anyone who opens the sign-up screen without an invite sees a notice and is taken to login.",
                  )
                : modo === "com_aprovacao"
                  ? t(
                      "Off: anyone who arrives without an invite can create an account, and the company waits for your approval.",
                    )
                  : t(
                      "Off: anyone can create an account and open their own company. This is how the system has always worked.",
                    )}
            </p>
          </div>
          <Switch
            id="so-convite"
            checked={modo === "so_convite"}
            onCheckedChange={(isOn) => changeMode(isOn ? "so_convite" : "aberto")}
            disabled={pending}
            aria-label={t("Sign-up by invite only")}
          />
        </div>

        {/* The PR #714 cutover key (migration 0383). It is born off, and
            stays inert with mandatory invites: in that mode nobody without
            an invite ever requests a company. */}
        <div className="flex items-start justify-between gap-4 rounded-lg border p-4">
          <div className="space-y-1">
            <Label htmlFor="com-aprovacao" className="text-base">
              {t("Sign-up with approval")}
            </Label>
            <p className="text-sm text-muted-foreground">
              {modo === "com_aprovacao"
                ? t(
                    "On: anyone who creates an account without an invite requests the company, and it's only created when you approve the request on this screen.",
                  )
                : t(
                    "Off: anyone who creates an account opens their own company instantly. Turn this on if you host multiple companies and want to decide who gets in.",
                  )}
            </p>
          </div>
          <Switch
            id="com-aprovacao"
            checked={modo === "com_aprovacao"}
            onCheckedChange={(isOn) => changeMode(isOn ? "com_aprovacao" : "aberto")}
            disabled={pending || modo === "so_convite"}
            aria-label={t("Sign-up with approval")}
          />
        </div>

        {error && (
          <p className="text-sm text-destructive" role="alert">
            {error}
          </p>
        )}

        {modo === "so_convite" && (
          <p className="rounded-md border border-amber-300/60 bg-amber-50 px-4 py-3 text-sm dark:border-amber-500/30 dark:bg-amber-950/20">
            {t(
              "With this on, the only way in is an invite — including for you, if you ever need a new account. Invite from the Team screen before you need it.",
            )}
          </p>
        )}
      </CardContent>
    </Card>
  );
}
