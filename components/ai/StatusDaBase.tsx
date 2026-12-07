"use client";

import { CheckCircle2, Loader2, TriangleAlert } from "lucide-react";

import { Card } from "@/components/ui/card";
import { useT } from "@/hooks/i18n/useT";
import type { SourceRow } from "@/hooks/ai/useKnowledgeSources";

export interface KnowledgeBaseSummary {
  total: number;
  prontos: number;
  preparando: number;
  comErro: number;
}

export function summarizeKnowledgeBase(materials: readonly Pick<SourceRow, "status" | "last_index_status">[]): KnowledgeBaseSummary {
  const activeItems = materials.filter((m) => m.status !== "archived");
  const count = (...states: Array<SourceRow["last_index_status"]>) =>
    activeItems.filter((m) => states.includes(m.last_index_status)).length;
  return {
    total: activeItems.length,
    prontos: count("success"),
    preparando: count("indexando"),
    comErro: count("failed", "partial"),
  };
}

export function KnowledgeBaseStatus({
  materiais: materialsLocal,
  podeIndexar: canIndex,
}: {
  materiais: readonly SourceRow[];
  podeIndexar: boolean;
}) {
  const t = useT();
  const r = summarizeKnowledgeBase(materialsLocal);
  if (r.total === 0) return null;

  return (
    <Card className="space-y-2 p-4" data-testid="status-da-base">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-0.5">
          <h3 className="text-sm font-medium">{t("Knowledge base status")}</h3>
          <p className="text-xs text-text-muted" data-testid="status-da-base-resumo">
            {r.total} {t("materials")} ·{" "}
            <span className="text-success-fg">
              {r.prontos} {t("ready")}
            </span>
            {r.preparando > 0 ? (
              <>
                {" · "}
                <span className="text-foreground">
                  {r.preparando} {t("preparing")}
                </span>
              </>
            ) : null}
            {r.comErro > 0 ? (
              <>
                {" · "}
                <span className="text-warning-fg">
                  {r.comErro} {t("with error")}
                </span>
              </>
            ) : null}
          </p>
        </div>
        {r.preparando > 0 ? (
          <span className="flex items-center gap-1 text-xs text-text-muted">
            <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
            {t("preparing the material…")}
          </span>
        ) : canIndex && r.comErro === 0 && r.prontos === r.total ? (
          <span className="flex items-center gap-1 text-xs text-success-fg">
            <CheckCircle2 className="h-3.5 w-3.5" aria-hidden />
            {t("all set")}
          </span>
        ) : null}
      </div>

      {r.comErro > 0 ? (
        <p className="flex items-start gap-1.5 text-xs text-warning-fg">
          <TriangleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
          {t(
            "Some materials failed to prepare. The reason is on each one's card; after fixing it, click “Prepare everything again”.",
          )}
        </p>
      ) : null}
    </Card>
  );
}
