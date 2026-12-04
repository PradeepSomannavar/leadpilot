"use client";

import { useAuth } from "@/hooks/auth/AuthProvider";
import { useConversationCounts } from "@/hooks/inbox/useConversationCounts";
import { useT } from "@/hooks/i18n/useT";
import { cn } from "@/lib/utils";

export function ContadorDaFila({ compacto: compact }: { compacto: boolean }) {
  const t = useT();
  const { activeOrg } = useAuth();
  const { data } = useConversationCounts(activeOrg?.orgId ?? null);
  const waiting = data?.fila ?? data?.unassigned ?? 0;
  if (!waiting) return null;
  const label =
    waiting === 1 ? t("1 conversation waiting for a person") : `${waiting} ${t("conversations waiting for a person")}`;
  return (
    <span
      data-testid="contador-da-fila"
      aria-label={label}
      title={label}
      className={cn(
        "rounded-full bg-red-600 text-[10px] font-semibold leading-none text-white tabular-nums",
        compact ? "absolute top-1 right-1 h-2 w-2" : "ml-auto px-1.5 py-0.5",
      )}
    >
      {compact ? null : waiting}
    </span>
  );
}
