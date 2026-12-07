"use client";
/** The counter. */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { showApiError } from "@/components/feedback/ApiErrorToast";
import { Button } from "@/components/ui/button";
import { useT } from "@/hooks/i18n/useT";
import { apiClient } from "@/lib/api/client";
import { formatCents, parseCurrencyToCents } from "@/lib/money";

import { CustomerServiceWithoutOrderTickets, type PendingOrder } from "./_pendentes";

type Item = {
  id: string;
  description: string;
  quantity: number;
  unit_price_cents: number;
  discount_cents: number;
  total_cents: number;
  commission_percent: number;
  attendant_user_id: string | null;
  event_type_id: string | null;
};

type Tab = {
  id: string;
  number: number;
  status: "open" | "finalized" | "cancelled";
  contact_id: string | null;
  discount_cents: number;
  total_cents: number;
  currency: string;
  notes: string | null;
  finalized_at: string | null;
  reversed_at: string | null;
  sale_items?: Item[];
};

type PaymentMethod = { id: string; name: string; account_id: string | null };
type ServiceType = { id: string; name: string; default_price_cents: number | null };

const STATUS_LABEL: Record<Tab["status"], string> = {
  open: "Open",
  finalized: "Finalized",
  cancelled: "Canceled",
};

export function OrderTickets({
  podeLancar: canPost,
  podeEstornar: canReverse,
  moedaDaOrg: orgCurrency,
}: {
  podeLancar: boolean;
  podeEstornar: boolean;
/** The organization's currency (#1531) — passed to pending appointments, which have no other. */
  moedaDaOrg: string;
}) {
  const t = useT();
  const qc = useQueryClient();
  const [openTabId, setOpenTabId] = useState<string | null>(null);

  const list = useQuery({
    queryKey: ["comandas"],
    queryFn: async () => (await apiClient.get<{ data: Tab[] }>("/api/v1/financeiro/comandas")).data,
  });

  const detail = useQuery({
    queryKey: ["comandas", openTabId],
    enabled: Boolean(openTabId),
    queryFn: async () =>
      (await apiClient.get<{ data: Tab }>(`/api/v1/financeiro/comandas/${openTabId}`)).data,
  });

  const paymentMethods = useQuery({
    queryKey: ["financeiro", "catalogo", "formas_de_pagamento"],
    queryFn: async () =>
      (await apiClient.get<{ data: PaymentMethod[] }>("/api/v1/financeiro/catalogo/formas_de_pagamento"))
        .data,
  });

  const serviceTypes = useQuery({
    queryKey: ["agenda", "tipos"],
    queryFn: async () => (await apiClient.get<{ data: ServiceType[] }>("/api/v1/agenda/tipos")).data,
  });

  const reload = () => {
    void qc.invalidateQueries({ queryKey: ["comandas"] });
  // The pending list shrinks with each tab opened from an
  // appointment.
    void qc.invalidateQueries({ queryKey: ["comandas", "pendentes"] });
  // Closing awards the loyalty point. Without invalidation, the balance beside the
  // tab number would keep showing the balance from before the sale.
    void qc.invalidateQueries({ queryKey: ["fidelidade"] });
  };

  const openTab = useMutation({
    mutationFn: () => apiClient.post<{ data: Tab }>("/api/v1/financeiro/comandas", {}),
    onSuccess: (r) => {
      setOpenTabId(r.data.id);
      reload();
    },
    onError: showApiError,
  });

  const addItem = useMutation({
    mutationFn: (body: Record<string, unknown>) =>
      apiClient.post(`/api/v1/financeiro/comandas/${openTabId}/itens`, body),
    onSuccess: reload,
    onError: showApiError,
  });

  const removeItem = useMutation({
    mutationFn: (itemId: string) =>
      apiClient.delete(`/api/v1/financeiro/comandas/${openTabId}/itens/${itemId}`),
    onSuccess: reload,
    onError: showApiError,
  });

  const update = useMutation({
    mutationFn: (body: Record<string, unknown>) =>
      apiClient.patch(`/api/v1/financeiro/comandas/${openTabId}`, body),
    onSuccess: reload,
    onError: showApiError,
  });

  const finalize = useMutation({
    mutationFn: (body: Record<string, unknown>) =>
      apiClient.post(`/api/v1/financeiro/comandas/${openTabId}/finalizar`, body),
    onSuccess: reload,
    onError: showApiError,
  });

  const reverse = useMutation({
    mutationFn: (body: Record<string, unknown>) =>
      apiClient.post(`/api/v1/financeiro/comandas/${openTabId}/estornar`, body),
    onSuccess: reload,
    onError: showApiError,
  });

  const pendingAppointments = useQuery({
    queryKey: ["comandas", "pendentes"],
    enabled: canPost,
    queryFn: async () =>
      (await apiClient.get<{ data: PendingOrder[] }>("/api/v1/financeiro/comandas/pendentes")).data,
  });

  const billBatch = useMutation({
    mutationFn: (body: { appointment_ids: string[]; payment_method_id: string }) =>
      apiClient.post("/api/v1/financeiro/comandas/faturar-lote", body),
    onSuccess: reload,
    onError: showApiError,
  });

  const tab = detail.data ?? null;
  const currency = tab?.currency ?? "BRL";

  // The customer's points balance, beside their tab. Without this, the person
  // at the counter would have to open the record on another screen to see whether the reward already …
  const loyalty = useQuery({
    queryKey: ["fidelidade", tab?.contact_id],
    enabled: Boolean(tab?.contact_id),
    queryFn: async () =>
      (
        await apiClient.get<{ data: { saldo: number } }>(
          `/api/v1/financeiro/fidelidade?contact_id=${tab?.contact_id}`,
        )
      ).data,
  });

  return (
    <div className="grid min-h-0 flex-1 gap-4 lg:grid-cols-[320px_1fr]">
      <section className="flex min-h-0 flex-col gap-2">
        {canPost ? (
          <Button onClick={() => openTab.mutate()} disabled={openTab.isPending}>
            {t("New service order")}
          </Button>
        ) : null}

        <ul className="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto" data-testid="lista-de-comandas">
          {(list.data ?? []).map((c) => (
            <li key={c.id}>
              <button
                type="button"
                onClick={() => setOpenTabId(c.id)}
                data-testid={`comanda-${c.number}`}
                className={`flex w-full items-center justify-between rounded-md border p-2 text-left text-sm ${
                  openTabId === c.id ? "border-accent bg-surface-elevated" : "border-border"
                }`}
              >
                <span>
                  <span className="font-medium">#{c.number}</span>{" "}
                  <span className="text-xs text-text-muted">{t(STATUS_LABEL[c.status])}</span>
                </span>
                <span className="tabular-nums">{formatCents(c.total_cents, c.currency)}</span>
              </button>
            </li>
          ))}
          {list.data?.length === 0 ? (
            <li className="p-2 text-sm text-text-muted">{t("No service orders yet.")}</li>
          ) : null}
        </ul>

        <CustomerServiceWithoutOrderTickets
          pendentes={pendingAppointments.data ?? []}
          formas={paymentMethods.data ?? []}
          moeda={orgCurrency}
          podeLancar={canPost}
          pendenteDeEnvio={billBatch.isPending}
          onFaturar={(body) => billBatch.mutate(body)}
        />
      </section>

      <section className="min-h-0 overflow-y-auto rounded-md border border-border p-3">
        {!tab ? (
          <p className="text-sm text-text-muted">{t("Choose a service order on the left.")}</p>
        ) : (
          <div className="flex flex-col gap-4">
            <header className="flex items-baseline justify-between">
              <h2 className="text-lg font-semibold">
                {t("Service order")} #{tab.number}
              </h2>
              <span className="text-sm text-text-muted">
                {tab.contact_id && loyalty.data ? (
                  <span className="mr-2" data-testid="saldo-de-fidelidade">
                    {loyalty.data.saldo} {t("point(s)")}
                  </span>
                ) : null}
                {t(STATUS_LABEL[tab.status])}
                {tab.reversed_at ? ` · ${t("reversed")}` : ""}
              </span>
            </header>

            <table className="w-full text-sm">
              <tbody>
                {(tab.sale_items ?? []).map((i) => (
                  <tr key={i.id} className="border-b border-border/60">
                    <td className="py-1">
                      {i.description}
                      {i.quantity > 1 ? ` ×${i.quantity}` : ""}
                      {i.commission_percent > 0 ? (
                        <span className="ml-2 text-xs text-text-muted">
                          {t("commission")} {i.commission_percent}%
                        </span>
                      ) : null}
                    </td>
                    <td className="py-1 text-right tabular-nums">
                      {formatCents(i.total_cents, currency)}
                    </td>
                    <td className="w-8 text-right">
                      {tab.status === "open" && canPost ? (
                        <button
                          type="button"
                          aria-label={t("Remove item")}
                          onClick={() => removeItem.mutate(i.id)}
                          className="text-text-muted hover:text-text"
                        >
                          ×
                        </button>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <td className="pt-2 font-medium">{t("Total")}</td>
                  <td className="pt-2 text-right font-medium tabular-nums" data-testid="total-da-comanda">
                    {formatCents(tab.total_cents, currency)}
                  </td>
                  <td />
                </tr>
              </tfoot>
            </table>

            {tab.status === "open" && canPost ? (
              <ItemForm
                tipos={serviceTypes.data ?? []}
  // The entered price follows the open TAB's currency, the same one
  // the screen uses to display the total beside it (#3367).
                moeda={currency}
                onIncluir={(body) => addItem.mutate(body)}
                pendente={addItem.isPending}
              />
            ) : null}

            {tab.status === "open" && canPost ? (
              <Closing
                formas={paymentMethods.data ?? []}
                onFinalizar={(body) => finalize.mutate(body)}
                onCancelar={() => update.mutate({ cancel: true })}
                pendente={finalize.isPending}
                temContato={Boolean(tab.contact_id)}
              />
            ) : null}

            {tab.status === "finalized" && !tab.reversed_at && canReverse ? (
              <Reversal onEstornar={(reason) => reverse.mutate({ reason })} pendente={reverse.isPending} />
            ) : null}
          </div>
        )}
      </section>
    </div>
  );
}

function ItemForm({
  tipos: serviceTypes,
  moeda: currency,
  onIncluir: onAdd,
  pendente: pending,
}: {
  tipos: ServiceType[];
/** The currency in which the price is entered (#3367) — the open tab's currency. */
  moeda: string;
  onIncluir: (body: Record<string, unknown>) => void;
  pendente: boolean;
}) {
  const t = useT();
  const [description, setDescription] = useState("");
  const [price, setPrice] = useState("");
  const [serviceTypeId, setServiceTypeId] = useState("");

  // The price is entered in the tab's currency and converted HERE. `parseReaisToCents`
  // reads the separator according to that currency (#3367) and returns null for anything that is not …
  const cents = parseCurrencyToCents(price, currency);
  const canAdd = description.trim().length > 0 && cents !== null && !pending;

  return (
    <form
      className="flex flex-wrap items-end gap-2 border-t border-border pt-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (!canAdd) return;
        onAdd({
          description: description.trim(),
          unit_price_cents: cents,
          event_type_id: serviceTypeId || null,
          quantity: 1,
        });
        setDescription("");
        setPrice("");
        setServiceTypeId("");
      }}
    >
      <label className="flex flex-col gap-1 text-xs text-text-muted">
        {t("Service")}
        <select
          value={serviceTypeId}
          data-testid="item-servico"
          onChange={(e) => {
            setServiceTypeId(e.target.value);
  // The description follows the selected service and remains editable:
            const selected = serviceTypes.find((x) => x.id === e.target.value);
            if (selected?.name) setDescription(selected.name);
    // The default price is a SEED, so it only fills in when present and
    // does not overwrite anything someone has already entered:
            if (selected?.default_price_cents != null && price.trim() === "") {
              setPrice((selected.default_price_cents / 100).toFixed(2));
            }
          }}
          className="rounded-md border border-border bg-surface-elevated p-2 text-sm text-text"
        >
          <option value="">{t("One-off")}</option>
          {serviceTypes.map((x) => (
            <option key={x.id} value={x.id}>
              {x.name}
            </option>
          ))}
        </select>
      </label>

      <label className="flex flex-col gap-1 text-xs text-text-muted">
        {t("Description")}
        <input
          value={description}
          data-testid="item-descricao"
          onChange={(e) => setDescription(e.target.value)}
          className="rounded-md border border-border bg-surface-elevated p-2 text-sm text-text"
        />
      </label>

      <label className="flex flex-col gap-1 text-xs text-text-muted">
        {t("Value")}
        <input
          value={price}
          inputMode="decimal"
          placeholder="0,00"
          data-testid="item-valor"
          onChange={(e) => setPrice(e.target.value)}
          className="w-28 rounded-md border border-border bg-surface-elevated p-2 text-sm text-text"
        />
      </label>

      <Button type="submit" disabled={!canAdd} data-testid="incluir-item">
        {t("Add")}
      </Button>
    </form>
  );
}

function Closing({
  formas: paymentMethods,
  onFinalizar: onFinalize,
  onCancelar: onCancel,
  pendente: pending,
  temContato: hasContact,
}: {
  formas: PaymentMethod[];
  onFinalizar: (body: Record<string, unknown>) => void;
  onCancelar: () => void;
  pendente: boolean;
  temContato: boolean;
}) {
  const t = useT();
  const [paymentMethodId, setPaymentMethodId] = useState("");
  const [points, setPoints] = useState("");
  const selected = paymentMethods.find((f) => f.id === paymentMethodId);

  // The loyalty point only exists when the tab has a customer: `loyalty_ledger`
  // requires `contact_id`, and offering the field on a standalone tab would be a control …
  const pointsNumber = Number(points);
  const validPoints = points === "" || (Number.isInteger(pointsNumber) && pointsNumber >= 0);

  return (
    <div className="flex flex-wrap items-end gap-2 border-t border-border pt-3">
      <label className="flex flex-col gap-1 text-xs text-text-muted">
        {t("Payment method")}
        <select
          value={paymentMethodId}
          data-testid="forma-de-pagamento"
          onChange={(e) => setPaymentMethodId(e.target.value)}
          className="rounded-md border border-border bg-surface-elevated p-2 text-sm text-text"
        >
          <option value="">{t("Choose")}</option>
          {paymentMethods.map((f) => (
            <option key={f.id} value={f.id}>
              {f.name}
            </option>
          ))}
        </select>
      </label>

      {hasContact ? (
        <label className="flex flex-col gap-1 text-xs text-text-muted">
          {t("Loyalty points")}
          <input
            value={points}
            inputMode="numeric"
            placeholder="0"
            data-testid="pontos-de-fidelidade"
            onChange={(e) => setPoints(e.target.value)}
            className="w-24 rounded-md border border-border bg-surface-elevated p-2 text-sm text-text"
          />
        </label>
      ) : null}

      <Button
        onClick={() =>
          onFinalize({
            payment_method_id: paymentMethodId,
            loyalty_points: hasContact && points !== "" ? pointsNumber : 0,
          })
        }
        disabled={!paymentMethodId || pending || !validPoints}
        data-testid="finalizar-comanda"
      >
        {t("Finalize")}
      </Button>

      <Button variant="ghost" onClick={onCancel} data-testid="cancelar-comanda">
        {t("Cancel service order")}
      </Button>

      {/*
        The warning BEFORE the error. A method without an account makes closing fail with
        `forma_sem_conta`, which the person at the counter would discover with the customer
        in front of them. Here they see it before trying, and the text says where to fix it.
      */}
      {selected && !selected.account_id ? (
        <p className="w-full text-xs text-danger" data-testid="aviso-forma-sem-conta">
          {t(
            "This payment method doesn't have a destination account yet. Set it in Settings › Finance.",
          )}
        </p>
      ) : null}
    </div>
  );
}

function Reversal({
  onEstornar: onReverse,
  pendente: pending,
}: {
  onEstornar: (reason: string) => void;
  pendente: boolean;
}) {
  const t = useT();
  const [reason, setReason] = useState("");

  return (
    <form
      className="flex flex-wrap items-end gap-2 border-t border-border pt-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (reason.trim().length < 3) return;
        onReverse(reason.trim());
        setReason("");
      }}
    >
      <label className="flex flex-1 flex-col gap-1 text-xs text-text-muted">
        {/*
          The reason is required by the route, and the label explains why: a reversal without
          a reason is a cash discrepancy no one can explain three months later.
        */}
        {t("Reason for the reversal")}
        <input
          value={reason}
          data-testid="motivo-do-estorno"
          onChange={(e) => setReason(e.target.value)}
          className="rounded-md border border-border bg-surface-elevated p-2 text-sm text-text"
        />
      </label>
      <Button
        type="submit"
        variant="destructive"
        disabled={reason.trim().length < 3 || pending}
        data-testid="estornar-comanda"
      >
        {t("Reverse")}
      </Button>
    </form>
  );
}
