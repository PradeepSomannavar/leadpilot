"use client";

import { useT } from "@/hooks/i18n/useT";
import { useCases } from "@/hooks/ai/useCases";
import { cn } from "@/lib/utils";

export function ContadorDeCasos({ compacto: compact }: { compacto: boolean }) {
  const t = useT();
  const { data } = useCases("open");
  const pendingItems = (data?.cases ?? []).filter((c) => c.status === "awaiting_human").length;
  if (pendingItems === 0) return null;
  const label = pendingItems === 1 ? t("1 case waiting for you") : `${pendingItems} ${t("cases waiting for you")}`;
  return (
    <span
      data-testid="contador-de-casos"
      aria-label={label}
      title={label}
      className={cn(
        "rounded-full bg-red-600 text-[10px] font-semibold leading-none text-white tabular-nums",
        compact ? "absolute top-1 right-1 h-2 w-2" : "ml-auto px-1.5 py-0.5",
      )}
    >
      {compact ? null : pendingItems}
    </span>
  );
}
