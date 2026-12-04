
import type { SupabaseClient } from "@supabase/supabase-js";

import { organizationCurrency } from "@/lib/catalogo/moeda-da-org";
import { moduloLigado } from "@/lib/instalacao/modulos";
import { recorrenciaNoGanhoLigada } from "@/lib/schemas/settings";


export const DIRECAO_DA_RECORRENCIA_DO_NEGOCIO = "in" as const;

export interface EntradaDaRecorrenciaDoNegocio {
  organizationId: string;
  leadId: string;

  pipelineId: string | null;

  valorCents?: number | string | null;

  criadoEm: string | null;

  userId: string | null;

  meses?: number | null;
}

export type DesfechoDaRecorrenciaDoNegocio =
  | { estado: "criado"; recorrenciaId: string; valorCents: number; diaDoMes: number }
  | { estado: "ja_existia"; recorrenciaId: string | null }
  | { estado: "reativado"; recorrenciaId: string }
  /** A equipe desligou o molde à mão: o ganho não passa por cima. */
  | { estado: "desligado_pela_equipe"; recorrenciaId: string }
  | {
      estado: "ignorado";
      motivo:
        | "sem_valor_valido"
        | "opcao_desligada"
        | "modulo_financeiro_nao_instalado"
        | "sem_conta_financeira";
    }
  | { estado: "falhou"; erro: string };

export type DesfechoDaDesativacao =
  | { estado: "desativado"; recorrenciaId: string }
  | { estado: "nada_a_desativar" }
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


export function diaDoMesDoNegocio(createdIn: string | null): number {
  if (!createdIn) return 1;
  const data = new Date(createdIn);
  const day = data.getUTCDate();
  return Number.isFinite(day) && day >= 1 && day <= 31 ? day : 1;
}


export function fimDaRecorrencia(
  months: number | null | undefined,
  dayOfMonth: number,
  now: Date = new Date(),
): string | null {
  if (typeof months !== "number" || !Number.isInteger(months) || months < 1) return null;

  const target = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + months - 1, 1));
  const year = target.getUTCFullYear();
  const month = target.getUTCMonth() + 1;
  const dayLocal = Math.min(dayOfMonth, new Date(Date.UTC(year, month, 0)).getUTCDate());
  return `${year}-${String(month).padStart(2, "0")}-${String(dayLocal).padStart(2, "0")}`;
}

/**
 * Cria o molde recorrente do negócio ganho. Idempotente; nunca lança exceção
 * para quem chamou.
 */
export async function recorrenciaDoNegocio(
  supabase: SupabaseClient,
  input: EntradaDaRecorrenciaDoNegocio,
): Promise<DesfechoDaRecorrenciaDoNegocio> {
  const value = valuePostable(input.valorCents);
  if (value === null) return { estado: "ignorado", motivo: "sem_valor_valido" };



  const { data: org } = await supabase
    .from("organizations")
    .select("settings")
    .eq("id", input.organizationId)
    .maybeSingle();
  if (!recorrenciaNoGanhoLigada((org as { settings?: unknown } | null)?.settings)) {
    return { estado: "ignorado", motivo: "opcao_desligada" };
  }


  if (!(await moduloLigado(supabase, "financeiro"))) {
    return { estado: "ignorado", motivo: "modulo_financeiro_nao_instalado" };
  }

  const dayOfMonthLocal = diaDoMesDoNegocio(input.criadoEm);
  const end = fimDaRecorrencia(input.meses, dayOfMonthLocal);



  const { data: existing, error: errorRead } = await supabase
    .from("recurring_entries")
    .select("id, is_active, desativada_pela_perda")
    .eq("organization_id", input.organizationId)
    .eq("crm_lead_id", input.leadId)
    .limit(1)
    .maybeSingle();
  if (errorRead) return { estado: "falhou", erro: `molde: ${errorRead.message}` };
  if (existing) {
    const template = existing as { id: string; is_active?: boolean; desativada_pela_perda?: boolean };
    if (template.is_active !== false) return { estado: "ja_existia", recorrenciaId: String(template.id) };


    if (template.desativada_pela_perda !== true) {
      return { estado: "desligado_pela_equipe", recorrenciaId: String(template.id) };
    }


    const { error: errorReactivates } = await supabase
      .from("recurring_entries")
      .update({
        is_active: true,
        desativada_pela_perda: false,
        amount_cents: value,
        ends_on: end,
        updated_at: new Date().toISOString(),
      })
      .eq("id", template.id)
      .eq("organization_id", input.organizationId);
    if (errorReactivates) return { estado: "falhou", erro: `molde: ${errorReactivates.message}` };
    return { estado: "reativado", recorrenciaId: String(template.id) };
  }

  const { data: account, error: accountError } = await supabase
    .from("financial_accounts")
    .select("id")
    .eq("organization_id", input.organizationId)
    .eq("is_active", true)
    .order("created_at", { ascending: true })
    .limit(1)
    .maybeSingle();
  if (accountError) return { estado: "falhou", erro: `conta: ${accountError.message}` };
  if (!account) return { estado: "ignorado", motivo: "sem_conta_financeira" };



  const { data: pipeline } = await supabase
    .from("crm_pipelines")
    .select("name")
    .eq("id", input.pipelineId ?? "")
    .eq("organization_id", input.organizationId)
    .maybeSingle();
  const nameOfPipeline = (pipeline as { name?: unknown } | null)?.name;
  const description =
    typeof nameOfPipeline === "string" && nameOfPipeline.trim()
      ? `Recurrence · ${nameOfPipeline.trim()}`
      : "Deal recurrence";

  const { data: created, error: errorInsert } = await supabase
    .from("recurring_entries")
    .insert({
      organization_id: input.organizationId,
      crm_lead_id: input.leadId,
      name: description,
      account_id: (account as { id: string }).id,
      direction: DIRECAO_DA_RECORRENCIA_DO_NEGOCIO,
      amount_cents: value,
      currency: await organizationCurrency(supabase, input.organizationId),
      day_of_month: dayOfMonthLocal,
      ends_on: end,
      is_active: true,
      created_by_user_id: input.userId,
    })
    .select("id")
    .maybeSingle();

  if (errorInsert) {


    if (errorInsert.code === "23505") return { estado: "ja_existia", recorrenciaId: null };
    return { estado: "falhou", erro: `molde: ${errorInsert.message}` };
  }
  if (!created) return { estado: "falhou", erro: "template: insert with no return" };

  return {
    estado: "criado",
    recorrenciaId: String((created as { id: string }).id),
    valorCents: value,
    diaDoMes: dayOfMonthLocal,
  };
}


export async function desativaRecorrenciaDoNegocio(
  supabase: SupabaseClient,
  inputLocal: { organizationId: string; leadId: string },
): Promise<DesfechoDaDesativacao> {
  const { data: disabled, error } = await supabase
    .from("recurring_entries")
    // A marca diz ao re-ganho que foi a PERDA quem desligou (e não a equipe).
    .update({ is_active: false, desativada_pela_perda: true, updated_at: new Date().toISOString() })
    .eq("organization_id", inputLocal.organizationId)
    .eq("crm_lead_id", inputLocal.leadId)
    .eq("is_active", true)
    .select("id");

  if (error) return { estado: "falhou", erro: `molde: ${error.message}` };
  const [first] = (disabled ?? []) as Array<{ id: string }>;
  if (!first) return { estado: "nada_a_desativar" };
  return { estado: "desativado", recorrenciaId: String(first.id) };
}
