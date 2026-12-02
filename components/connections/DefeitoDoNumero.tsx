"use client";

import { defeitoDoNumero } from "@/lib/channels/defeito-do-numero";
import { useT } from "@/hooks/i18n/useT";

export function numeroComDefeito(status: string | null | undefined, reason: string | null | undefined): boolean {
  return status === "WORKING" && defeitoDoNumero(reason) !== null;
}

export function DefeitoDoNumero({
  status,
  motivo: reasonLocal,
}: {
  status: string | null | undefined;
  motivo: string | null | undefined;
}) {
  const t = useT();
  if (status !== "WORKING") return null;
  const defect = defeitoDoNumero(reasonLocal);
  if (!defect) return null;
  return (
    <p
      role="alert"
      data-testid="defeito-do-numero"
      className="rounded-md border border-warning bg-warning-bg p-2 text-xs text-warning-fg"
    >
      {defect.tipo === "nao_recebe"
        ? t("Meta reports that this number is not receiving messages. Reconnect the number.")
        : t("Meta restricted sending from this number (code {codigo}).").replace("{codigo}", defect.codigo)}
    </p>
  );
}
