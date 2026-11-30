"use client";
/** Billing on the screen. */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Fragment, useState } from "react";

import { showApiError } from "@/components/feedback/ApiErrorToast";
import { RankingsDeNegociosGanhos } from "@/components/relatorios/rankings-de-negocios-ganhos";
import { useT } from "@/hooks/i18n/useT";
import { diaDeHojeLocal } from "@/lib/ai/pacing-knobs";
import { apiClient } from "@/lib/api/client";
import { rotuloDoContato } from "@/lib/contacts/rotulo-do-contato";
import { formatCents } from "@/lib/money";

import { ListaDeLancamentos, type Conta, type Lancamento } from "./_lancamentos";
import { rotuloDoMembro } from "@/lib/users/rotulo-do-atendente";

type PaymentMethodSummary = { nome: string; quantidade: number; total_cents: number };
type AttendantSummary = { attendant_user_id: string | null; itens: number; comissao_cents: number };
type ServiceSummary = { nome: string; quantidade: number; total_cents: number };
type CustomerSummary = { contact_id: string; comandas: number; total_cents: number };

/** What the report returns at the top and, with the same keys, for each currency. */
type Totals = {
  entradas_cents: number;
  saidas_cents: number;
  saldo_cents: number;
  comandas_finalizadas: number;
  comandas_estornadas: number;
  faturado_cents: number;
  ticket_medio_cents: number;
  por_forma: PaymentMethodSummary[];
  por_profissional: AttendantSummary[];
  por_servico: ServiceSummary[];
  por_cliente: CustomerSummary[];
};

type BillingReport = Totals & {
  de: string;
  ate: string;
  por_moeda?: Record<string, Totals>;
};

/** The `/api/v1/team/assignable` shape: the name comes in `full_name`. */
type TeamMember = { user_id: string; full_name: string | null };

/**
 * The report's default period in the screen user's calendar (#2935).
 * `toISOString()` returned the UTC day:
 */
export const hoje = () => diaDeHojeLocal();
export const primeiroDoMes = () => `${hoje().slice(0, 7)}-01`;

/** One block per currency, in `formatSomaPorMoeda` order (lib/money.ts): */
function blocksByCurrency(r: BillingReport, orgCurrency: string): Array<[string, Totals]> {
  const blocks = Object.entries(r.por_moeda ?? {});
  if (blocks.length === 0) return [[orgCurrency, r]];
  return blocks.sort(([a], [b]) =>
    a === orgCurrency ? -1 : b === orgCurrency ? 1 : a.localeCompare(b),
  );
}

export function Faturamento({
  podeLancar: canPost,
  moedaDaOrg: orgCurrency,
}: {
  podeLancar: boolean;
  moedaDaOrg: string;
}) {
  const t = useT();
  const qc = useQueryClient();
  const [from, setFrom] = useState(primeiroDoMes);
  const [to, setTo] = useState(hoje);

  const report = useQuery({
    queryKey: ["relatorio", "financeiro", from, to],
    queryFn: async () =>
      (
        await apiClient.get<{ data: BillingReport }>(
          `/api/v1/reports/financeiro?de=${from}&ate=${to}`,
        )
      ).data,
  });

  // Attendant names do not come from the report: it returns the id, and joining
  // here keeps the database function from needing to know the team table.
  const team = useQuery({
    queryKey: ["team", "assignable"],
    queryFn: async () => (await apiClient.get<{ data: TeamMember[] }>("/api/v1/team/assignable")).data,
  });

  const attendantName = (id: string | null) => {
    if (!id) return t("No owner");
    const p = (team.data ?? []).find((x) => x.user_id === id);
    return p ? rotuloDoMembro(p, t) : t("No owner");
  };

  // Customer names, for the same reason as team names: the report returns
  // ids, and resolving them here keeps the database function from needing to know contacts.
  const contacts = useQuery({
    queryKey: ["contacts", "para-relatorio"],
    queryFn: async () =>
      (
        await apiClient.get<{ data: Array<{ id: string; display_name: string | null; name: string | null }> }>(
          "/api/v1/contacts?limit=100",
        )
      ).data,
  });

  const contactName = (id: string) =>
    rotuloDoContato(
      (contacts.data ?? []).find((x) => x.id === id),
      t,
    );

  const entries = useQuery({
    queryKey: ["lancamentos", from, to],
    queryFn: async () =>
      (
        await apiClient.get<{ data: Lancamento[] }>(
          `/api/v1/financeiro/lancamentos?de=${from}&ate=${to}`,
        )
      ).data,
  });

  const accounts = useQuery({
    queryKey: ["financeiro", "catalogo", "contas"],
    queryFn: async () =>
      (await apiClient.get<{ data: Conta[] }>("/api/v1/financeiro/catalogo/contas")).data,
  });

  // THE REPORT JOINS THE INVALIDATION along with the list, not just the list alone:
  const reload = () => {
    void qc.invalidateQueries({ queryKey: ["lancamentos"] });
    void qc.invalidateQueries({ queryKey: ["relatorio", "financeiro"] });
  };

  const create = useMutation({
    mutationFn: (body: Record<string, unknown>) =>
      apiClient.post("/api/v1/financeiro/lancamentos", body),
    onSuccess: reload,
    onError: showApiError,
  });

  const pay = useMutation({
    mutationFn: (id: string) =>
      apiClient.patch(`/api/v1/financeiro/lancamentos/${id}`, { pay: true }),
    onSuccess: reload,
    onError: showApiError,
  });

  const remove = useMutation({
    mutationFn: (id: string) => apiClient.delete(`/api/v1/financeiro/lancamentos/${id}`),
    onSuccess: reload,
    onError: showApiError,
  });

  const r = report.data;
  const blocks = r ? blocksByCurrency(r, orgCurrency) : [];
  const multipleCurrencies = blocks.length > 1;

  return (
    <div className="flex flex-col gap-4">
      <form className="flex flex-wrap items-end gap-2">
        <label className="flex flex-col gap-1 text-xs text-text-muted">
          {t("Of")}
          <input
            type="date"
            value={from}
            data-testid="periodo-de"
            onChange={(e) => setFrom(e.target.value)}
            className="rounded-md border border-border bg-surface-elevated p-2 text-sm text-text max-md:min-h-11"
          />
        </label>
        <label className="flex flex-col gap-1 text-xs text-text-muted">
          {t("Until")}
          <input
            type="date"
            value={to}
            data-testid="periodo-ate"
            onChange={(e) => setTo(e.target.value)}
            className="rounded-md border border-border bg-surface-elevated p-2 text-sm text-text max-md:min-h-11"
          />
        </label>
      </form>

      {report.isError ? (
        <p className="text-sm text-danger">{t("Couldn't load the period.")}</p>
      ) : null}

      {multipleCurrencies ? (
        <p className="text-sm text-text-muted">
          {t("Different currencies aren't added together: each one has its own block.")}
        </p>
      ) : null}

      {/*
        With ONE currency, the block has no frame or title: the screen remains
        exactly as before. The frame only appears when there is something to separate.
      */}
      {blocks.map(([currency, totals], i) => {
        const block = (
          <CurrencyBlock
            moeda={currency}
            totais={totals}
            comAviso={i === 0}
            nomeDe={attendantName}
            nomeDoContato={contactName}
          />
        );
        return multipleCurrencies ? (
          <section key={currency} data-testid={`bloco-${currency}`} className="flex flex-col gap-4">
            <h2 className="text-base font-semibold">{currency}</h2>
            {block}
          </section>
        ) : (
          <Fragment key={currency}>{block}</Fragment>
        );
      })}

      {/*
        Top-selling tags and top-buying customers (#4280): the SAME
        period as the fields above — the block has no selector of its own. It stays outside
        the currency blocks because it sums won deals in the organization's
        currency, not tabs; it states what it excluded.
      */}
      <RankingsDeNegociosGanhos de={from} ate={to} />

      <ListaDeLancamentos
        lancamentos={entries.data ?? []}
        contas={accounts.data ?? []}
          // The organization's currency governs the entered amount (#3367) — the same
          // currency that orders the blocks above.
        moeda={orgCurrency}
        podeLancar={canPost}
        onCriar={(body) => create.mutate(body)}
        onPagar={(id) => pay.mutate(id)}
        onRemover={(id) => remove.mutate(id)}
      />
    </div>
  );
}

/** The numbers for ONE currency: cards, summary and the four lists. */
function CurrencyBlock({
  moeda: currency,
  totais: totals,
  comAviso: withWarning,
  nomeDe: attendantName,
  nomeDoContato: contactName,
}: {
  moeda: string;
  totais: Totals;
  comAviso: boolean;
  nomeDe: (id: string | null) => string;
  nomeDoContato: (id: string) => string;
}) {
  const t = useT();
  return (
    <>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <MetricCard titulo={t("In")} valor={formatCents(totals.entradas_cents, currency)} destaque />
        <MetricCard titulo={t("Out")} valor={formatCents(totals.saidas_cents, currency)} />
        <MetricCard titulo={t("Balance")} valor={formatCents(totals.saldo_cents, currency)} destaque />
        <MetricCard titulo={t("Average ticket")} valor={formatCents(totals.ticket_medio_cents, currency)} />
      </div>

      <p className="text-sm text-text-muted" data-testid="resumo-de-comandas">
        {totals.comandas_finalizadas} {t("finalized service order(s)")}
        {totals.comandas_estornadas > 0
          ? `, ${totals.comandas_estornadas} ${t("reversed")}`
          : ""}
        {" · "}
        {formatCents(totals.faturado_cents, currency)} {t("billed")}
      </p>

      {/*
        ⚠️ BILLED AND RECEIVED AMOUNTS MAY DIFFER, and that is not a defect: a
        tab closed today may have an entry dated tomorrow, and a
        manual entry (rent, materials) did not come from any tab.
        Comparing the two is a misreading, and the warning exists so no one
        spends the afternoon looking for the difference. With multiple currencies, it appears only in the
        first block: repeated in each one, it would become noise no one reads.
      */}
      {withWarning ? (
        <p className="text-xs text-text-muted">
          {t(
            "Billed totals up service orders; what came in totals up paid entries. The two don't need to match.",
          )}
        </p>
      ) : null}

      <SummaryTable titulo={t("By payment method")} vazio={t("No service orders in the period.")}>
        {totals.por_forma.map((f) => (
          <tr key={f.nome} className="border-b border-border/60">
            <td className="py-1">{f.nome}</td>
            <td className="py-1 text-right text-text-muted">{f.quantidade}</td>
            <td className="py-1 text-right tabular-nums">{formatCents(f.total_cents, currency)}</td>
            <td className="py-1 text-right text-text-muted">
              {totals.faturado_cents > 0
                ? `${Math.round((f.total_cents / totals.faturado_cents) * 100)}%`
                : "—"}
            </td>
          </tr>
        ))}
      </SummaryTable>

      <SummaryTable titulo={t("Services that earned the most revenue")} vazio={t("No items in the period.")}>
        {totals.por_servico.map((sv) => (
          <tr key={sv.nome} className="border-b border-border/60">
            <td className="py-1">{sv.nome}</td>
            <td className="py-1 text-right text-text-muted">{sv.quantidade}</td>
            <td className="py-1 text-right tabular-nums" colSpan={2}>
              {formatCents(sv.total_cents, currency)}
            </td>
          </tr>
        ))}
      </SummaryTable>

      <SummaryTable titulo={t("Clients who spent the most")} vazio={t("No clients in the period.")}>
        {totals.por_cliente.map((c) => (
          <tr key={c.contact_id} className="border-b border-border/60">
            <td className="py-1">{contactName(c.contact_id)}</td>
            <td className="py-1 text-right text-text-muted">{c.comandas}</td>
            <td className="py-1 text-right tabular-nums" colSpan={2}>
              {formatCents(c.total_cents, currency)}
            </td>
          </tr>
        ))}
      </SummaryTable>

      <SummaryTable titulo={t("Commission by person")} vazio={t("No commissions in the period.")}>
        {totals.por_profissional.map((p) => (
          <tr key={p.attendant_user_id ?? "sem"} className="border-b border-border/60">
            <td className="py-1">{attendantName(p.attendant_user_id)}</td>
            <td className="py-1 text-right text-text-muted">{p.itens}</td>
            <td className="py-1 text-right tabular-nums" colSpan={2}>
              {formatCents(p.comissao_cents, currency)}
            </td>
          </tr>
        ))}
      </SummaryTable>
    </>
  );
}

function MetricCard({
  titulo: title,
  valor: value,
  destaque: highlight,
}: {
  titulo: string;
  valor: string;
  destaque?: boolean;
}) {
  return (
    <div className="rounded-md border border-border p-3">
      <p className="text-xs text-text-muted">{title}</p>
      <p className={`tabular-nums ${highlight ? "text-xl font-semibold" : "text-lg"}`}>{value}</p>
    </div>
  );
}

function SummaryTable({
  titulo: title,
  vazio: empty,
  children,
}: {
  titulo: string;
  vazio: string;
  children: React.ReactNode;
}) {
  const hasRows = Array.isArray(children) ? children.length > 0 : Boolean(children);
  return (
    <section className="rounded-md border border-border p-3">
      <h2 className="mb-2 text-sm font-semibold">{title}</h2>
      {hasRows ? (
        <table className="w-full text-sm">
          <tbody>{children}</tbody>
        </table>
      ) : (
        <p className="text-sm text-text-muted">{empty}</p>
      )}
    </section>
  );
}
