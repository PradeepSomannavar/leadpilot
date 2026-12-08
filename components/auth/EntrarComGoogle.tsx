"use client";

import { useState } from "react";

import { useT } from "@/hooks/i18n/useT";
import { useIdioma } from "@/lib/i18n/IdiomaProvider";
import { browserTimeZone } from "@/lib/tempo/fuso-do-navegador";
import { Button } from "@/components/ui/button";
import { signInWithGoogle } from "@/app/actions/auth/signInWithGoogle";
import { NoReplyNotice, useSubmitWithTimeout } from "@/components/auth/teto-da-espera";

export function SignInWithGoogle({ next, convite: invitation }: { next?: string; convite?: string }) {
  const t = useT();
  const language = useIdioma();
  const { pendente: isPending, semResposta: withoutResponse, enviar: send } = useSubmitWithTimeout();
  const [errorLocal, setError] = useState<string | null>(null);
  const [leaving, setLeaving] = useState(false);

  const onClick = () => {
    setError(null);
    void send(() => signInWithGoogle({ next, convite: invitation, idioma: language, fuso: browserTimeZone() }), (res) => {
      if (res.ok) {
        setLeaving(true);
        window.location.assign(res.url);
        return;
      }

      setError(
        res.error === "google_indisponivel"
          ? t(
              "Google isn't enabled on this installation. Sign in with email and password, or ask your admin to enable it.",
            )
          : t("Couldn't reach Google right now. Try again in a moment."),
      );
    });
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-3">
        <span className="h-px flex-1 bg-border" />
        <span className="text-xs uppercase tracking-wide text-muted-foreground">{t("or")}</span>
        <span className="h-px flex-1 bg-border" />
      </div>
      {errorLocal && (
        <div
          className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive"
          role="alert"
        >
          {errorLocal}
        </div>
      )}
      {withoutResponse && <NoReplyNotice />}
      <Button
        type="button"
        variant="outline"
        className="w-full"
        disabled={isPending || leaving}
        onClick={onClick}
      >
        {isPending || leaving ? t("Opening Google...") : t("Sign in with Google")}
      </Button>
    </div>
  );
}
