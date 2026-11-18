"use client";

/**
 * O interruptor POR EMPRESA do passo `ai_decide` (#2367).
 *
 * Salva no clique: é uma chave só, sem formulário em volta — mesmo desenho de
 * `../conversoes/_vendaPeloCanal.tsx`. O que a chave faz (e por que o padrão é
 * LIGADO) está em `lib/automation/ai-decide-da-org.ts`.
 */
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import { definirAiDecideDaEmpresa } from "@/app/actions/settings/definirAiDecideDaEmpresa";
import { Card } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { traduzir } from "@/lib/i18n/dicionario";
import type { Idioma } from "@/lib/i18n/idiomas";

const ERRO: Record<string, string> = {
  unauthenticated: "Your session expired. Sign in again.",
  forbidden_tenant: "You're not in any active organization.",
  forbidden_role: "Only a manager or administrator of the organization can change this setting.",
  mfa_required: "Confirm your second factor to save this change.",
};

export function InterruptorAiDecide({ ligado, idioma }: { ligado: boolean; idioma: Idioma }) {
  const t = (texto: string) => traduzir(texto, idioma);
  const router = useRouter();
  const [valor, setValor] = useState(ligado);
  const [isPending, startTransition] = useTransition();

  function mudar(novo: boolean) {
    setValor(novo);
    startTransition(async () => {
      const r = await definirAiDecideDaEmpresa(novo);
      if (r.ok) {
        toast.success(t("Configuration saved."));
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
          <Label htmlFor="ai_decide_empresa">{t("The AI can decide among a rule's options")}</Label>
          <p className="max-w-2xl text-xs text-muted-foreground">
            {t(
              "With the switch off, no rule consults the model: the AI-decides step is skipped and the reason appears in the Activity tab. Rules without that step keep running the same. The default is on, so as not to break rules already saved.",
            )}
          </p>
        </div>
        <Switch
          id="ai_decide_empresa"
          checked={valor}
          disabled={isPending}
          onCheckedChange={mudar}
        />
      </div>
    </Card>
  );
}
