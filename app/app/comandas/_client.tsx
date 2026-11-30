"use client";
/** The counter. */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { showApiError } from "@/components/feedback/ApiErrorToast";
import { Button } from "@/components/ui/button";
import { useT } from "@/hooks/i18n/useT";
import { apiClient } from "@/lib/api/client";
import { formatCents, parseReaisToCents } from "@/lib/money";

import { AtendimentosSemComanda, type Pendente } from "./_pendentes";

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

type Comanda = {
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

type Forma = { id: string; name: string; account_id: string | null };
type Tipo = { id: string; name: string; default_price_cents: number | null };

const ROTULO_DO_STATUS: Record<Comanda["status"], string> = {
  open: "Open",
  finalized: "Finalized",
  cancelled: "Canceled",
};

export function Comandas({
  podeLancar,
  podeEstornar,
  moedaDaOrg,
}: {
  podeLancar: boolean;
  podeEstornar: boolean;
/** The organization's currency (#1531) — passed to pending appointments, which have no other. */
  moedaDaOrg: string;
}) {
  const t = useT();
  const qc = useQueryClient();
  const [abertaId, setAbertaId] = useState<string | null>(null);

  const lista = useQuery({
    queryKey: ["comandas"],
    queryFn: async () => (await apiClient.get<{ data: Comanda[] }>("/api/v1/financeiro/comandas")).data,
  });

  const detalhe = useQuery({
    queryKey: ["comandas", abertaId],
    enabled: Boolean(abertaId),
    queryFn: async () =>
      (await apiClient.get<{ data: Comanda }>(`/api/v1/financeiro/comandas/${abertaId}`)).data,
  });

  const formas = useQuery({
    queryKey: ["financeiro", "catalogo", "formas_de_pagamento"],
    queryFn: async () =>
      (await apiClient.get<{ data: Forma[] }>("/api/v1/financeiro/catalogo/formas_de_pagamento"))
        .data,
  });

  const tipos = useQuery({
    queryKey: ["agenda", "tipos"],
    queryFn: async () => (await apiClient.get<{ data: Tipo[] }>("/api/v1/agenda/tipos")).data,
  });

  const recarregar = () => {
    void qc.invalidateQueries({ queryKey: ["comandas"] });
  // The pending list shrinks with each tab opened from an
  // appointment.
    void qc.invalidateQueries({ queryKey: ["comandas", "pendentes"] });
  // Closing awards the loyalty point. Without invalidation, the balance beside the
  // tab number would keep showing the balance from before the sale.
    void qc.invalidateQueries({ queryKey: ["fidelidade"] });
  };

  const abrir = useMutation({
    mutationFn: () => apiClient.post<{ data: Comanda }>("/api/v1/financeiro/comandas", {}),
    onSuccess: (r) => {
      setAbertaId(r.data.id);
      recarregar();
    },
    onError: showApiError,
  });

  const incluirItem = useMutation({
    mutationFn: (corpo: Record<string, unknown>) =>
      apiClient.post(`/api/v1/financeiro/comandas/${abertaId}/itens`, corpo),
    onSuccess: recarregar,
    onError: showApiError,
  });

  const removerItem = useMutation({
    mutationFn: (itemId: string) =>
      apiClient.delete(`/api/v1/financeiro/comandas/${abertaId}/itens/${itemId}`),
    onSuccess: recarregar,
    onError: showApiError,
  });

  const alterar = useMutation({
    mutationFn: (corpo: Record<string, unknown>) =>
      apiClient.patch(`/api/v1/financeiro/comandas/${abertaId}`, corpo),
    onSuccess: recarregar,
    onError: showApiError,
  });

  const finalizar = useMutation({
    mutationFn: (corpo: Record<string, unknown>) =>
      apiClient.post(`/api/v1/financeiro/comandas/${abertaId}/finalizar`, corpo),
    onSuccess: recarregar,
    onError: showApiError,
  });

  const estornar = useMutation({
    mutationFn: (corpo: Record<string, unknown>) =>
      apiClient.post(`/api/v1/financeiro/comandas/${abertaId}/estornar`, corpo),
    onSuccess: recarregar,
    onError: showApiError,
  });

  const pendentes = useQuery({
    queryKey: ["comandas", "pendentes"],
    enabled: podeLancar,
    queryFn: async () =>
      (await apiClient.get<{ data: Pendente[] }>("/api/v1/financeiro/comandas/pendentes")).data,
  });

  const faturarLote = useMutation({
    mutationFn: (corpo: { appointment_ids: string[]; payment_method_id: string }) =>
      apiClient.post("/api/v1/financeiro/comandas/faturar-lote", corpo),
    onSuccess: recarregar,
    onError: showApiError,
  });

  const comanda = detalhe.data ?? null;
  const moeda = comanda?.currency ?? "BRL";

  // The customer's points balance, beside their tab. Without this, the person
  // at the counter would have to open the record on another screen to see whether the reward already …
  const fidelidade = useQuery({
    queryKey: ["fidelidade", comanda?.contact_id],
    enabled: Boolean(comanda?.contact_id),
    queryFn: async () =>
      (
        await apiClient.get<{ data: { saldo: number } }>(
          `/api/v1/financeiro/fidelidade?contact_id=${comanda?.contact_id}`,
        )
      ).data,
  });

  return (
    <div className="grid min-h-0 flex-1 gap-4 lg:grid-cols-[320px_1fr]">
      <section className="flex min-h-0 flex-col gap-2">
        {podeLancar ? (
          <Button onClick={() => abrir.mutate()} disabled={abrir.isPending}>
            {t("New service order")}
          </Button>
        ) : null}

        <ul className="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto" data-testid="lista-de-comandas">
          {(lista.data ?? []).map((c) => (
            <li key={c.id}>
              <button
                type="button"
                onClick={() => setAbertaId(c.id)}
                data-testid={`comanda-${c.number}`}
                className={`flex w-full items-center justify-between rounded-md border p-2 text-left text-sm ${
                  abertaId === c.id ? "border-accent bg-surface-elevated" : "border-border"
                }`}
              >
                <span>
                  <span className="font-medium">#{c.number}</span>{" "}
                  <span className="text-xs text-text-muted">{t(ROTULO_DO_STATUS[c.status])}</span>
                </span>
                <span className="tabular-nums">{formatCents(c.total_cents, c.currency)}</span>
              </button>
            </li>
          ))}
          {lista.data?.length === 0 ? (
            <li className="p-2 text-sm text-text-muted">{t("No service orders yet.")}</li>
          ) : null}
        </ul>

        <AtendimentosSemComanda
          pendentes={pendentes.data ?? []}
          formas={formas.data ?? []}
          moeda={moedaDaOrg}
          podeLancar={podeLancar}
          pendenteDeEnvio={faturarLote.isPending}
          onFaturar={(corpo) => faturarLote.mutate(corpo)}
        />
      </section>

      <section className="min-h-0 overflow-y-auto rounded-md border border-border p-3">
        {!comanda ? (
          <p className="text-sm text-text-muted">{t("Choose a service order on the left.")}</p>
        ) : (
          <div className="flex flex-col gap-4">
            <header className="flex items-baseline justify-between">
              <h2 className="text-lg font-semibold">
                {t("Service order")} #{comanda.number}
              </h2>
              <span className="text-sm text-text-muted">
                {comanda.contact_id && fidelidade.data ? (
                  <span className="mr-2" data-testid="saldo-de-fidelidade">
                    {fidelidade.data.saldo} {t("point(s)")}
                  </span>
                ) : null}
                {t(ROTULO_DO_STATUS[comanda.status])}
                {comanda.reversed_at ? ` · ${t("reversed")}` : ""}
              </span>
            </header>

            <table className="w-full text-sm">
              <tbody>
                {(comanda.sale_items ?? []).map((i) => (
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
                      {formatCents(i.total_cents, moeda)}
                    </td>
                    <td className="w-8 text-right">
                      {comanda.status === "open" && podeLancar ? (
                        <button
                          type="button"
                          aria-label={t("Remove item")}
                          onClick={() => removerItem.mutate(i.id)}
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
                    {formatCents(comanda.total_cents, moeda)}
                  </td>
                  <td />
                </tr>
              </tfoot>
            </table>

            {comanda.status === "open" && podeLancar ? (
              <FormularioDeItem
                tipos={tipos.data ?? []}
  // The entered price follows the open TAB's currency, the same one
  // the screen uses to display the total beside it (#3367).
                moeda={moeda}
                onIncluir={(corpo) => incluirItem.mutate(corpo)}
                pendente={incluirItem.isPending}
              />
            ) : null}

            {comanda.status === "open" && podeLancar ? (
              <Fechamento
                formas={formas.data ?? []}
                onFinalizar={(corpo) => finalizar.mutate(corpo)}
                onCancelar={() => alterar.mutate({ cancel: true })}
                pendente={finalizar.isPending}
                temContato={Boolean(comanda.contact_id)}
              />
            ) : null}

            {comanda.status === "finalized" && !comanda.reversed_at && podeEstornar ? (
              <Estorno onEstornar={(reason) => estornar.mutate({ reason })} pendente={estornar.isPending} />
            ) : null}
          </div>
        )}
      </section>
    </div>
  );
}

function FormularioDeItem({
  tipos,
  moeda,
  onIncluir,
  pendente,
}: {
  tipos: Tipo[];
/** The currency in which the price is entered (#3367) — the open tab's currency. */
  moeda: string;
  onIncluir: (corpo: Record<string, unknown>) => void;
  pendente: boolean;
}) {
  const t = useT();
  const [descricao, setDescricao] = useState("");
  const [preco, setPreco] = useState("");
  const [tipoId, setTipoId] = useState("");

  // The price is entered in the tab's currency and converted HERE. `parseReaisToCents`
  // reads the separator according to that currency (#3367) and returns null for anything that is not …
  const cents = parseReaisToCents(preco, moeda);
  const podeIncluir = descricao.trim().length > 0 && cents !== null && !pendente;

  return (
    <form
      className="flex flex-wrap items-end gap-2 border-t border-border pt-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (!podeIncluir) return;
        onIncluir({
          description: descricao.trim(),
          unit_price_cents: cents,
          event_type_id: tipoId || null,
          quantity: 1,
        });
        setDescricao("");
        setPreco("");
        setTipoId("");
      }}
    >
      <label className="flex flex-col gap-1 text-xs text-text-muted">
        {t("Service")}
        <select
          value={tipoId}
          data-testid="item-servico"
          onChange={(e) => {
            setTipoId(e.target.value);
  // The description follows the selected service and remains editable:
            const escolhido = tipos.find((x) => x.id === e.target.value);
            if (escolhido?.name) setDescricao(escolhido.name);
    // The default price is a SEED, so it only fills in when present and
    // does not overwrite anything someone has already entered:
            if (escolhido?.default_price_cents != null && preco.trim() === "") {
              setPreco((escolhido.default_price_cents / 100).toFixed(2));
            }
          }}
          className="rounded-md border border-border bg-surface-elevated p-2 text-sm text-text"
        >
          <option value="">{t("One-off")}</option>
          {tipos.map((x) => (
            <option key={x.id} value={x.id}>
              {x.name}
            </option>
          ))}
        </select>
      </label>

      <label className="flex flex-col gap-1 text-xs text-text-muted">
        {t("Description")}
        <input
          value={descricao}
          data-testid="item-descricao"
          onChange={(e) => setDescricao(e.target.value)}
          className="rounded-md border border-border bg-surface-elevated p-2 text-sm text-text"
        />
      </label>

      <label className="flex flex-col gap-1 text-xs text-text-muted">
        {t("Value")}
        <input
          value={preco}
          inputMode="decimal"
          placeholder="0,00"
          data-testid="item-valor"
          onChange={(e) => setPreco(e.target.value)}
          className="w-28 rounded-md border border-border bg-surface-elevated p-2 text-sm text-text"
        />
      </label>

      <Button type="submit" disabled={!podeIncluir} data-testid="incluir-item">
        {t("Add")}
      </Button>
    </form>
  );
}

function Fechamento({
  formas,
  onFinalizar,
  onCancelar,
  pendente,
  temContato,
}: {
  formas: Forma[];
  onFinalizar: (corpo: Record<string, unknown>) => void;
  onCancelar: () => void;
  pendente: boolean;
  temContato: boolean;
}) {
  const t = useT();
  const [formaId, setFormaId] = useState("");
  const [pontos, setPontos] = useState("");
  const escolhida = formas.find((f) => f.id === formaId);

  // The loyalty point only exists when the tab has a customer: `loyalty_ledger`
  // requires `contact_id`, and offering the field on a standalone tab would be a control …
  const pontosNumero = Number(pontos);
  const pontosValidos = pontos === "" || (Number.isInteger(pontosNumero) && pontosNumero >= 0);

  return (
    <div className="flex flex-wrap items-end gap-2 border-t border-border pt-3">
      <label className="flex flex-col gap-1 text-xs text-text-muted">
        {t("Payment method")}
        <select
          value={formaId}
          data-testid="forma-de-pagamento"
          onChange={(e) => setFormaId(e.target.value)}
          className="rounded-md border border-border bg-surface-elevated p-2 text-sm text-text"
        >
          <option value="">{t("Choose")}</option>
          {formas.map((f) => (
            <option key={f.id} value={f.id}>
              {f.name}
            </option>
          ))}
        </select>
      </label>

      {temContato ? (
        <label className="flex flex-col gap-1 text-xs text-text-muted">
          {t("Loyalty points")}
          <input
            value={pontos}
            inputMode="numeric"
            placeholder="0"
            data-testid="pontos-de-fidelidade"
            onChange={(e) => setPontos(e.target.value)}
            className="w-24 rounded-md border border-border bg-surface-elevated p-2 text-sm text-text"
          />
        </label>
      ) : null}

      <Button
        onClick={() =>
          onFinalizar({
            payment_method_id: formaId,
            loyalty_points: temContato && pontos !== "" ? pontosNumero : 0,
          })
        }
        disabled={!formaId || pendente || !pontosValidos}
        data-testid="finalizar-comanda"
      >
        {t("Finalize")}
      </Button>

      <Button variant="ghost" onClick={onCancelar} data-testid="cancelar-comanda">
        {t("Cancel service order")}
      </Button>

      {/*
        The warning BEFORE the error. A method without an account makes closing fail with
        `forma_sem_conta`, which the person at the counter would discover with the customer
        in front of them. Here they see it before trying, and the text says where to fix it.
      */}
      {escolhida && !escolhida.account_id ? (
        <p className="w-full text-xs text-danger" data-testid="aviso-forma-sem-conta">
          {t(
            "This payment method doesn't have a destination account yet. Set it in Settings › Finance.",
          )}
        </p>
      ) : null}
    </div>
  );
}

function Estorno({
  onEstornar,
  pendente,
}: {
  onEstornar: (motivo: string) => void;
  pendente: boolean;
}) {
  const t = useT();
  const [motivo, setMotivo] = useState("");

  return (
    <form
      className="flex flex-wrap items-end gap-2 border-t border-border pt-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (motivo.trim().length < 3) return;
        onEstornar(motivo.trim());
        setMotivo("");
      }}
    >
      <label className="flex flex-1 flex-col gap-1 text-xs text-text-muted">
        {/*
          The reason is required by the route, and the label explains why: a reversal without
          a reason is a cash discrepancy no one can explain three months later.
        */}
        {t("Reason for the reversal")}
        <input
          value={motivo}
          data-testid="motivo-do-estorno"
          onChange={(e) => setMotivo(e.target.value)}
          className="rounded-md border border-border bg-surface-elevated p-2 text-sm text-text"
        />
      </label>
      <Button
        type="submit"
        variant="destructive"
        disabled={motivo.trim().length < 3 || pendente}
        data-testid="estornar-comanda"
      >
        {t("Reverse")}
      </Button>
    </form>
  );
}
