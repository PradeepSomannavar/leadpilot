"use client";

/**
 * O INTERRUPTOR DA #2593 (item 1 do CR): o telefone de uma ficha SEM número
 * entra sozinho, ou espera uma pessoa.
 */
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import { definirTelefoneDeFichaVazia } from "@/app/actions/settings/definirTelefoneDeFichaVazia";
import { Card } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { translate } from "@/lib/i18n/dicionario";
import type { Idioma } from "@/lib/i18n/idiomas";

const ERRO: Record<string, string> = {
  unauthenticated: "Your session expired. Sign in again.",
  forbidden_tenant: "You're not in any active organization.",
  forbidden_role: "Only an organization administrator can change this option.",
  mfa_required: "Confirm your second factor to save this change.",
};

export function TelefoneDeFichaVazia({
  ligada,
  idioma,
  podeMudar,
}: {
  ligada: boolean;
  idioma: Idioma;
  /** Espelha o `admin` que a action cobra. Cortesia, não autorização. */
  podeMudar: boolean;
}) {
  const t = (texto: string) => translate(texto, idioma);
  const router = useRouter();
  const [valor, setValor] = useState(ligada);
  const [isPending, startTransition] = useTransition();

  function mudar(novo: boolean) {
    setValor(novo);
    startTransition(async () => {
      const r = await definirTelefoneDeFichaVazia(novo);
      if (r.ok) {
        setValor(r.ligado);
        toast.success(t("Option saved."));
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
          <Label htmlFor="telefone_de_ficha_vazia">
            {t("A phone number the client gives goes into a numberless profile on its own")}
          </Label>
          <p className="max-w-2xl text-xs text-muted-foreground">
            {t(
              "When the client says their phone number in a conversation and the contact's profile has NO number, the number is saved right away, in international format (E.164), without waiting for anyone to confirm — and it shows up in the contact's timeline when they have an open deal. It never replaces the number of someone who already has one: that still needs a person, just like the email, the name and the birth date. It comes switched off.",
            )}
          </p>
          <p className="max-w-2xl text-xs" data-testid="telefone-de-ficha-vazia-estado">
            {valor
              ? t("On: the phone of a numberless profile goes in on its own and is recorded in the timeline when the contact has an open deal.")
              : t("Off: every phone number given becomes a proposal, like the rest of the data heard in the conversation.")}
          </p>
          {!podeMudar && (
            <p className="text-xs text-muted-foreground">
              {t("Only an organization administrator can change this option.")}
            </p>
          )}
        </div>
        <Switch
          id="telefone_de_ficha_vazia"
          checked={valor}
          disabled={isPending || !podeMudar}
          onCheckedChange={mudar}
        />
      </div>
    </Card>
  );
}
