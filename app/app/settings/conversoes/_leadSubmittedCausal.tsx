"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import { definirLeadSubmittedCausal } from "@/app/actions/settings/definirLeadSubmittedCausal";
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

export function LeadSubmittedCausal({ ligado, idioma }: { ligado: boolean; idioma: Idioma }) {
  const t = (texto: string) => translate(texto, idioma);
  const router = useRouter();
  const [valor, setValor] = useState(ligado);
  const [isPending, startTransition] = useTransition();

  function mudar(novo: boolean) {
    setValor(novo);
    startTransition(async () => {
      const r = await definirLeadSubmittedCausal(novo);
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
          <Label htmlFor="meta_lead_birth">
            {t("Send LeadSubmitted to Meta for each CTWA click")}
          </Label>
          <p className="max-w-2xl text-xs text-muted-foreground">
            {t(
              "When someone clicks a Click-to-WhatsApp ad and actually sends a message, the system may record a LeadSubmitted with Meta. Simply opening the conversation does not generate a conversion.",
            )}
          </p>
        </div>
        <Switch id="meta_lead_birth" checked={valor} disabled={isPending} onCheckedChange={mudar} />
      </div>
    </Card>
  );
}
