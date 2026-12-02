"use client";

import { Button } from "@/components/ui/button";
import { useT } from "@/hooks/i18n/useT";
import { Funnel } from "@/lib/ui/icons";

interface Props {
  filtros: string[];
  onLimpar?: () => void;
}

export function EmptyPorFiltro({ filtros: filters, onLimpar: onClear }: Props) {
  const t = useT();
  return (
    <div className="flex flex-col items-center justify-center gap-3 p-6 text-center">
      <Funnel size={28} className="text-text-subtle" weight="regular" aria-hidden />
      <p className="text-sm font-medium text-text">
        {t("No conversations with these filters")}
      </p>
      {filters.length > 0 && (
        <p className="text-xs text-text-muted">
          {t("Active:")} {filters.map((f) => t(f)).join(" · ")}
        </p>
      )}
      {onClear && (
        <Button size="sm" variant="outline" onClick={onClear}>
          {t("Clear filters")}
        </Button>
      )}
    </div>
  );
}
