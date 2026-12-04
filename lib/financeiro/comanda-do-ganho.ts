
import type { SupabaseClient } from "@supabase/supabase-js";

import { organizationCurrency } from "@/lib/catalogo/moeda-da-org";

import { percentualDoItem } from "./comissao-do-item";


export const ALVO_DE_VINCULO_DA_COMANDA = "order" as const;


export const VINCULO_DE_COMANDA_NO_GANHO = "comanda_no_ganho" as const;


export const ORIGEM_DA_COMANDA_DO_GANHO = "ganho_no_kanban" as const;


export const MOTIVO_DO_CANCELAMENTO_NA_CORRIDA = "corrida_do_ganho" as const;

export interface EntradaDaComandaDoGanho {
  organizationId: string;
  leadId: string;

  contactId: string | null;

  valorCents?: number | string | null;

  descricao: string;

  userId: string | null;
}

export type DesfechoDaComandaDoGanho =
  | { estado: "ignorado"; motivo: "sem_valor_valido" }
  | { estado: "ja_existia"; comandaId: string }
  | { estado: "criado"; comandaId: string; numero: number; valorCents: number }
  | { estado: "falhou"; erro: string };


function valuePostable(raw: unknown): number | null {
  if (typeof raw === "number") {
    return Number.isInteger(raw) && raw > 0 ? raw : null;
  }
  if (typeof raw === "string" && /^\d+$/.test(raw)) {
    const n = Number(raw);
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
  input: EntradaDaComandaDoGanho,
): Promise<DesfechoDaComandaDoGanho> {
  const value = valuePostable(input.valorCents);
  if (value === null) return { estado: "ignorado", motivo: "sem_valor_valido" };


  const { data: link, error: errorRead } = await supabase
    .from("crm_lead_links")
    .select("id, target_id")
    .eq("organization_id", input.organizationId)
    .eq("lead_id", input.leadId)
    .eq("target_kind", ALVO_DE_VINCULO_DA_COMANDA)
    .eq("link_kind", VINCULO_DE_COMANDA_NO_GANHO)
    .limit(1)
    .maybeSingle();
  if (errorRead) return { estado: "falhou", erro: `vínculo: ${errorRead.message}` };
  if (link) {
    const orderLinked = String((link as { target_id: string }).target_id);



    const { data: item, error: errorItemRead } = await supabase
      .from("sale_items")
      .select("id")
      .eq("organization_id", input.organizationId)
      .eq("sale_id", orderLinked)
      .limit(1)
      .maybeSingle();
    if (errorItemRead) {
      return { estado: "falhou", erro: `item (revision): ${errorItemRead.message}` };
    }
    if (item) return { estado: "ja_existia", comandaId: orderLinked };



    const { data: rowFromOrder, error: errorOrderRead } = await supabase
      .from("sales")
      .select("number, status")
      .eq("organization_id", input.organizationId)
      .eq("id", orderLinked)
      .maybeSingle();
    if (errorOrderRead || !rowFromOrder) {
      return {
        estado: "falhou",
        erro: `tab (revision): ${errorOrderRead?.message ?? "linha não devolvida"}`,
      };
    }


    const { number: numberFromRow, status } = rowFromOrder as { number: number; status: string };
    if (status !== "open") return { estado: "ja_existia", comandaId: orderLinked };
    const numberRecovered = Number(numberFromRow);

    const { error: errorItemRetried } = await supabase
      .from("sale_items")
      .insert({
        organization_id: input.organizationId,
        sale_id: orderLinked,
        description: input.descricao,
        quantity: 1,
        unit_price_cents: value,
        total_cents: value,
        attendant_user_id: input.userId,
        commission_percent: await percentualDoItem(supabase, input.organizationId, {
          attendantUserId: input.userId,
          eventTypeId: null,
        }),
      })
      .select("id")
      .single();
    if (errorItemRetried) {
      return { estado: "falhou", erro: `item (retry): ${errorItemRetried.message}` };
    }
    return {
      estado: "criado",
      comandaId: orderLinked,
      numero: numberRecovered,
      valorCents: value,
    };
  }

  const { data: numberLocal, error: errorNumber } = await supabase.rpc("fn_proximo_numero_de_comanda", {
    p_org: input.organizationId,
  });
  if (errorNumber || numberLocal === null || numberLocal === undefined) {
    return { estado: "falhou", erro: `numeração: ${errorNumber?.message ?? "no number"}` };
  }



  const currencyLocal = await organizationCurrency(supabase, input.organizationId);

  const { data: order, error: errorOrder } = await supabase
    .from("sales")
    .insert({
      organization_id: input.organizationId,
      number: Number(numberLocal),
      contact_id: input.contactId ?? null,
      appointment_id: null,
      attendant_user_id: input.userId,
      created_by_user_id: input.userId,
      currency: currencyLocal,
    })
    .select("id, number")
    .single();
  if (errorOrder || !order) {
    return { estado: "falhou", erro: `comanda: ${errorOrder?.message ?? "row not returned"}` };
  }
  const orderId = String((order as { id: string }).id);
  const numberFromOrder = Number((order as { number: number }).number);



  const { error: errorLink } = await supabase
    .from("crm_lead_links")
    .insert({
      organization_id: input.organizationId,
      lead_id: input.leadId,
      target_kind: ALVO_DE_VINCULO_DA_COMANDA,
      target_id: orderId,
      link_kind: VINCULO_DE_COMANDA_NO_GANHO,
      created_by_user_id: input.userId,
      metadata: {
        origem: ORIGEM_DA_COMANDA_DO_GANHO,
        value_cents: value,
        currency: currencyLocal,
        number: numberFromOrder,
        // Sem o título do negócio: o vínculo já aponta para o lead, e uma cópia
        // aqui ficaria fora da cascata de redact (ver `descricao`).
      },
    })
    .select("id")
    .single();
  if (errorLink) {

    if (errorLink.code === "23505") {


      const { error: errorCancellation } = await supabase
        .from("sales")
        .update({
          status: "cancelled",
          cancelled_at: new Date().toISOString(),
          cancel_reason: MOTIVO_DO_CANCELAMENTO_NA_CORRIDA,
        })
        .eq("organization_id", input.organizationId)
        .eq("id", orderId)
        .eq("status", "open");
      if (errorCancellation) {


        return {
          estado: "falhou",
          erro: `race lost; empty tab ${orderId} not canceled: ${errorCancellation.message}`,
        };
      }
      const { data: winner } = await supabase
        .from("crm_lead_links")
        .select("target_id")
        .eq("organization_id", input.organizationId)
        .eq("lead_id", input.leadId)
        .eq("target_kind", ALVO_DE_VINCULO_DA_COMANDA)
        .eq("link_kind", VINCULO_DE_COMANDA_NO_GANHO)
        .limit(1)
        .maybeSingle();
      if (winner) {
        return { estado: "ja_existia", comandaId: String(winner.target_id) };
      }
    }
    return { estado: "falhou", erro: `vínculo: ${errorLink.message}` };
  }



  const { error: errorItem } = await supabase
    .from("sale_items")
    .insert({
      organization_id: input.organizationId,
      sale_id: orderId,
      description: input.descricao,
      quantity: 1,
      unit_price_cents: value,
      total_cents: value,
      attendant_user_id: input.userId,
      commission_percent: await percentualDoItem(supabase, input.organizationId, {
        attendantUserId: input.userId,
        eventTypeId: null,
      }),
    })
    .select("id")
    .single();
  if (errorItem) {
    return { estado: "falhou", erro: `item: ${errorItem.message}` };
  }

  return { estado: "criado", comandaId: orderId, numero: numberFromOrder, valorCents: value };
}
