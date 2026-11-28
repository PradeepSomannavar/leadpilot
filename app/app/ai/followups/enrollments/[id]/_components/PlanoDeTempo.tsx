"use client";

import { Badge } from "@/components/ui/badge";
import { descreveEspera, type TimingPlan } from "@/lib/followup/plano-de-tempo";
import type { NoDoDossie } from "@/lib/followup/eventos-legiveis";
import { useT } from "@/hooks/i18n/useT";

interface Props {
  plano: TimingPlan | null;
  nos: NoDoDossie[];
/** When the plan was decided, as relative text already formatted by the caller. */
  decididoRelativo: string | null;
}

/** The time chosen by the agent, and whether it reached its limit. */
export function PlanoDeTempoBloco({ plano, nos: authors, decididoRelativo: decidedRelative }: Props) {
  const t = useT();
  if (!plano) return null;
  const byId = Object.fromEntries(authors.map((n) => [n.id, n]));

  return (
    <section className="rounded-md border border-border p-4" data-testid="dossie-plano-de-tempo">
      <header className="mb-3">
        <h2 className="text-sm font-medium">{t("The time the agent chose")}</h2>
        <p className="text-xs text-text-muted">
          {t("Decided")} {decidedRelative ?? t("at the start of the follow-up")}
          {plano.modelo ? ` · ${plano.modelo}` : ""}
        </p>
      </header>
      <ul className="flex flex-col gap-3">
        {Object.entries(plano.esperas).map(([nodeId, wait]) => {
          const d = descreveEspera(wait);
          return (
            <li key={nodeId} className="flex flex-col gap-0.5" data-testid="dossie-espera">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm text-text">{byId[nodeId]?.rotulo ?? nodeId}</span>
                <span className="text-sm font-medium text-text">{t("wait")} {d.escolhido}</span>
                {wait.clampado && (
                  <Badge variant="warning" data-testid="dossie-espera-clampada">
                    {t("hit its limit")}
                  </Badge>
                )}
              </div>
              {/*
                The SIZE of the reduction, not merely that it happened. A limit-hit message
                reports a reduction; the difference determines whether the operator
                changes the node — the producer stores `proposto_ms` precisely so
                this line can exist.
              */}
              {d.pedido && (
                <p className="text-xs text-warning-fg" data-testid="dossie-espera-pedido">
                  {t("the AI asked")} {d.pedido}
                </p>
              )}
              <p className="text-xs text-text-muted">{d.motivo}</p>
              <p className="text-[11px] text-text-muted">{d.faixa}</p>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
