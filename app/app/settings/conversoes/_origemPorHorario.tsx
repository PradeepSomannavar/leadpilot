"use client";

/**
 * "Deduzir a origem do site pelo horário do clique" — desligada por padrão
 * (doc de decisão 259, PR #3906). Salva no clique: é uma chave só.
 */
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import { definirOrigemPorHorario } from "@/app/actions/settings/definirOrigemPorHorario";
import { Card } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { translate } from "@/lib/i18n/dicionario";
import type { Idioma } from "@/lib/i18n/idiomas";

const ERRO: Record<string, string> = {
  unauthenticated: "Your session expired. Sign in again.",
  forbidden_tenant: "You're not in any active organization.",
  forbidden_role: "Only an organization admin can change this connection.",
  mfa_required: "Confirm your second factor to save this change.",
};

export function OrigemPorHorario({ ligada, idioma }: { ligada: boolean; idioma: Idioma }) {
  const t = (texto: string) => translate(texto, idioma);
  const router = useRouter();
  const [valor, setValor] = useState(ligada);
  const [isPending, startTransition] = useTransition();

  function mudar(novo: boolean) {
    setValor(novo);
    startTransition(async () => {
      const r = await definirOrigemPorHorario(novo);
      if (r.ok) {
        toast.success(t("Connection saved."));
        router.refresh();
        return;
      }
      setValor(!novo);
      toast.error(t(ERRO[r.error] ?? "I couldn't save right now."));
    });
  }

  return (
    <Card className="p-6">
      <div className="flex items-start justify-between gap-4">
        <div className="flex flex-col gap-1">
          <Label htmlFor="site_origin_by_click_time">
            {t("Infer the website origin from the click time")}
          </Label>
          <p className="max-w-2xl text-xs text-muted-foreground">
            {t(
              "When the customer deletes the code from the message, the origin is lost. When on, the first new contact who writes within 10 minutes of an unclaimed click on a link to this number gets that click's origin. It's a guess, not proof: someone who writes at the same time without having seen the site may get another person's campaign. The contact record marks the origin as likely. Off by default.",
            )}
          </p>
        </div>
        <Switch
          id="site_origin_by_click_time"
          checked={valor}
          disabled={isPending}
          onCheckedChange={mudar}
        />
      </div>
    </Card>
  );
}
