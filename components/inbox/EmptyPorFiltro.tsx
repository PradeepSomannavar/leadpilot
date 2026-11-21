"use client";

import { Button } from "@/components/ui/button";
import { useT } from "@/hooks/i18n/useT";
import { Funnel } from "@/lib/ui/icons";

interface Props {
  /** Os filtros auxiliares ligados, já em português — ex.: ["Não lidos", "Etiqueta"]. */
  filtros: string[];
  /** Desliga os auxiliares. Ausente quem renderiza não oferece o botão. */
  onLimpar?: () => void;
}

/** O vazio que NÃO mente. */
export function EmptyPorFiltro({ filtros, onLimpar }: Props) {
  const t = useT();
  return (
    <div className="flex flex-col items-center justify-center gap-3 p-6 text-center">
      <Funnel size={28} className="text-text-subtle" weight="regular" aria-hidden />
      <p className="text-sm font-medium text-text">
        {t("No conversations with these filters")}
      </p>
      {filtros.length > 0 && (
        <p className="text-xs text-text-muted">
          {t("Active:")} {filtros.map((f) => t(f)).join(" · ")}
        </p>
      )}
      {onLimpar && (
        <Button size="sm" variant="outline" onClick={onLimpar}>
          {t("Clear filters")}
        </Button>
      )}
    </div>
  );
}
