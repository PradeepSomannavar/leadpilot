"use client";

/**
 * O cadastro da meta mensal (issue #3025, fatia 1).
 *
 * Um mês e um número. O formulário não escolhe o indicador nem o funil: nesta
 * fatia o indicador é um só (vendas ganhas) e o escopo é a empresa — oferecer um
 * seletor com uma opção seria prometer o que a fatia seguinte traz.
 *
 * Cada recusa vira uma frase que diz O QUE FAZER, como as vizinhas de
 * Configurações: "forbidden_role" mandaria um atendente tentar de novo para
 * falhar igual, então ela diz quem pode.
 */
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import { definirMetaMensal } from "@/app/actions/settings/definirMetaMensal";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useT } from "@/hooks/i18n/useT";

const ERRO_EM_PORTUGUES: Record<string, string> = {
  validation_failed: "Check the fields: the month and the quantity must be filled in.",
  unauthenticated: "Your session expired. Sign in again.",
  forbidden_tenant: "You're not in any active organization.",
  forbidden_role: "Only whoever manages the company can set the goal.",
  erro_ao_gravar: "I couldn't save the goal right now. Try again in a moment.",
};

export function FormularioDaMeta({
  mes,
  alvoAtual,
}: {
  mes: string;
  alvoAtual: number | null;
}) {
  const t = useT();
  const router = useRouter();
  const [isPending, startTransition] = useTransition();

  const [periodo, setPeriodo] = useState(mes);
  const [alvo, setAlvo] = useState(alvoAtual === null ? "" : String(alvoAtual));

  const numero = Number.parseInt(alvo, 10);
  const podeSalvar = /^\d{4}-\d{2}$/.test(periodo) && Number.isInteger(numero) && numero > 0;

  function salvar(evento: React.FormEvent) {
    evento.preventDefault();
    if (!podeSalvar) {
      toast.error(t("Enter a month and a number of sales greater than zero."));
      return;
    }
    startTransition(async () => {
      const resultado = await definirMetaMensal({ periodo, alvo: numero });
      if (resultado.ok) {
        toast.success(t("Goal saved."));
        router.refresh();
        return;
      }
      toast.error(t(ERRO_EM_PORTUGUES[resultado.error] ?? "I couldn't save the goal right now."));
    });
  }

  return (
    <Card className="max-w-xl p-6">
      <form onSubmit={salvar} className="flex flex-col gap-5">
        <div className="flex flex-col gap-2">
          <Label htmlFor="periodo">{t("Month")}</Label>
          <Input
            id="periodo"
            type="month"
            value={periodo}
            onChange={(e) => setPeriodo(e.target.value)}
          />
          <p className="text-xs text-muted-foreground">
            {t("The goal applies to the chosen month, from the 1st to the last day.")}
          </p>
        </div>

        <div className="flex flex-col gap-2">
          <Label htmlFor="alvo">{t("Won sales in the month")}</Label>
          <Input
            id="alvo"
            type="number"
            inputMode="numeric"
            min={1}
            step={1}
            value={alvo}
            onChange={(e) => setAlvo(e.target.value)}
          />
          <p className="text-xs text-muted-foreground">
            {alvoAtual === null
              ? t("There's no goal for this month yet.")
              : t("Saving again corrects this month's goal — nothing is duplicated.")}
          </p>
        </div>

        <div className="flex items-center gap-3">
          <Button type="submit" disabled={isPending || !podeSalvar}>
            {isPending ? t("Saving…") : t("Save goal")}
          </Button>
        </div>
      </form>
    </Card>
  );
}
