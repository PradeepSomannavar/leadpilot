"use client";
/** Fee agreements — the case's billing model. */
import { useState } from "react";
import { useQuery, useQueryClient, useMutation } from "@tanstack/react-query";

import { Button } from "@/components/ui/button";
import { showApiError } from "@/components/feedback/ApiErrorToast";
import { useT } from "@/hooks/i18n/useT";
import { useLanguageTag } from "@/hooks/i18n/useLocaleDeData";
import { apiClient } from "@/lib/api/client";
import { ApiError } from "@/lib/api/types";
import { formatCents } from "@/lib/money";

import { Installments } from "./_parcelas";

type BillingModel = "fixo" | "exito" | "misto";

export type Contract = {
  id: string;
  lead_id: string | null;
  modelo: BillingModel;
  valor_fixo_cents: number | null;
  percentual_exito: number | null;
  repasse_advogado_pct: number | null;
  created_at: string;
};

function modelLabel(model: BillingModel, t: (s: string) => string): string {
  if (model === "fixo") return t("Flat");
  if (model === "exito") return t("Contingency");
  return t("Mixed");
}

function amountSummary(c: Contract, t: (s: string) => string): string {
  const parts: string[] = [];
  if (c.valor_fixo_cents != null) parts.push(formatCents(c.valor_fixo_cents, "BRL"));
  if (c.percentual_exito != null) parts.push(`${c.percentual_exito}% ${t("contingency")}`);
  return parts.join(" + ") || "—";
}

export function Fees({ podeGerenciar: canManage }: { podeGerenciar: boolean }) {
  const t = useT();
  const languageTag = useLanguageTag();
  const qc = useQueryClient();
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const agreements = useQuery({
    queryKey: ["honorarios", "contratos"],
    queryFn: async () => (await apiClient.get<{ data: Contract[] }>("/api/v1/honorarios/contratos")).data,
    retry: false,
  });

  const create = useMutation({
    mutationFn: (body: Record<string, unknown>) =>
      apiClient.post<{ data: Contract }>("/api/v1/honorarios/contratos", body),
    onSuccess: (res) => {
      void qc.invalidateQueries({ queryKey: ["honorarios", "contratos"] });
      setSelectedId(res.data.id);
    },
    onError: showApiError,
  });

  const notInstalled =
    agreements.error instanceof ApiError && agreements.error.code === "module_not_installed";

  if (notInstalled) {
    return (
      <p className="rounded-md border border-border p-3 text-sm text-text-muted" role="status">
        {(agreements.error as ApiError).message}
      </p>
    );
  }

  if (agreements.isError) {
    return (
      <p className="text-sm text-danger">{t("Could not load the contracts.")}</p>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      {canManage ? (
        <AgreementForm
          criando={create.isPending}
          onCriar={(body) => create.mutate(body)}
        />
      ) : null}

      <section className="rounded-md border border-border p-3">
        <h2 className="mb-2 text-sm font-semibold">{t("Contracts")}</h2>
        {(agreements.data ?? []).length === 0 ? (
          <p className="text-sm text-text-muted">{t("No contracts yet.")}</p>
        ) : (
          <table className="w-full text-sm">
            <tbody>
              {(agreements.data ?? []).map((c) => (
                <tr
                  key={c.id}
                  className={`cursor-pointer border-b border-border/60 ${
                    selectedId === c.id ? "bg-surface-elevated" : ""
                  }`}
                  onClick={() => setSelectedId(c.id)}
                  data-testid={`contrato-${c.id}`}
                >
                  <td className="py-2">{modelLabel(c.modelo, t)}</td>
                  <td className="py-2 tabular-nums">{amountSummary(c, t)}</td>
                  <td className="py-2 text-right text-xs text-text-muted">
                    {new Date(c.created_at).toLocaleDateString(languageTag)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      {selectedId ? <Installments contratoId={selectedId} podeGerenciar={canManage} /> : null}
    </div>
  );
}

function AgreementForm({
  criando: creating,
  onCriar: onCreate,
}: {
  criando: boolean;
  onCriar: (body: Record<string, unknown>) => void;
}) {
  const t = useT();
  const [leadId, setLeadId] = useState("");
  const [model, setModel] = useState<BillingModel>("fixo");
  const [fixedAmount, setFixedAmount] = useState("");
  const [percentage, setPercentage] = useState("");
  const [lawyerShare, setLawyerShare] = useState("");

  const needsFixedAmount = model === "fixo" || model === "misto";
  const needsContingency = model === "exito" || model === "misto";
  const fixedAmountCents = fixedAmount ? Math.round(Number(fixedAmount.replace(",", ".")) * 100) : null;
  const contingencyPercentage = percentage ? Number(percentage.replace(",", ".")) : null;

  const canSubmit =
    !creating &&
    (!needsFixedAmount || (fixedAmountCents !== null && fixedAmountCents > 0)) &&
    (!needsContingency || (contingencyPercentage !== null && contingencyPercentage > 0));

  return (
    <form
      className="flex flex-wrap items-end gap-2 rounded-md border border-border p-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (!canSubmit) return;
        onCreate({
          lead_id: leadId.trim() || null,
          modelo: model,
          valor_fixo_cents: needsFixedAmount ? fixedAmountCents : null,
          percentual_exito: needsContingency ? contingencyPercentage : null,
          repasse_advogado_pct: lawyerShare ? Number(lawyerShare.replace(",", ".")) : null,
        });
        setLeadId("");
        setFixedAmount("");
        setPercentage("");
        setLawyerShare("");
      }}
    >
      <label className="flex flex-col gap-1 text-xs text-text-muted">
        {t("Model")}
        <select
          value={model}
          data-testid="contrato-modelo"
          onChange={(e) => setModel(e.target.value as BillingModel)}
          className="rounded-md border border-border bg-surface-elevated p-2 text-sm text-text"
        >
          <option value="fixo">{t("Flat")}</option>
          <option value="exito">{t("Contingency")}</option>
          <option value="misto">{t("Mixed")}</option>
        </select>
      </label>

      {needsFixedAmount ? (
        <label className="flex flex-col gap-1 text-xs text-text-muted">
          {t("Flat amount")}
          <input
            value={fixedAmount}
            inputMode="decimal"
            placeholder="0,00"
            data-testid="contrato-valor-fixo"
            onChange={(e) => setFixedAmount(e.target.value)}
            className="w-28 rounded-md border border-border bg-surface-elevated p-2 text-sm text-text"
          />
        </label>
      ) : null}

      {needsContingency ? (
        <label className="flex flex-col gap-1 text-xs text-text-muted">
          {t("% contingency")}
          <input
            value={percentage}
            inputMode="decimal"
            placeholder="10"
            data-testid="contrato-percentual-exito"
            onChange={(e) => setPercentage(e.target.value)}
            className="w-20 rounded-md border border-border bg-surface-elevated p-2 text-sm text-text"
          />
        </label>
      ) : null}

      <label className="flex flex-col gap-1 text-xs text-text-muted">
        {t("Payout to the lawyer (%)")}
        <input
          value={lawyerShare}
          inputMode="decimal"
          placeholder={t("optional")}
          data-testid="contrato-repasse"
          onChange={(e) => setLawyerShare(e.target.value)}
          className="w-24 rounded-md border border-border bg-surface-elevated p-2 text-sm text-text"
        />
      </label>

      <label className="flex flex-col gap-1 text-xs text-text-muted">
        {t("Lead ID (optional)")}
        <input
          value={leadId}
          placeholder={t("paste the lead ID")}
          data-testid="contrato-lead-id"
          onChange={(e) => setLeadId(e.target.value)}
          className="w-48 rounded-md border border-border bg-surface-elevated p-2 text-sm text-text"
        />
      </label>

      <Button type="submit" disabled={!canSubmit} data-testid="criar-contrato">
        {t("Create contract")}
      </Button>
    </form>
  );
}
