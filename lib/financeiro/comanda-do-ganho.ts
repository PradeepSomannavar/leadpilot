/** A CONTA A RECEBER DO GANHO — #1477. */
import type { SupabaseClient } from "@supabase/supabase-js";

import { moedaDaOrganizacao } from "@/lib/catalogo/moeda-da-org";

import { percentualDoItem } from "./comissao-do-item";

/** O `target_kind` do vínculo com a comanda — valor que o CHECK já aceita. */
export const ALVO_DE_VINCULO_DA_COMANDA = "order" as const;

/** O `link_kind` da comanda aberta pelo ganho (coluna sem CHECK: vocabulário aqui). */
export const VINCULO_DE_COMANDA_NO_GANHO = "comanda_no_ganho" as const;

/** Como essa comanda nasceu, gravado no `metadata` do vínculo. */
export const ORIGEM_DA_COMANDA_DO_GANHO = "ganho_no_kanban" as const;

/** `sales.cancel_reason` da comanda vazia que perdeu a corrida do ganho. */
export const MOTIVO_DO_CANCELAMENTO_NA_CORRIDA = "corrida_do_ganho" as const;

export interface EntradaDaComandaDoGanho {
  organizationId: string;
  leadId: string;
  /** O contato do negócio; `null` é legítimo (comanda sem cliente). */
  contactId: string | null;
  /** `crm_leads.value_cents` — bigint, que o PostgREST pode devolver como texto. */
  valorCents?: number | string | null;
  /** A descrição do item, congelada na inclusão. NUNCA dado de pessoa: */
  descricao: string;
  /**
   * O atendente e o autor da comanda. No consumidor de `lead.won` é o
   * `owner_user_id` do negócio (o `event_log` não guarda ator), que pode ser …
   */
  userId: string | null;
}

export type DesfechoDaComandaDoGanho =
  | { estado: "ignorado"; motivo: "sem_valor_valido" }
  | { estado: "ja_existia"; comandaId: string }
  | { estado: "criado"; comandaId: string; numero: number; valorCents: number }
  | { estado: "falhou"; erro: string };

/**
 * `value_cents` é bigint. Aceito número inteiro positivo OU texto só com
 * dígitos (a forma que o PostgREST devolve bigint em algumas configurações) …
 */
function valorLancavel(bruto: unknown): number | null {
  if (typeof bruto === "number") {
    return Number.isInteger(bruto) && bruto > 0 ? bruto : null;
  }
  if (typeof bruto === "string" && /^\d+$/.test(bruto)) {
    const n = Number(bruto);
    return n > 0 ? n : null;
  }
  return null;
}

/**
 * Abre a comanda do negócio ganho e liga as duas pontas. Idempotente pelo
 * vínculo; nunca lança exceção para quem chamou.
 */
export async function comandaDoGanho(
  supabase: SupabaseClient,
  entrada: EntradaDaComandaDoGanho,
): Promise<DesfechoDaComandaDoGanho> {
  const valor = valorLancavel(entrada.valorCents);
  if (valor === null) return { estado: "ignorado", motivo: "sem_valor_valido" };

  // A trava ANTES de qualquer escrita: fechar de novo devolve o que já existe.
  const { data: vinculo, error: erroLeitura } = await supabase
    .from("crm_lead_links")
    .select("id, target_id")
    .eq("organization_id", entrada.organizationId)
    .eq("lead_id", entrada.leadId)
    .eq("target_kind", ALVO_DE_VINCULO_DA_COMANDA)
    .eq("link_kind", VINCULO_DE_COMANDA_NO_GANHO)
    .limit(1)
    .maybeSingle();
  if (erroLeitura) return { estado: "falhou", erro: `vínculo: ${erroLeitura.message}` };
  if (vinculo) {
    const comandaVinculada = String((vinculo as { target_id: string }).target_id);

    // O vínculo é gravado mesmo quando o insert do item falhou (de propósito:
    // duplicar dinheiro é pior que um item faltando).
    const { data: item, error: erroItemLeitura } = await supabase
      .from("sale_items")
      .select("id")
      .eq("organization_id", entrada.organizationId)
      .eq("sale_id", comandaVinculada)
      .limit(1)
      .maybeSingle();
    if (erroItemLeitura) {
      return { estado: "falhou", erro: `item (revision): ${erroItemLeitura.message}` };
    }
    if (item) return { estado: "ja_existia", comandaId: comandaVinculada };

    // A comanda nasceu sem item: o insert de antes falhou. Reinsere com o mesmo
    // valor, e a numeração sai da própria comanda — nada aqui é chute.
    const { data: linhaDaComanda, error: erroComandaLeitura } = await supabase
      .from("sales")
      .select("number, status")
      .eq("organization_id", entrada.organizationId)
      .eq("id", comandaVinculada)
      .maybeSingle();
    if (erroComandaLeitura || !linhaDaComanda) {
      return {
        estado: "falhou",
        erro: `tab (revision): ${erroComandaLeitura?.message ?? "linha não devolvida"}`,
      };
    }
    // Só uma comanda ABERTA recebe o item. Se o operador já finalizou ou
    // cancelou aquela comanda vazia, foi decisão dele:
    const { number: numeroDaLinha, status } = linhaDaComanda as { number: number; status: string };
    if (status !== "open") return { estado: "ja_existia", comandaId: comandaVinculada };
    const numeroRecuperado = Number(numeroDaLinha);

    const { error: erroItemRetentado } = await supabase
      .from("sale_items")
      .insert({
        organization_id: entrada.organizationId,
        sale_id: comandaVinculada,
        description: entrada.descricao,
        quantity: 1,
        unit_price_cents: valor,
        total_cents: valor,
        attendant_user_id: entrada.userId,
        commission_percent: await percentualDoItem(supabase, entrada.organizationId, {
          attendantUserId: entrada.userId,
          eventTypeId: null,
        }),
      })
      .select("id")
      .single();
    if (erroItemRetentado) {
      return { estado: "falhou", erro: `item (retry): ${erroItemRetentado.message}` };
    }
    return {
      estado: "criado",
      comandaId: comandaVinculada,
      numero: numeroRecuperado,
      valorCents: valor,
    };
  }

  const { data: numero, error: erroNumero } = await supabase.rpc("fn_proximo_numero_de_comanda", {
    p_org: entrada.organizationId,
  });
  if (erroNumero || numero === null || numero === undefined) {
    return { estado: "falhou", erro: `numeração: ${erroNumero?.message ?? "no number"}` };
  }

  // A MOEDA VEM DA ORGANIZAÇÃO, nunca do corpo (#2160) — mesma fonte da rota de
  // comanda: ler de outro lugar é como uma tela passa a mostrar R$ ao lado de €.
  const moeda = await moedaDaOrganizacao(supabase, entrada.organizationId);

  const { data: comanda, error: erroComanda } = await supabase
    .from("sales")
    .insert({
      organization_id: entrada.organizationId,
      number: Number(numero),
      contact_id: entrada.contactId ?? null,
      appointment_id: null,
      attendant_user_id: entrada.userId,
      created_by_user_id: entrada.userId,
      currency: moeda,
    })
    .select("id, number")
    .single();
  if (erroComanda || !comanda) {
    return { estado: "falhou", erro: `comanda: ${erroComanda?.message ?? "row not returned"}` };
  }
  const comandaId = String((comanda as { id: string }).id);
  const numeroDaComanda = Number((comanda as { number: number }).number);

  // O índice único parcial da migration 0582 fecha a corrida entre o worker e o
  // `drain-loop` (#2475, item 2):
  const { error: erroVinculo } = await supabase
    .from("crm_lead_links")
    .insert({
      organization_id: entrada.organizationId,
      lead_id: entrada.leadId,
      target_kind: ALVO_DE_VINCULO_DA_COMANDA,
      target_id: comandaId,
      link_kind: VINCULO_DE_COMANDA_NO_GANHO,
      created_by_user_id: entrada.userId,
      metadata: {
        origem: ORIGEM_DA_COMANDA_DO_GANHO,
        value_cents: valor,
        currency: moeda,
        number: numeroDaComanda,
        // Sem o título do negócio: o vínculo já aponta para o lead, e uma cópia
        // aqui ficaria fora da cascata de redact (ver `descricao`).
      },
    })
    .select("id")
    .single();
  if (erroVinculo) {
    // 23505 = o índice novo pegou a corrida: outra instância venceu.
    if (erroVinculo.code === "23505") {
      // A comanda que ESTA instância acabou de abrir ficou sem vínculo e sem
      // item:
      const { error: erroCancelamento } = await supabase
        .from("sales")
        .update({
          status: "cancelled",
          cancelled_at: new Date().toISOString(),
          cancel_reason: MOTIVO_DO_CANCELAMENTO_NA_CORRIDA,
        })
        .eq("organization_id", entrada.organizationId)
        .eq("id", comandaId)
        .eq("status", "open");
      if (erroCancelamento) {
        // Devolver `falhou` registra o erro no desfecho; a repetição do dreno
        // acha o vínculo da vencedora e converge para `ja_existia`.
        return {
          estado: "falhou",
          erro: `race lost; empty tab ${comandaId} not canceled: ${erroCancelamento.message}`,
        };
      }
      const { data: vencedora } = await supabase
        .from("crm_lead_links")
        .select("target_id")
        .eq("organization_id", entrada.organizationId)
        .eq("lead_id", entrada.leadId)
        .eq("target_kind", ALVO_DE_VINCULO_DA_COMANDA)
        .eq("link_kind", VINCULO_DE_COMANDA_NO_GANHO)
        .limit(1)
        .maybeSingle();
      if (vencedora) {
        return { estado: "ja_existia", comandaId: String(vencedora.target_id) };
      }
    }
    return { estado: "falhou", erro: `vínculo: ${erroVinculo.message}` };
  }

  // O item leva o VALOR. Comanda aberta sem item tem total derivado zero e a
  // tela de Comandas mostraria R$ 0,00 para um negócio de mil — o número errado …
  const { error: erroItem } = await supabase
    .from("sale_items")
    .insert({
      organization_id: entrada.organizationId,
      sale_id: comandaId,
      description: entrada.descricao,
      quantity: 1,
      unit_price_cents: valor,
      total_cents: valor,
      attendant_user_id: entrada.userId,
      commission_percent: await percentualDoItem(supabase, entrada.organizationId, {
        attendantUserId: entrada.userId,
        eventTypeId: null,
      }),
    })
    .select("id")
    .single();
  if (erroItem) {
    return { estado: "falhou", erro: `item: ${erroItem.message}` };
  }

  return { estado: "criado", comandaId, numero: numeroDaComanda, valorCents: valor };
}
