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

type Forma = { nome: string; quantidade: number; total_cents: number };
type Profissional = { attendant_user_id: string | null; itens: number; comissao_cents: number };
type Servico = { nome: string; quantidade: number; total_cents: number };
type Cliente = { contact_id: string; comandas: number; total_cents: number };

/** What the report returns at the top and, with the same keys, for each currency. */
type Totais = {
  entradas_cents: number;
  saidas_cents: number;
  saldo_cents: number;
  comandas_finalizadas: number;
  comandas_estornadas: number;
  faturado_cents: number;
  ticket_medio_cents: number;
  por_forma: Forma[];
  por_profissional: Profissional[];
  por_servico: Servico[];
  por_cliente: Cliente[];
};

type Relatorio = Totais & {
  de: string;
  ate: string;
  por_moeda?: Record<string, Totais>;
};

/** The `/api/v1/team/assignable` shape: the name comes in `full_name`. */
type Pessoa = { user_id: string; full_name: string | null };

/**
 * The report's default period in the screen user's calendar (#2935).
 * `toISOString()` returned the UTC day:
 */
export const hoje = () => diaDeHojeLocal();
export const primeiroDoMes = () => `${hoje().slice(0, 7)}-01`;

/** One block per currency, in `formatSomaPorMoeda` order (lib/money.ts): */
function blocosPorMoeda(r: Relatorio, moedaDaOrg: string): Array<[string, Totais]> {
  const blocos = Object.entries(r.por_moeda ?? {});
  if (blocos.length === 0) return [[moedaDaOrg, r]];
  return blocos.sort(([a], [b]) =>
    a === moedaDaOrg ? -1 : b === moedaDaOrg ? 1 : a.localeCompare(b),
  );
}

export function Faturamento({
  podeLancar,
  moedaDaOrg,
}: {
  podeLancar: boolean;
  moedaDaOrg: string;
}) {
  const t = useT();
  const qc = useQueryClient();
  const [de, setDe] = useState(primeiroDoMes);
  const [ate, setAte] = useState(hoje);

  const relatorio = useQuery({
    queryKey: ["relatorio", "financeiro", de, ate],
    queryFn: async () =>
      (
        await apiClient.get<{ data: Relatorio }>(
          `/api/v1/reports/financeiro?de=${de}&ate=${ate}`,
        )
      ).data,
  });

  // Attendant names do not come from the report: it returns the id, and joining
  // here keeps the database function from needing to know the team table.
  const equipe = useQuery({
    queryKey: ["team", "assignable"],
    queryFn: async () => (await apiClient.get<{ data: Pessoa[] }>("/api/v1/team/assignable")).data,
  });

  const nomeDe = (id: string | null) => {
    if (!id) return t("No owner");
    const p = (equipe.data ?? []).find((x) => x.user_id === id);
    return p ? rotuloDoMembro(p, t) : t("No owner");
  };

  // Customer names, for the same reason as team names: the report returns
  // ids, and resolving them here keeps the database function from needing to know contacts.
  const contatos = useQuery({
    queryKey: ["contacts", "para-relatorio"],
    queryFn: async () =>
      (
        await apiClient.get<{ data: Array<{ id: string; display_name: string | null; name: string | null }> }>(
          "/api/v1/contacts?limit=100",
        )
      ).data,
  });

  const nomeDoContato = (id: string) =>
    rotuloDoContato(
      (contatos.data ?? []).find((x) => x.id === id),
      t,
    );

  const lancamentos = useQuery({
    queryKey: ["lancamentos", de, ate],
    queryFn: async () =>
      (
        await apiClient.get<{ data: Lancamento[] }>(
          `/api/v1/financeiro/lancamentos?de=${de}&ate=${ate}`,
        )
      ).data,
  });

  const contas = useQuery({
    queryKey: ["financeiro", "catalogo", "contas"],
    queryFn: async () =>
      (await apiClient.get<{ data: Conta[] }>("/api/v1/financeiro/catalogo/contas")).data,
  });

  // THE REPORT JOINS THE INVALIDATION along with the list, not just the list alone:
  const recarregar = () => {
    void qc.invalidateQueries({ queryKey: ["lancamentos"] });
    void qc.invalidateQueries({ queryKey: ["relatorio", "financeiro"] });
  };

  const criar = useMutation({
    mutationFn: (corpo: Record<string, unknown>) =>
      apiClient.post("/api/v1/financeiro/lancamentos", corpo),
    onSuccess: recarregar,
    onError: showApiError,
  });

  const pagar = useMutation({
    mutationFn: (id: string) =>
      apiClient.patch(`/api/v1/financeiro/lancamentos/${id}`, { pay: true }),
    onSuccess: recarregar,
    onError: showApiError,
  });

  const remover = useMutation({
    mutationFn: (id: string) => apiClient.delete(`/api/v1/financeiro/lancamentos/${id}`),
    onSuccess: recarregar,
    onError: showApiError,
  });

  const r = relatorio.data;
  const blocos = r ? blocosPorMoeda(r, moedaDaOrg) : [];
  const variasMoedas = blocos.length > 1;

  return (
    <div className="flex flex-col gap-4">
      <form className="flex flex-wrap items-end gap-2">
        <label className="flex flex-col gap-1 text-xs text-text-muted">
          {t("Of")}
          <input
            type="date"
            value={de}
            data-testid="periodo-de"
            onChange={(e) => setDe(e.target.value)}
            className="rounded-md border border-border bg-surface-elevated p-2 text-sm text-text max-md:min-h-11"
          />
        </label>
        <label className="flex flex-col gap-1 text-xs text-text-muted">
          {t("Until")}
          <input
            type="date"
            value={ate}
            data-testid="periodo-ate"
            onChange={(e) => setAte(e.target.value)}
            className="rounded-md border border-border bg-surface-elevated p-2 text-sm text-text max-md:min-h-11"
          />
        </label>
      </form>

      {relatorio.isError ? (
        <p className="text-sm text-danger">{t("Couldn't load the period.")}</p>
      ) : null}

      {variasMoedas ? (
        <p className="text-sm text-text-muted">
          {t("Different currencies aren't added together: each one has its own block.")}
        </p>
      ) : null}

      {/*
        With ONE currency, the block has no frame or title: the screen remains
        exactly as before. The frame only appears when there is something to separate.
      */}
      {blocos.map(([moeda, totais], i) => {
        const bloco = (
          <BlocoDaMoeda
            moeda={moeda}
            totais={totais}
            comAviso={i === 0}
            nomeDe={nomeDe}
            nomeDoContato={nomeDoContato}
          />
        );
        return variasMoedas ? (
          <section key={moeda} data-testid={`bloco-${moeda}`} className="flex flex-col gap-4">
            <h2 className="text-base font-semibold">{moeda}</h2>
            {bloco}
          </section>
        ) : (
          <Fragment key={moeda}>{bloco}</Fragment>
        );
      })}

      {/*
        Top-selling tags and top-buying customers (#4280): the SAME
        period as the fields above — the block has no selector of its own. It stays outside
        the currency blocks because it sums won deals in the organization's
        currency, not tabs; it states what it excluded.
      */}
      <RankingsDeNegociosGanhos de={de} ate={ate} />

      <ListaDeLancamentos
        lancamentos={lancamentos.data ?? []}
        contas={contas.data ?? []}
          // The organization's currency governs the entered amount (#3367) — the same
          // currency that orders the blocks above.
        moeda={moedaDaOrg}
        podeLancar={podeLancar}
        onCriar={(corpo) => criar.mutate(corpo)}
        onPagar={(id) => pagar.mutate(id)}
        onRemover={(id) => remover.mutate(id)}
      />
    </div>
  );
}

/** The numbers for ONE currency: cards, summary and the four lists. */
function BlocoDaMoeda({
  moeda,
  totais,
  comAviso,
  nomeDe,
  nomeDoContato,
}: {
  moeda: string;
  totais: Totais;
  comAviso: boolean;
  nomeDe: (id: string | null) => string;
  nomeDoContato: (id: string) => string;
}) {
  const t = useT();
  return (
    <>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Cartao titulo={t("In")} valor={formatCents(totais.entradas_cents, moeda)} destaque />
        <Cartao titulo={t("Out")} valor={formatCents(totais.saidas_cents, moeda)} />
        <Cartao titulo={t("Balance")} valor={formatCents(totais.saldo_cents, moeda)} destaque />
        <Cartao titulo={t("Average ticket")} valor={formatCents(totais.ticket_medio_cents, moeda)} />
      </div>

      <p className="text-sm text-text-muted" data-testid="resumo-de-comandas">
        {totais.comandas_finalizadas} {t("finalized service order(s)")}
        {totais.comandas_estornadas > 0
          ? `, ${totais.comandas_estornadas} ${t("reversed")}`
          : ""}
        {" · "}
        {formatCents(totais.faturado_cents, moeda)} {t("billed")}
      </p>

      {/*
        ⚠️ BILLED AND RECEIVED AMOUNTS MAY DIFFER, and that is not a defect: a
        tab closed today may have an entry dated tomorrow, and a
        manual entry (rent, materials) did not come from any tab.
        Comparing the two is a misreading, and the warning exists so no one
        spends the afternoon looking for the difference. With multiple currencies, it appears only in the
        first block: repeated in each one, it would become noise no one reads.
      */}
      {comAviso ? (
        <p className="text-xs text-text-muted">
          {t(
            "Billed totals up service orders; what came in totals up paid entries. The two don't need to match.",
          )}
        </p>
      ) : null}

      <Tabela titulo={t("By payment method")} vazio={t("No service orders in the period.")}>
        {totais.por_forma.map((f) => (
          <tr key={f.nome} className="border-b border-border/60">
            <td className="py-1">{f.nome}</td>
            <td className="py-1 text-right text-text-muted">{f.quantidade}</td>
            <td className="py-1 text-right tabular-nums">{formatCents(f.total_cents, moeda)}</td>
            <td className="py-1 text-right text-text-muted">
              {totais.faturado_cents > 0
                ? `${Math.round((f.total_cents / totais.faturado_cents) * 100)}%`
                : "—"}
            </td>
          </tr>
        ))}
      </Tabela>

      <Tabela titulo={t("Services that earned the most revenue")} vazio={t("No items in the period.")}>
        {totais.por_servico.map((sv) => (
          <tr key={sv.nome} className="border-b border-border/60">
            <td className="py-1">{sv.nome}</td>
            <td className="py-1 text-right text-text-muted">{sv.quantidade}</td>
            <td className="py-1 text-right tabular-nums" colSpan={2}>
              {formatCents(sv.total_cents, moeda)}
            </td>
          </tr>
        ))}
      </Tabela>

      <Tabela titulo={t("Clients who spent the most")} vazio={t("No clients in the period.")}>
        {totais.por_cliente.map((c) => (
          <tr key={c.contact_id} className="border-b border-border/60">
            <td className="py-1">{nomeDoContato(c.contact_id)}</td>
            <td className="py-1 text-right text-text-muted">{c.comandas}</td>
            <td className="py-1 text-right tabular-nums" colSpan={2}>
              {formatCents(c.total_cents, moeda)}
            </td>
          </tr>
        ))}
      </Tabela>

      <Tabela titulo={t("Commission by person")} vazio={t("No commissions in the period.")}>
        {totais.por_profissional.map((p) => (
          <tr key={p.attendant_user_id ?? "sem"} className="border-b border-border/60">
            <td className="py-1">{nomeDe(p.attendant_user_id)}</td>
            <td className="py-1 text-right text-text-muted">{p.itens}</td>
            <td className="py-1 text-right tabular-nums" colSpan={2}>
              {formatCents(p.comissao_cents, moeda)}
            </td>
          </tr>
        ))}
      </Tabela>
    </>
  );
}

function Cartao({
  titulo,
  valor,
  destaque,
}: {
  titulo: string;
  valor: string;
  destaque?: boolean;
}) {
  return (
    <div className="rounded-md border border-border p-3">
      <p className="text-xs text-text-muted">{titulo}</p>
      <p className={`tabular-nums ${destaque ? "text-xl font-semibold" : "text-lg"}`}>{valor}</p>
    </div>
  );
}

function Tabela({
  titulo,
  vazio,
  children,
}: {
  titulo: string;
  vazio: string;
  children: React.ReactNode;
}) {
  const temLinha = Array.isArray(children) ? children.length > 0 : Boolean(children);
  return (
    <section className="rounded-md border border-border p-3">
      <h2 className="mb-2 text-sm font-semibold">{titulo}</h2>
      {temLinha ? (
        <table className="w-full text-sm">
          <tbody>{children}</tbody>
        </table>
      ) : (
        <p className="text-sm text-text-muted">{vazio}</p>
      )}
    </section>
  );
}
