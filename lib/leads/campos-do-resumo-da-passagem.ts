/** OS CAMPOS DO CARD NO RESUMO DA PASSAGEM PARA HUMANO (issue #4303). */
import type { SupabaseClient } from "@supabase/supabase-js";

import { anexarCamposDoFunil, valorComRotulo } from "@/lib/automation/campos-do-render";
import { valorDoCampoDeMoeda } from "@/lib/leads/campo-de-moeda";
import { camposDoFunil, escopoDoCampo } from "@/lib/leads/campos-do-funil";
import type { CustomFieldDef } from "@/lib/schemas/settings";

/**
 * Os campos que o editor marcou para o resumo, na ordem em que o funil os
 * declara. Só do NEGÓCIO (é o card) e só tipos com valor no `custom_fields`.
 */
export function camposMarcadosNoResumo(settings: Record<string, unknown> | null | undefined): CustomFieldDef[] {
  return camposDoFunil(settings).filter(
    (campo) =>
      campo.mostrar_no_resumo_da_passagem === true &&
      escopoDoCampo(campo) === "negocio" &&
      campo.type !== "file",
  );
}

/** O mínimo de `pg.Pool` que a leitura do card usa. Tipado aqui para não arrastar `pg`. */
export interface LeitorDeLinhas {
  query<L extends Record<string, unknown>>(
    texto: string,
    valores?: readonly unknown[],
  ): Promise<{ rows: L[] }>;
}

/** O TEXTO do valor como o card o mostra — ou `null` para "não aparece". */
function textoDoValor(
  campo: CustomFieldDef,
  valor: unknown,
  contexto: Record<string, unknown>,
  moeda: string | null,
): string | null {
  if (valor === null || valor === undefined) return null;
  if (typeof valor === "boolean") return valor ? "Yes" : "No";
  const comRotulo = valorComRotulo(contexto, campo.key, valor);
  if (Array.isArray(comRotulo)) return null;
  if (typeof comRotulo === "number") {
    if (campo.type === "currency" && moeda !== null) return valorDoCampoDeMoeda(comRotulo, moeda);
    return String(comRotulo);
  }
  if (typeof comRotulo !== "string") return null;
  const texto = comRotulo.trim();
  return texto === "" ? null : texto;
}

/** Os pares `rótulo → valor` dos campos marcados que TÊM valor no card. */
export function camposDoCardParaResumo(
  settings: Record<string, unknown> | null | undefined,
  customFields: unknown,
  opcoes: { moeda?: string | null } = {},
): Record<string, string> {
  const saida: Record<string, string> = {};
  if (!customFields || typeof customFields !== "object" || Array.isArray(customFields)) return saida;
  const marcados = camposMarcadosNoResumo(settings);
  if (marcados.length === 0) return saida;

  const valores = customFields as Record<string, unknown>;
  // O contexto só carrega os campos marcados: `valorComRotulo` precisa das
  // opções das listas, e nada além disso.
  const contexto: Record<string, unknown> = {};
  anexarCamposDoFunil(contexto, marcados);
  const moeda = opcoes.moeda ?? null;

  for (const campo of marcados) {
    const texto = textoDoValor(campo, valores[campo.key], contexto, moeda);
    if (texto === null) continue;
    saida[campo.label] = texto;
  }
  return saida;
}

/** A linha do negócio que a leitura precisa — e a definição do funil dele. */
interface CardDoNegocio {
  pipeline_id: string | null;
  custom_fields: unknown;
}

/** Compõe o resumo a partir do card já lido. Silencioso por desenho: */
async function resumoDoCard(
  admin: SupabaseClient,
  organizationId: string,
  card: CardDoNegocio,
): Promise<Record<string, string>> {
  if (typeof card.pipeline_id !== "string") return {};
  try {
    const { data: funil } = await admin
      .from("crm_pipelines")
      .select("settings")
      .eq("organization_id", organizationId)
      .eq("id", card.pipeline_id)
      .maybeSingle();
    const settings = (funil as { settings?: Record<string, unknown> | null } | null)?.settings ?? null;
    if (camposMarcadosNoResumo(settings).length === 0) return {};

    // A moeda só é lida quando há campo marcado: é a formatação de `currency`.
    const { data: org } = await admin
      .from("organizations")
      .select("currency")
      .eq("id", organizationId)
      .maybeSingle();
    const moeda = (org as { currency?: string | null } | null)?.currency ?? null;

    return camposDoCardParaResumo(settings, card.custom_fields, { moeda });
  } catch {
    return {};
  }
}

/**
 * O resumo dos campos do CARD DA CONVERSA do contato — o negócio ABERTO mais
 * recente. UM card, nunca a soma de dois; ver a régua 2 no cabeçalho.
 */
export async function camposDoCardDoContato(
  admin: SupabaseClient,
  organizationId: string,
  contactId: string | null | undefined,
): Promise<Record<string, string>> {
  if (!contactId) return {};
  try {
    const { data } = await admin
      .from("crm_leads")
      .select("pipeline_id, custom_fields")
      .eq("organization_id", organizationId)
      .eq("contact_id", contactId)
      .eq("status", "open")
      .order("updated_at", { ascending: false })
      .order("id", { ascending: false })
      .limit(1)
      .maybeSingle();
    const card = data as CardDoNegocio | null;
    if (!card) return {};
    return await resumoDoCard(admin, organizationId, card);
  } catch {
    return {};
  }
}

/** O resumo dos campos de UM negócio declarado pela passagem (`leadId`). */
export async function camposDoCardDoLead(
  admin: SupabaseClient,
  organizationId: string,
  leadId: string | null | undefined,
): Promise<Record<string, string>> {
  if (!leadId) return {};
  try {
    const { data } = await admin
      .from("crm_leads")
      .select("pipeline_id, custom_fields")
      .eq("organization_id", organizationId)
      .eq("id", leadId)
      .maybeSingle();
    const card = data as CardDoNegocio | null;
    if (!card) return {};
    return await resumoDoCard(admin, organizationId, card);
  } catch {
    return {};
  }
}

/**
 * O resumo dos campos do card do CONTATO, pela porta do `pg.Pool` — o motor de
 * conversa não fala supabase-js.
 */
export async function camposDoCardDoContatoNoBanco(
  leitor: LeitorDeLinhas,
  organizationId: string,
  contactId: string | null | undefined,
): Promise<Record<string, string>> {
  if (!contactId) return {};
  try {
    const { rows } = await leitor.query<{
      settings: Record<string, unknown> | null;
      custom_fields: unknown;
      moeda: string | null;
    }>(
      `select p.settings as settings, l.custom_fields as custom_fields, o.currency as moeda
         from crm_leads l
         join crm_pipelines p on p.id = l.pipeline_id and p.organization_id = l.organization_id
         join organizations o on o.id = l.organization_id
        where l.organization_id = $1 and l.contact_id = $2 and l.status = 'open'
        order by l.updated_at desc, l.id desc
        limit 1`,
      [organizationId, contactId],
    );
    const card = rows[0];
    if (!card) return {};
    return camposDoCardParaResumo(card.settings, card.custom_fields, { moeda: card.moeda });
  } catch {
    return {};
  }
}
