"use client";
/** APPOINTMENTS THAT TOOK PLACE WITHOUT A TAB. */
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { useT } from "@/hooks/i18n/useT";
import { formatCents, formatSumByCurrency, sumByCurrency } from "@/lib/money";

export type PendingOrder = {
  appointment_id: string;
  title: string;
  starts_at: string;
  contact_id: string | null;
  service_name: string | null;
  suggested_price_cents: number | null;
  /** The suggested price's currency (#1531). */
  currency?: string | null;
};

export type PaymentMethod = { id: string; name: string; account_id: string | null };

export function CustomerServiceWithoutOrderTickets({
  pendentes: pendingAppointments,
  formas: paymentMethods,
  moeda: currency,
  podeLancar: canPost,
  pendenteDeEnvio: sending,
  onFaturar: onBill,
}: {
  pendentes: PendingOrder[];
  formas: PaymentMethod[];
  /**
   * The organization's currency (#1531): used for EVERY current suggested price
   * (`calendar_event_types` has no currency column — 0358) and the rule for …
   */
  moeda: string;
  podeLancar: boolean;
  pendenteDeEnvio: boolean;
  onFaturar: (body: { appointment_ids: string[]; payment_method_id: string }) => void;
}) {
  const t = useT();
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [paymentMethodId, setPaymentMethodId] = useState("");

  if (pendingAppointments.length === 0) return null;

  const toggle = (id: string) => {
    setSelectedIds((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const billable = pendingAppointments.filter((p) => p.suggested_price_cents !== null);
  const selectedWithPrice = pendingAppointments.filter(
    (p) => selectedIds.has(p.appointment_id) && p.suggested_price_cents !== null,
  );
  // SUM BY CURRENCY (#1531): R$ 5.000,00 plus 5.000,00 € is not 10.000 of
  // anything.
  const total = sumByCurrency(
    selectedWithPrice,
    (p) => p.suggested_price_cents,
    (p) => p.currency ?? currency,
  );

  const selected = paymentMethods.find((f) => f.id === paymentMethodId);

  return (
    <section className="rounded-md border border-border p-3">
      <h2 className="mb-1 text-sm font-semibold">{t("Appointments without a service order")}</h2>
      <p className="mb-2 text-xs text-text-muted">
        {t("They've already happened and haven't been billed. Mark what you want to charge for.")}
      </p>

      <ul className="mb-3 space-y-1">
        {pendingAppointments.map((p) => {
          const withoutPrice = p.suggested_price_cents === null;
          return (
            <li key={p.appointment_id} className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={selectedIds.has(p.appointment_id)}
                disabled={withoutPrice || !canPost}
                onChange={() => toggle(p.appointment_id)}
                data-testid={`pendente-${p.appointment_id}`}
                className="size-4 rounded-sm border-border accent-accent disabled:opacity-40"
              />
              <span className="flex-1">
                {p.service_name ?? p.title}
                <span className="ml-2 text-xs text-text-muted">
                  {new Date(p.starts_at).toLocaleDateString()}
                </span>
              </span>
              <span className="tabular-nums">
                {withoutPrice ? (
                  <span className="text-xs text-danger">{t("no price set on the service")}</span>
                ) : (
                  formatCents(p.suggested_price_cents ?? 0, p.currency ?? currency)
                )}
              </span>
            </li>
          );
        })}
      </ul>

      {canPost && billable.length > 0 ? (
        <div className="flex flex-wrap items-end gap-2 border-t border-border pt-3">
          <select
            aria-label={t("Payment method")}
            value={paymentMethodId}
            data-testid="forma-do-lote"
            onChange={(e) => setPaymentMethodId(e.target.value)}
            className="rounded-md border border-border bg-surface-elevated p-2 text-sm text-text"
          >
            <option value="">{t("Payment method")}</option>
            {paymentMethods.map((f) => (
              <option key={f.id} value={f.id}>
                {f.name}
              </option>
            ))}
          </select>

          <Button
            disabled={selectedIds.size === 0 || !paymentMethodId || sending}
            data-testid="faturar-lote"
            onClick={() =>
              onBill({
                appointment_ids: [...selectedIds],
                payment_method_id: paymentMethodId,
              })
            }
          >
            {t("Bill")}{" "}
            {total.size > 0
              ? `(${formatSumByCurrency(total, formatCents, { primeira: currency })})`
              : ""}
          </Button>

          {/*
            The same warning as standalone closing, for the same reason — but here
            it prevents an error multiplied by thirty.
          */}
          {selected && !selected.account_id ? (
            <p className="w-full text-xs text-danger">
              {t(
                "This payment method doesn't have a destination account yet. Set it in Settings › Finance.",
              )}
            </p>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
