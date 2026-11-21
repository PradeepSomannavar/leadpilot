"use client";

import { useT } from "@/hooks/i18n/useT";

import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { ArrowsClockwise, WarningOctagon } from "@/lib/ui/icons";

import { JANELA_DA_GRADE } from "./GradeDaAgenda";

/** Carregando com a FORMA da grade, não três barras genéricas. */
export function AgendaCarregando() {
  const t = useT();
  // `bg-neutral-400` em cada Skeleton, e não o default do primitivo.
  const linhas = JANELA_DA_GRADE.ultima - JANELA_DA_GRADE.primeira + 1;
  return (
    <div
      data-testid="agenda-carregando"
      aria-busy="true"
      aria-label={t("Loading the calendar")}
      className="flex min-h-0 flex-1 overflow-hidden rounded-lg border border-border bg-surface"
    >
      <div className="w-12 shrink-0 border-r border-border">
        <div className="h-8 border-b border-border" />
        {Array.from({ length: linhas }).map((_, i) => (
          <div key={i} className="flex h-12 items-start justify-end border-b border-border/50 p-1">
            <Skeleton className="h-2.5 w-6 bg-neutral-400" />
          </div>
        ))}
      </div>
      <div className="flex min-w-0 flex-1">
        {Array.from({ length: 7 }).map((_, col) => (
          <div key={col} className="min-w-0 flex-1 border-r border-border last:border-r-0">
            <div className="flex h-8 items-center justify-center border-b border-border">
              <Skeleton className="h-3 w-10 bg-neutral-400" />
            </div>
            <div className="space-y-2 p-1.5">
              {/* Alturas diferentes por coluna: um esqueleto perfeitamente
                  regular parece uma tabela, não uma agenda. */}
              <Skeleton className="h-10 w-full bg-neutral-400" style={{ marginTop: (col % 3) * 28 }} />
              {col % 2 === 0 && <Skeleton className="h-16 w-full bg-neutral-400" />}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

/** Erro que nomeia o dono do problema. */
export function AgendaComErro({
  motivo,
  onTentarDeNovo,
}: {
  motivo: string;
  onTentarDeNovo?: () => void;
}) {
  const t = useT();
  return (
    <div
      data-testid="agenda-com-erro"
      role="alert"
      className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 rounded-lg border border-error/30 bg-error-bg p-8 text-center"
    >
      <WarningOctagon size={28} weight="duotone" className="text-error" aria-hidden />
      <div>
        <p className="text-sm font-semibold text-text">{t("Couldn't load the calendar")}</p>
        <p className="mt-1 max-w-sm text-xs text-text-muted">{t(motivo)}</p>
      </div>
      {onTentarDeNovo && (
        <Button variant="outline" size="sm" onClick={onTentarDeNovo} data-testid="tentar-de-novo">
          <ArrowsClockwise size={16} weight="bold" aria-hidden />
          <span>{t("Try again")}</span>
        </Button>
      )}
    </div>
  );
}
