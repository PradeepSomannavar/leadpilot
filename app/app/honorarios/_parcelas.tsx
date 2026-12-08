"use client";
/** Fee agreement installments — the payment schedule. */
import { useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { useActiveOrgCurrency } from "@/hooks/auth/AuthProvider";
import { Button } from "@/components/ui/button";
import { showApiError } from "@/components/feedback/ApiErrorToast";
import { useT } from "@/hooks/i18n/useT";
import { useLanguageTag } from "@/hooks/i18n/useLocaleDeData";
import { apiClient } from "@/lib/api/client";
import { DEFAULT_CURRENCY, formatCents, parseCurrencyToCents } from "@/lib/money";
import { randomId } from "@/lib/random-id";

type Parcela = {
  id: string;
  contrato_id: string;
  numero: number;
  vencimento: string;
  valor_cents: number;
  /** The installment's own currency (#3379): the organization's currency when it was created. */
  currency: string;
  financial_entry_id: string | null;
  status: "pendente" | "pago";
};

type Conta = { id: string; name: string };

export function Installments({
  contratoId: agreementId,
  podeGerenciar: canManage,
}: {
  contratoId: string;
  podeGerenciar: boolean;
}) {
  const t = useT();
  const languageTag = useLanguageTag();
  const qc = useQueryClient();
  const [accountId, setAccountId] = useState("");

  const installments = useQuery({
    queryKey: ["honorarios", "parcelas", agreementId],
    queryFn: async () =>
      (
        await apiClient.get<{ data: Parcela[] }>(
          `/api/v1/honorarios/contratos/${agreementId}/parcelas`,
        )
      ).data,
  });

  const accounts = useQuery({
    queryKey: ["financeiro", "catalogo", "contas"],
    queryFn: async () => (await apiClient.get<{ data: Conta[] }>("/api/v1/financeiro/catalogo/contas")).data,
    enabled: canManage,
  });

  const reload = () =>
    qc.invalidateQueries({ queryKey: ["honorarios", "parcelas", agreementId] });

  const create = useMutation({
    mutationFn: (body: Record<string, unknown>) =>
      apiClient.post(`/api/v1/honorarios/contratos/${agreementId}/parcelas`, body),
    onSuccess: reload,
    onError: showApiError,
  });

  // One key per (installment, account) until payment finishes:
  const paymentKeys = useRef(new Map<string, string>());
  const paymentKey = (id: string) => {
    const target = `${id}:${accountId}`;
    let key = paymentKeys.current.get(target);
    if (!key) {
      key = randomId();
      paymentKeys.current.set(target, key);
    }
    return key;
  };

  const pay = useMutation({
    mutationFn: (id: string) =>
      apiClient.post(
        `/api/v1/honorarios/parcelas/${id}/pagar`,
        { account_id: accountId },
        { idempotencyKey: paymentKey(id) },
      ),
    onSuccess: (_response, id) => {
      paymentKeys.current.delete(`${id}:${accountId}`);
      return reload();
    },
    onError: showApiError,
  });

  const list = installments.data ?? [];
  const nextNumber = list.reduce((max, p) => Math.max(max, p.numero), 0) + 1;

  return (
    <section className="rounded-md border border-border p-3">
      <h2 className="mb-2 text-sm font-semibold">{t("Installments")}</h2>

      {canManage ? (
        <InstallmentForm
          proximoNumero={nextNumber}
          criando={create.isPending}
          onCriar={(body) => create.mutate(body)}
        />
      ) : null}

      {canManage ? (
        <label className="mb-2 flex flex-col gap-1 text-xs text-text-muted">
          {t("Account to receive the payment")}
          <select
            value={accountId}
            data-testid="parcela-conta"
            onChange={(e) => setAccountId(e.target.value)}
            className="w-64 rounded-md border border-border bg-surface-elevated p-2 text-sm text-text"
          >
            <option value="">{t("Choose")}</option>
            {(accounts.data ?? []).map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
      ) : null}

      {list.length === 0 ? (
        <p className="text-sm text-text-muted">{t("No installments yet.")}</p>
      ) : (
        <table className="w-full text-sm">
          <tbody>
            {list.map((p) => (
              <tr key={p.id} className="border-b border-border/60" data-testid={`parcela-${p.id}`}>
                <td className="py-1 text-text-muted">#{p.numero}</td>
                <td className="py-1">{new Date(p.vencimento).toLocaleDateString(languageTag)}</td>
                <td className="py-1 text-right tabular-nums">
                  {formatCents(p.valor_cents, p.currency)}
                </td>
                <td className="py-1 text-right text-xs text-text-muted">
                  {p.status === "pago" ? t("paid") : t("pending")}
                </td>
                <td className="w-24 py-1 text-right">
                  {canManage && p.status === "pendente" ? (
                    <button
                      type="button"
                      disabled={!accountId || pay.isPending}
                      onClick={() => pay.mutate(p.id)}
                      className="text-xs text-accent disabled:opacity-50"
                      data-testid={`pagar-parcela-${p.id}`}
                    >
                      {t("Pay")}
                    </button>
                  ) : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}

function InstallmentForm({
  proximoNumero: nextNumber,
  criando: creating,
  onCriar: onCreate,
}: {
  proximoNumero: number;
  criando: boolean;
  onCriar: (body: Record<string, unknown>) => void;
}) {
  const t = useT();
  const [number, setNumber] = useState(String(nextNumber));
  const [dueDate, setDueDate] = useState("");
  const [amount, setAmount] = useState("");

  // The organization's currency governs the entered amount (#3367): in dollars, `1,300`
  // is one thousand three hundred.
  const currency = useActiveOrgCurrency() ?? DEFAULT_CURRENCY;
  const cents = parseCurrencyToCents(amount, currency);
  const canSubmit = !creating && Number(number) > 0 && dueDate !== "" && cents !== null;

  return (
    <form
      className="mb-3 flex flex-wrap items-end gap-2 border-b border-border pb-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (!canSubmit) return;
        onCreate({ numero: Number(number), vencimento: dueDate, valor_cents: cents });
        setNumber(String(nextNumber + 1));
        setDueDate("");
        setAmount("");
      }}
    >
      <label className="flex flex-col gap-1 text-xs text-text-muted">
        {t("Number")}
        <input
          value={number}
          type="number"
          min={1}
          data-testid="parcela-numero"
          onChange={(e) => setNumber(e.target.value)}
          className="w-16 rounded-md border border-border bg-surface-elevated p-2 text-sm text-text"
        />
      </label>

      <label className="flex flex-col gap-1 text-xs text-text-muted">
        {t("Due date")}
        <input
          type="date"
          value={dueDate}
          data-testid="parcela-vencimento"
          onChange={(e) => setDueDate(e.target.value)}
          className="rounded-md border border-border bg-surface-elevated p-2 text-sm text-text"
        />
      </label>

      <label className="flex flex-col gap-1 text-xs text-text-muted">
        {t("Value")}
        <input
          value={amount}
          inputMode="decimal"
          placeholder="0,00"
          data-testid="parcela-valor"
          onChange={(e) => setAmount(e.target.value)}
          className="w-28 rounded-md border border-border bg-surface-elevated p-2 text-sm text-text"
        />
      </label>

      <Button type="submit" disabled={!canSubmit} data-testid="criar-parcela">
        {t("Add installment")}
      </Button>
    </form>
  );
}
