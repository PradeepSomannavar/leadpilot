"use client";

/** O número está de pé, mas não inteiro — dito no cartão da conexão. */
import { defeitoDoNumero } from "@/lib/channels/defeito-do-numero";
import { useT } from "@/hooks/i18n/useT";

/** O selo do cartão: "Atenção" no lugar de "Conectado" quando o número de pé tem defeito. */
export function numeroComDefeito(status: string | null | undefined, motivo: string | null | undefined): boolean {
  return status === "WORKING" && defeitoDoNumero(motivo) !== null;
}

export function DefeitoDoNumero({
  status,
  motivo,
}: {
  status: string | null | undefined;
  motivo: string | null | undefined;
}) {
  const t = useT();
  if (status !== "WORKING") return null;
  const defeito = defeitoDoNumero(motivo);
  if (!defeito) return null;
  return (
    <p
      role="alert"
      data-testid="defeito-do-numero"
      className="rounded-md border border-warning bg-warning-bg p-2 text-xs text-warning-fg"
    >
      {defeito.tipo === "nao_recebe"
        ? t("Meta reports that this number is not receiving messages. Reconnect the number.")
        : t("Meta restricted sending from this number (code {codigo}).").replace("{codigo}", defeito.codigo)}
    </p>
  );
}
