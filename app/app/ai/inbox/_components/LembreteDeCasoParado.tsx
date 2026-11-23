"use client";

import { useState, useTransition } from "react";
import { toast } from "sonner";

import {
  atualizarLembreteDeCasoParado,
  type LembreteDeCasoParado as Lembrete,
} from "@/app/actions/settings/atualizarLembreteDeCasoParado";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { useT } from "@/hooks/i18n/useT";
import { irAoDesafioDeMfa } from "@/lib/auth/ir-ao-desafio-de-mfa";

const INTERVALS_IN_HOURS = [1, 2, 4, 8, 12, 24, 48, 72];
const CAPS = [1, 2, 3, 4, 5, 10];

/** O valor gravado entra na lista mesmo fora das opções: o select nunca mente sobre o que está salvo. */
function withSavedValue(options: number[], saved: number): number[] {
  return options.includes(saved) ? options : [...options, saved].sort((a, b) => a - b);
}

/**
 * O lembrete de caso parado da organização (migration 0766), na própria
 * Central — é nela que o lembrete aparece. Só quem administra vê o
 */
export function LembreteDeCasoParado({ inicial: initialValue }: { inicial: Lembrete }) {
  const t = useT();
  const [inputValue, setInputValue] = useState<Lembrete>(initialValue);
  const [isPending, startTransition] = useTransition();

  function intervalInWords(hours: number): string {
    if (hours % 24 === 0) {
      const days = hours / 24;
      return days === 1 ? t("1 day") : t("{n} days").replace("{n}", String(days));
    }
    return hours === 1 ? t("1 hour") : t("{n} hours").replace("{n}", String(hours));
  }

  function save() {
    startTransition(async () => {
      const result = await atualizarLembreteDeCasoParado(inputValue);
      if (result.ok) {
        toast.success(t("Stalled case reminder saved."));
        return;
      }
      if (result.error === "mfa_required") return irAoDesafioDeMfa();
      toast.error(t("We couldn't save the stalled case reminder."));
    });
  }

  return (
    <Card className="space-y-3 p-4" data-testid="lembrete-de-caso-parado">
      <h2 className="text-sm font-medium">{t("Stalled case reminder")}</h2>
      <p className="text-xs text-muted-foreground">
        {t(
          "When a case is waiting for a team decision, this Center alerts again. The clock starts when the case reaches the team and restarts when the customer replies.",
        )}
      </p>
      <label className="flex items-start gap-2 text-sm">
        <input
          type="checkbox"
          checked={inputValue.ligado}
          onChange={(e) => setInputValue({ ...inputValue, ligado: e.target.checked })}
          className="mt-1"
        />
        <span>{t("Remind the team about stalled cases")}</span>
      </label>
      <div className="flex flex-wrap gap-3">
        <label className="text-sm max-md:w-full">
          {t("Remind every")}{" "}
          <select
            className="ml-2 rounded-md border bg-background p-2 max-md:mt-1 max-md:ml-0 max-md:block max-md:w-full max-md:min-h-11"
            value={inputValue.intervaloHoras}
            disabled={!inputValue.ligado}
            onChange={(e) => setInputValue({ ...inputValue, intervaloHoras: Number(e.target.value) })}
          >
            {withSavedValue(INTERVALS_IN_HOURS, inputValue.intervaloHoras).map((h) => (
              <option key={h} value={h}>
                {intervalInWords(h)}
              </option>
            ))}
          </select>
        </label>
        <label className="text-sm max-md:w-full">
          {t("Alerts per wait")}{" "}
          <select
            className="ml-2 rounded-md border bg-background p-2 max-md:mt-1 max-md:ml-0 max-md:block max-md:w-full max-md:min-h-11"
            value={inputValue.teto}
            disabled={!inputValue.ligado}
            onChange={(e) => setInputValue({ ...inputValue, teto: Number(e.target.value) })}
          >
            {withSavedValue(CAPS, inputValue.teto).map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
        </label>
      </div>
      <Button type="button" size="sm" disabled={isPending} onClick={save}>
        {t("Save reminder")}
      </Button>
    </Card>
  );
}
