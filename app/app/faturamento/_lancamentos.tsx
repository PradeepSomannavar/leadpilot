"use client";
/** Entries for the period — money that did not come from a tab. */
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { useT } from "@/hooks/i18n/useT";
import { diaDeHojeLocal } from "@/lib/ai/pacing-knobs";
import { formatCents, parseReaisToCents } from "@/lib/money";

export type Lancamento = {
  id: string;
  direction: "in" | "out";
  amount_cents: number;
  /** The row's own currency: the amount is displayed in it, never in a fixed currency (#1531). */
  currency: string;
  description: string | null;
  entry_date: string;
  status: "pending" | "paid";
  origin: string;
};

export type Conta = { id: string; name: string };

/**
 * TODAY in the screen user's calendar (#2935) — the date assigned to the
 * new entry's "data" field.
 */
export const hoje = () => diaDeHojeLocal();

export function ListaDeLancamentos({
  lancamentos,
  contas,
  moeda,
  podeLancar,
  onCriar,
  onPagar,
  onRemover,
}: {
  lancamentos: Lancamento[];
  contas: Conta[];
  /**
   * The currency in which the amount is entered (#3367): the organization's currency, which governs
   * the entered amount.
   */
  moeda: string;
  podeLancar: boolean;
  onCriar: (corpo: Record<string, unknown>) => void;
  onPagar: (id: string) => void;
  onRemover: (id: string) => void;
}) {
  const t = useT();
  const [descricao, setDescricao] = useState("");
  const [valor, setValor] = useState("");
  const [direcao, setDirecao] = useState<"in" | "out">("out");
  const [contaId, setContaId] = useState("");
  const [data, setData] = useState(hoje);
  const [jaPago, setJaPago] = useState(true);

  // Entered in the organization's currency, amounts become cents here (#3367): in dollars
  // `1,300` is one thousand three hundred, and in reais it remains one and thirty cents.
  const cents = parseReaisToCents(valor, moeda);
  const pode = podeLancar && descricao.trim().length > 0 && cents !== null && contaId !== "";

  return (
    <section className="rounded-md border border-border p-3">
      <h2 className="mb-2 text-sm font-semibold">{t("Entries for the period")}</h2>

      {podeLancar ? (
        <form
          className="mb-3 flex flex-wrap items-end gap-2 border-b border-border pb-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (!pode) return;
            onCriar({
              account_id: contaId,
              direction: direcao,
              amount_cents: cents,
              description: descricao.trim(),
              entry_date: data,
              status: jaPago ? "paid" : "pending",
            });
            setDescricao("");
            setValor("");
          }}
        >
          <label className="flex flex-col gap-1 text-xs text-text-muted">
            {t("Type")}
            <select
              value={direcao}
              data-testid="lancamento-direcao"
              onChange={(e) => setDirecao(e.target.value as "in" | "out")}
              className="rounded-md border border-border bg-surface-elevated p-2 text-sm text-text max-md:min-h-11"
            >
              <option value="out">{t("Expense")}</option>
              <option value="in">{t("Income")}</option>
            </select>
          </label>

          <label className="flex flex-col gap-1 text-xs text-text-muted">
            {t("Account")}
            <select
              value={contaId}
              data-testid="lancamento-conta"
              onChange={(e) => setContaId(e.target.value)}
              className="rounded-md border border-border bg-surface-elevated p-2 text-sm text-text max-md:min-h-11"
            >
              <option value="">{t("Choose")}</option>
              {contas.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </label>

          <label className="flex flex-col gap-1 text-xs text-text-muted">
            {t("Description")}
            <input
              value={descricao}
              data-testid="lancamento-descricao"
              onChange={(e) => setDescricao(e.target.value)}
              className="rounded-md border border-border bg-surface-elevated p-2 text-sm text-text max-md:min-h-11"
            />
          </label>

          <label className="flex flex-col gap-1 text-xs text-text-muted">
            {t("Value")}
            <input
              value={valor}
              inputMode="decimal"
              placeholder="0,00"
              data-testid="lancamento-valor"
              onChange={(e) => setValor(e.target.value)}
              className="w-28 rounded-md border border-border bg-surface-elevated p-2 text-sm text-text max-md:min-h-11"
            />
          </label>

          <label className="flex flex-col gap-1 text-xs text-text-muted">
            {t("Date")}
            <input
              type="date"
              value={data}
              data-testid="lancamento-data"
              onChange={(e) => setData(e.target.value)}
              className="rounded-md border border-border bg-surface-elevated p-2 text-sm text-text max-md:min-h-11"
            />
          </label>

          <label className="flex items-center gap-2 text-xs text-text-muted max-md:min-h-11">
            <input
              type="checkbox"
              checked={jaPago}
              data-testid="lancamento-ja-pago"
              onChange={(e) => setJaPago(e.target.checked)}
              className="size-4 rounded-sm border-border accent-accent"
            />
            {t("Already paid")}
          </label>

          <Button type="submit" disabled={!pode} data-testid="incluir-lancamento">
            {t("Record")}
          </Button>
        </form>
      ) : null}

      {lancamentos.length === 0 ? (
        <p className="text-sm text-text-muted">{t("No entries in the period.")}</p>
      ) : (
        <table className="w-full text-sm max-md:block">
          <tbody className="max-md:block">
            {lancamentos.map((l) => (
              <tr
                key={l.id}
                className="border-b border-border/60 max-md:flex max-md:flex-wrap max-md:items-center max-md:gap-x-3 max-md:py-2"
              >
                <td className="py-1 text-text-muted">{l.entry_date}</td>
                <td className="py-1 max-md:order-first max-md:basis-full">
                  {l.description ?? "—"}
                  {l.origin !== "manual" ? (
                    <span className="ml-2 text-xs text-text-muted">{t("from service order")}</span>
                  ) : null}
                </td>
                <td className="py-1 text-right tabular-nums">
                  {l.direction === "out" ? "-" : "+"}
                  {formatCents(l.amount_cents, l.currency)}
                </td>
                <td className="py-1 text-right text-xs text-text-muted">
                  {l.status === "paid" ? t("paid") : t("pending")}
                </td>
                <td className="py-1 text-right max-md:ml-auto md:w-24">
                  {podeLancar && l.status === "pending" ? (
                    <>
                      <button
                        type="button"
                        onClick={() => onPagar(l.id)}
                        className="text-xs text-accent max-md:inline-flex max-md:min-h-11 max-md:min-w-11 max-md:items-center max-md:justify-center"
                        data-testid={`pagar-${l.id}`}
                      >
                        {t("Pay")}
                      </button>
                      {l.origin === "manual" ? (
                        <button
                          type="button"
                          aria-label={t("Remove entry")}
                          onClick={() => onRemover(l.id)}
                          className="ml-2 text-text-muted hover:text-text max-md:inline-flex max-md:min-h-11 max-md:min-w-11 max-md:items-center max-md:justify-center"
                        >
                          ×
                        </button>
                      ) : null}
                    </>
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
