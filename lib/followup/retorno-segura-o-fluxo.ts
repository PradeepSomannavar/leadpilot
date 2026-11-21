/** O RETORNO AGENDADO SEGURA O FLUXO DE SILÊNCIO. */
import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * Menor espera depois de um retorno, qualquer que seja o gatilho do fluxo. É a
 * proteção da issue #2907:
 */
export const PISO_DA_FOLGA_DEPOIS_DO_RETORNO_MS = 4 * 3_600_000;

/** Quanto o fluxo de silêncio espera DEPOIS do retorno antes de falar: */
export function folgaDepoisDoRetorno(gatilhoMinutos: number): number {
  return Math.max(gatilhoMinutos * 60_000, PISO_DA_FOLGA_DEPOIS_DO_RETORNO_MS);
}

export function reavaliarDepoisDoRetorno(quandoDoRetorno: string, gatilhoMinutos: number): string {
  return new Date(Date.parse(quandoDoRetorno) + folgaDepoisDoRetorno(gatilhoMinutos)).toISOString();
}

function retornosVivos(admin: SupabaseClient, orgId: string) {
  return admin
    .from("cron_jobs")
    .select("contact_id, next_run_at")
    .eq("organization_id", orgId)
    .eq("kind", "at")
    .eq("job_kind", "followup_turn")
    .eq("enabled", true)
    .is("cancelled_at", null)
    .is("payload->>followup_enrollment_id", null);
}

/** Contatos da organização com retorno vivo — a varredura de silêncio os pula. */
export async function contatosComRetornoVivo(admin: SupabaseClient, orgId: string): Promise<Set<string>> {
  const { data, error } = await retornosVivos(admin, orgId);
  if (error) throw new Error(`retorno_vivo_query_failed: ${error.message}`);
  const ids = new Set<string>();
  for (const row of (data ?? []) as Array<{ contact_id: string | null }>) {
    if (row.contact_id) ids.add(row.contact_id);
  }
  return ids;
}

/**
 * Retornos one-shot JÁ EXECUTADOS dentro da folga — a mesma linha de `cron_jobs`,
 * uma janela depois.
 */
function retornosJaDisparados(admin: SupabaseClient, orgId: string, folgaMs: number, agora: Date) {
  return admin
    .from("cron_jobs")
    .select("contact_id, next_run_at")
    .eq("organization_id", orgId)
    .eq("kind", "at")
    .eq("job_kind", "followup_turn")
    .eq("enabled", false)
    .is("cancelled_at", null)
    .is("last_error", null)
    .is("payload->>followup_enrollment_id", null)
    .lte("next_run_at", agora.toISOString())
    .gt("next_run_at", new Date(agora.getTime() - folgaMs).toISOString());
}

/** Contatos que o retorno AINDA segura: o vivo e o recém-executado. */
export async function contatosQueORetornoSegura(
  admin: SupabaseClient,
  orgId: string,
  folgaMs: number,
  agora: Date = new Date(),
): Promise<Set<string>> {
  const segura = await contatosComRetornoVivo(admin, orgId);
  const { data, error } = await retornosJaDisparados(admin, orgId, folgaMs, agora);
  if (error) throw new Error(`retorno_disparado_query_failed: ${error.message}`);
  const fim = agora.getTime();
  const corte = fim - folgaMs;
  for (const row of (data ?? []) as Array<{ contact_id: string | null; next_run_at: string }>) {
    if (!row.contact_id) continue;
    const quando = Date.parse(row.next_run_at);
    if (Number.isNaN(quando)) continue;
    // A mesma janela da consulta, refeita aqui: o PostgREST já corta, e uma data
    // torta que escapasse dele não pode segurar o fluxo deste contato para sempre.
    if (quando > fim || quando <= corte) continue;
    segura.add(row.contact_id);
  }
  return segura;
}

/**
 * Quando dispara o retorno vivo MAIS TARDIO do contato, ou `null` sem retorno.
 * O mais tardio porque é depois dele que o fluxo pode voltar a falar.
 */
export async function quandoDoRetornoVivo(
  admin: SupabaseClient,
  orgId: string,
  contactId: string,
): Promise<string | null> {
  const { data, error } = await retornosVivos(admin, orgId)
    .eq("contact_id", contactId)
    .order("next_run_at", { ascending: false })
    .limit(1);
  if (error) throw new Error(`retorno_vivo_query_failed: ${error.message}`);
  const row = (data ?? [])[0] as { next_run_at: string } | undefined;
  return row?.next_run_at ?? null;
}
