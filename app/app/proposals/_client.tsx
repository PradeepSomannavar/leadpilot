"use client";

import { useEffect, useState } from "react";
import Link from "next/link";

import { showApiError } from "@/components/feedback/ApiErrorToast";
import { Button } from "@/components/ui/button";
import { useT } from "@/hooks/i18n/useT";
import { apiClient } from "@/lib/api/client";
import type { ApiSuccess } from "@/lib/api/wrappers";
import { formatCents } from "@/lib/money";
import type { ProposalStatus } from "@/lib/propostas/tipos";

interface PropostaResumo {
  id: string;
  titulo: string;
  status: ProposalStatus;
  total_cents: number;
  moeda: string;
  numero: number | null;
  ano: number | null;
  versao: number;
  created_at: string;
  drafted_by_agent_id: string | null;
}

function aguardaRevisao(p: PropostaResumo): boolean {
  return p.status === "rascunho" && p.drafted_by_agent_id !== null;
}

/** Rascunho da IA primeiro — é o que espera uma decisão; o resto na ordem da rota (mais novo primeiro). */
function ordenarParaRevisao(lista: PropostaResumo[]): PropostaResumo[] {
  return [...lista.filter(aguardaRevisao), ...lista.filter((p) => !aguardaRevisao(p))];
}

export function ProposalsClient({ podeCriar }: { podeCriar: boolean }) {
  const t = useT();
  const statusLabels: Record<ProposalStatus, string> = {
    rascunho: t("Draft"),
    enviando: t("Sending"),
    enviada: t("Sent"),
    aceita: t("Accepted"),
    recusada: t("Declined"),
    vencida: t("Expired"),
    cancelada: t("Canceled"),
    substituida: t("Superseded"),
  };
  const [propostas, setPropostas] = useState<PropostaResumo[]>([]);
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState(false);
  const [tentativa, setTentativa] = useState(0);

  useEffect(() => {
    const controller = new AbortController();

    apiClient
      .get<ApiSuccess<PropostaResumo[]>>("/api/v1/proposals", {
        signal: controller.signal,
      })
      .then((res) => {
        if (!controller.signal.aborted) setPropostas(ordenarParaRevisao(res.data));
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        setErro(true);
        showApiError(error);
      })
      .finally(() => {
        if (!controller.signal.aborted) setCarregando(false);
      });

    return () => controller.abort();
  }, [tentativa]);

  return (
    <div className="mx-auto w-full max-w-5xl space-y-4 md:p-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold">{t("Proposals")}</h1>
        {podeCriar ? (
          <Button asChild>
            <Link href="/app/proposals/novo">{t("New proposal")}</Link>
          </Button>
        ) : null}
      </header>

      {carregando ? (
        <p role="status" className="text-sm text-muted-foreground">
          {t("Loading…")}
        </p>
      ) : erro ? (
        <div role="alert" className="space-y-3 rounded-lg border p-4">
          <p className="text-sm">{t("Could not list proposals.")}</p>
          <Button
            variant="outline"
            onClick={() => {
              setErro(false);
              setCarregando(true);
              setTentativa((atual) => atual + 1);
            }}
          >
            {t("Try again")}
          </Button>
        </div>
      ) : propostas.length === 0 ? (
        <p className="rounded-lg border border-dashed p-8 text-center text-sm text-muted-foreground">
          {t("No proposals registered yet.")}
        </p>
      ) : (
        <div className="overflow-x-auto rounded-lg border">
          <table className="w-full text-sm max-md:block">
            <thead className="max-md:hidden">
              <tr className="border-b text-left">
                <th scope="col" className="p-3">{t("Number")}</th>
                <th scope="col" className="p-3">{t("Title")}</th>
                <th scope="col" className="p-3">{t("Status")}</th>
                <th scope="col" className="p-3 text-right">{t("Value")}</th>
              </tr>
            </thead>
            <tbody className="divide-y max-md:block">
              {propostas.map((p) => (
                <tr
                  key={p.id}
                  className="max-md:flex max-md:flex-wrap max-md:items-center max-md:gap-x-3 max-md:px-3 max-md:py-2"
                >
                  <td className="whitespace-nowrap p-3 max-md:p-0 max-md:text-xs">
                    {p.numero !== null && p.ano !== null
                      ? `${String(p.numero).padStart(4, "0")}/${p.ano} v${p.versao}`
                      : t("Draft")}
                  </td>
                  <td className="p-3 max-md:order-first max-md:basis-full max-md:p-0">
                    <Link
                      href={`/app/proposals/${p.id}`}
                      className="underline underline-offset-4 max-md:flex max-md:min-h-11 max-md:items-center"
                    >
                      {p.titulo}
                    </Link>
                  </td>
                  <td className="p-3 max-md:p-0 max-md:text-xs">
                    {aguardaRevisao(p) ? (
                      <span className="rounded-md bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-900">
                        {t("Awaiting review")}
                      </span>
                    ) : (
                      statusLabels[p.status]
                    )}
                  </td>
                  <td className="whitespace-nowrap p-3 text-right tabular-nums max-md:p-0 max-md:text-xs">
                    {formatCents(p.total_cents, p.moeda)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
