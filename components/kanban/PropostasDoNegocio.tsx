// components/kanban/PropostasDoNegocio.tsx
"use client";
import Link from "next/link";

import { useT } from "@/hooks/i18n/useT";
import { usePropostasDoLead } from "@/hooks/kanban/usePropostasDoLead";
import { formatCents } from "@/lib/money";

const LABEL_OF_STATUS: Record<string, string> = {
  rascunho: "Draft", enviando: "Sending", enviada: "Sent", aceita: "Accepted",
  recusada: "Declined", vencida: "Expired", cancelada: "Canceled", substituida: "Superseded",
};

interface Props {
  leadId: string;
  pipelineId: string;
  podeCriar?: boolean;
}

export function PropostasDoNegocio({ leadId, podeCriar: canCreate = false }: Props): React.ReactElement | null {
  const t = useT();
  const { data: proposals, isLoading, isError } = usePropostasDoLead(leadId);

  if (isError) return null;

  return (
    <div className="border-t border-border pt-3">
      <h3 className="mb-2 text-xs font-medium uppercase tracking-wide text-text-muted">{t("Proposals")}</h3>
      {isLoading && <p className="text-xs text-text-muted">{t("Loading…")}</p>}
      {!isLoading && (proposals?.length ?? 0) === 0 && (
        <p className="text-xs text-text-muted">{t("No proposals yet")}</p>
      )}
      {!isLoading && proposals && proposals.length > 0 && (
        <ul className="space-y-1">
          {proposals.map((p) => (
            <li key={p.id}>
              <Link href={`/app/proposals/${p.id}`} className="flex items-center justify-between text-xs hover:underline">
                <span>
                  {p.numero ? `${String(p.numero).padStart(4, "0")}/${p.ano}` : t("Draft")}
                  {p.versao > 1 ? ` — v${p.versao}` : ""} · {t(LABEL_OF_STATUS[p.status] ?? p.status)}
                </span>
                <span>{formatCents(p.total_cents, p.moeda)}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
      {canCreate && (
        <Link
          href={`/app/proposals/novo?lead_id=${leadId}`}
          className="mt-2 inline-block text-xs font-medium text-accent hover:underline"
        >
          {t("New proposal")}
        </Link>
      )}
    </div>
  );
}
