// lib/propostas/documento/negocio-do-documento.ts

import type { SupabaseClient } from "@supabase/supabase-js";

import { attachPipelineFields, valueWithLabel } from "@/lib/automation/campos-do-render";
import { withoutCurrency, currencyFieldValue } from "@/lib/leads/campo-de-moeda";
import { pipelineFields, fieldsByScope } from "@/lib/leads/campos-do-funil";
import { formatCents, parseReaisToCents } from "@/lib/money";
import type { CustomFieldDef } from "@/lib/schemas/settings";
import { nomesDosAtendentesCom } from "@/lib/users/nome-do-atendente";

import { CHAVES_FIXAS_DO_NEGOCIO, rotulosDoNegocio } from "./rotulos-das-variaveis";


export interface NegocioDoDocumento {
  /** `{{lead.<chave>}}` já formatado pelo tipo; chave vazia NÃO aparece. */
  dados: Record<string, unknown>;

  rotulos: Record<string, string>;
}


export interface NegocioParaDocumento {
  titulo: string | null;
  etapa: string | null;
  responsavel_nome: string | null;
  responsavel_telefone: string | null;

  moeda: string | null;
  custom_fields: unknown;
}


function textWithContent(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const clean = value.trim();
  return clean === "" ? null : clean;
}

/** O `custom_fields` como record tolerante — lixo vira objeto vazio. */
function fieldsStored(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}


function dayMonthYear(value: string): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());
  if (!m) return null;
  const [year, month, day] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const data = new Date(Date.UTC(year, month - 1, day));
  const exists =
    data.getUTCFullYear() === year && data.getUTCMonth() === month - 1 && data.getUTCDate() === day;
  return exists ? `${m[3]}/${m[2]}/${m[1]}` : null;
}


function currencyOfText(value: string, currency: string): string | null {
  const cents = parseReaisToCents(withoutCurrency(value, currency), currency);
  return cents === null ? null : formatCents(cents, currency);
}

/** O valor de UM campo, pelo TIPO declarado no funil — ou `null` para vazio. */
function textOfField(
  field: CustomFieldDef,
  value: unknown,
  context: Record<string, unknown>,
  currency: string,
): string | null {
  if (value === null || value === undefined) return null;
  if (Array.isArray(value) && value.length === 0) return null;

  switch (field.type) {
    case "currency": {
      if (typeof value === "number" && Number.isFinite(value)) return currencyFieldValue(value, currency);
      if (typeof value === "string") return currencyOfText(value, currency) ?? textWithContent(value);
      return null;
    }
    case "date": {
      if (typeof value !== "string") return null;
      return dayMonthYear(value) ?? textWithContent(value);
    }
    case "boolean": {
      if (typeof value === "boolean") return value ? "Yes" : "No";

      const text = textWithContent(value);
      if (text === "true") return "Yes";
      if (text === "false") return "No";
      return text;
    }
    case "select":
    case "multiselect":
    case "searchable_select": {
      const withLabel = valueWithLabel(context, field.key, value);
      if (Array.isArray(withLabel)) {
        const list = withLabel.filter((item): item is string => typeof item === "string" && item.trim() !== "");
        return list.length > 0 ? list.join(", ") : null;
      }
      return textWithContent(withLabel);
    }
    case "number": {
      if (typeof value === "number" && Number.isFinite(value)) return String(value);
      return textWithContent(value);
    }
    default:
      return textWithContent(value);
  }
}

/**
 * O objeto `lead` do dataset — PURO, para o comportamento ser testável sem
 * banco. As chaves vazias ficam de fora de propósito:
 */
export function dadosDoNegocio(
  deal: NegocioParaDocumento,
  settings: Record<string, unknown> | null | undefined,
  currencyOfProposal: string,
): Record<string, unknown> {
  const output: Record<string, unknown> = {};

  const title = textWithContent(deal.titulo);
  if (title !== null) output.titulo = title;
  const stage = textWithContent(deal.etapa);
  if (stage !== null) output.etapa = stage;
  const assigneeName = textWithContent(deal.responsavel_nome);
  if (assigneeName !== null) output.responsavel_nome = assigneeName;
  const assigneePhone = textWithContent(deal.responsavel_telefone);
  if (assigneePhone !== null) output.responsavel_telefone = assigneePhone;

  const stored = fieldsStored(deal.custom_fields);
  const declared = fieldsByScope(pipelineFields(settings), "negocio").filter(


    (field) => field.type !== "file" && !CHAVES_FIXAS_DO_NEGOCIO.has(field.key),
  );

  const context: Record<string, unknown> = {};
  attachPipelineFields(context, declared);



  const currency = textWithContent(deal.moeda) ?? currencyOfProposal;

  for (const field of declared) {
    const text = textOfField(field, stored[field.key], context, currency);
    if (text !== null) output[field.key] = text;
  }



  for (const [key, value] of Object.entries(stored)) {
    if (Object.hasOwn(output, key)) continue;
    if (CHAVES_FIXAS_DO_NEGOCIO.has(key)) continue;
    if (declared.some((field) => field.key === key)) continue;
    const text = Array.isArray(value)
      ? value.filter((item) => typeof item === "string" && item.trim() !== "").join(", ")
      : textWithContent(value) ?? (typeof value === "number" && Number.isFinite(value) ? String(value) : null);
    if (text !== null && text !== "") output[key] = text;
  }

  return output;
}

/** O `settings` do funil, filtrado pela organização; `null` quando ilegível. */
async function settingsOfPipeline(
  db: SupabaseClient,
  organizationId: string,
  pipelineId: string | null,
): Promise<Record<string, unknown> | null> {
  if (!pipelineId) return null;
  const { data } = await db
    .from("crm_pipelines")
    .select("settings")
    .eq("organization_id", organizationId)
    .eq("id", pipelineId)
    .maybeSingle();
  const settings = (data as { settings?: unknown } | null)?.settings;
  return settings && typeof settings === "object" && !Array.isArray(settings)
    ? (settings as Record<string, unknown>)
    : null;
}

/** O nome da ETAPA do card, filtrado pela organização. */
async function stageName(
  db: SupabaseClient,
  organizationId: string,
  stageId: string | null,
): Promise<string | null> {
  if (!stageId) return null;
  const { data } = await db
    .from("crm_stages")
    .select("name")
    .eq("organization_id", organizationId)
    .eq("id", stageId)
    .maybeSingle();
  return textWithContent((data as { name?: unknown } | null)?.name);
}

/**
 * O WhatsApp do responsável — `user_organizations.whatsapp_e164`, o único
 * telefone de um membro que o produto guarda (o mesmo número do aviso de caso).
 */
async function whatsappOfAssignee(
  db: SupabaseClient,
  organizationId: string,
  userId: string | null,
): Promise<string | null> {
  if (!userId) return null;
  const { data } = await db
    .from("user_organizations")
    .select("whatsapp_e164")
    .eq("organization_id", organizationId)
    .eq("user_id", userId)
    .maybeSingle();
  return textWithContent((data as { whatsapp_e164?: unknown } | null)?.whatsapp_e164);
}

interface RowOfDeal {
  title?: unknown;
  stage_id?: unknown;
  owner_user_id?: unknown;
  pipeline_id?: unknown;
  custom_fields?: unknown;
  currency?: unknown;
}


export async function lerNegocioDoDocumento(
  db: SupabaseClient,
  organizationId: string,
  leadId: string | null | undefined,
  currencyOfProposal: string,
): Promise<NegocioDoDocumento | null> {
  if (!leadId) return null;
  try {
    const { data, error } = await db
      .from("crm_leads")
      .select("title, stage_id, owner_user_id, pipeline_id, custom_fields, currency")
      .eq("organization_id", organizationId)
      .eq("id", leadId)
      .maybeSingle();
    if (error) return null;
    const row = (data ?? null) as RowOfDeal | null;
    if (!row) return null;

    const pipelineId = textWithContent(row.pipeline_id);
    const stageId = textWithContent(row.stage_id);
    const userId = textWithContent(row.owner_user_id);

    const [settings, stage, names, phone] = await Promise.all([
      settingsOfPipeline(db, organizationId, pipelineId),
      stageName(db, organizationId, stageId),
      userId ? nomesDosAtendentesCom(db, organizationId, [userId]) : Promise.resolve(new Map<string, string | null>()),
      whatsappOfAssignee(db, organizationId, userId),
    ]);

    const deal: NegocioParaDocumento = {
      titulo: textWithContent(row.title),
      etapa: stage,
      responsavel_nome: userId ? (names.get(userId) ?? null) : null,
      responsavel_telefone: phone,
      moeda: textWithContent(row.currency),
      custom_fields: row.custom_fields,
    };

    return {
      dados: dadosDoNegocio(deal, settings, currencyOfProposal),
      rotulos: rotulosDoNegocio(fieldsByScope(pipelineFields(settings), "negocio")),
    };
  } catch {


    return null;
  }
}
