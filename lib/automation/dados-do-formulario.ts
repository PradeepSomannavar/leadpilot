import type { OrigemDaAbordagem } from "@/lib/agent-engine/agent/abordagem-de-formulario";

import type { ActionCtx } from "@/lib/automation/types";
import { camposDoFunil } from "@/lib/leads/campos-do-funil";

export interface DadosParaAbordagem {
  dados: Record<string, string>;
  origem: string | null;
  origemDaAbordagem: OrigemDaAbordagem;
}


const CONTACT_FIELDS: Record<string, string> = {
  name: "Name",
  display_name: "Name",
  phone_number: "Phone",
  email: "Email",
};

function text(value: unknown): string | null {
  if (typeof value === "string" && value.trim()) return value.trim();
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  return null;
}

function add(
  destination: Record<string, string>,
  origin: Record<string, unknown> | null | undefined,
  labels?: Map<string, string>,
): void {
  if (!origin) return;
  for (const [key, value] of Object.entries(origin)) {
    const v = text(value);
    if (v === null) continue;


    const name = labels?.get(key) ?? key;
    if (!(name in destination)) destination[name] = v;
  }
}


async function pipelineLabels(ctx: ActionCtx, pipelineId: string | undefined): Promise<Map<string, string>> {
  const labels = new Map<string, string>();
  if (!pipelineId) return labels;
  const { data } = await ctx.admin
    .from("crm_pipelines")
    .select("settings")
    .eq("organization_id", ctx.organizationId)
    .eq("id", pipelineId)
    .maybeSingle();
  const settings = (data as { settings?: Record<string, unknown> | null } | null)?.settings ?? null;
  for (const fieldLocal of camposDoFunil(settings)) labels.set(fieldLocal.key, fieldLocal.label);
  return labels;
}


/**
 * O contato, pela allowlist. Itera os campos PERMITIDOS, não os presentes —
 * é o que faz uma coluna nova em `contacts` (amanhã) não vazar sozinha para o …
 */
function addContact(
  destination: Record<string, string>,
  contactLocal: Record<string, unknown> | null | undefined,
): void {
  if (!contactLocal) return;
  for (const [column, label] of Object.entries(CONTACT_FIELDS)) {
    const v = text(contactLocal[column]);
    if (v === null) continue;
    if (!(label in destination)) destination[label] = v;
  }
}

export async function dadosDoFormularioDoContexto(ctx: ActionCtx): Promise<DadosParaAbordagem> {
  const lead = ctx.context.lead as
    | {
        id?: string;
        pipeline_id?: string;
        custom_fields?: Record<string, unknown>;
        source_metadata?: Record<string, unknown>;
      }
    | undefined;
  const contact = ctx.context.contact as
    | { name?: string | null; phone_number?: string | null; email?: string | null }
    | undefined;

  const dataLocal: Record<string, string> = {};
  addContact(dataLocal, contact as Record<string, unknown> | undefined);
  const labels = await pipelineLabels(ctx, lead?.pipeline_id);

  if (lead?.id) {

    const { data } = await ctx.admin
      .from("webhook_lead_captures")
      .select("fields, utm, source_name, webhook_source_id")
      .eq("organization_id", ctx.organizationId)
      .eq("lead_id", lead.id)
      .order("received_at", { ascending: true })
      .limit(1)
      .maybeSingle();

    const capture = data as
      | {
          fields: Record<string, unknown>;
          utm: Record<string, string>;
          source_name: string;
          webhook_source_id: string | null;
        }
      | null;
    if (capture) {
      const sourceLabels = new Map(labels);
      if (capture.webhook_source_id) {
        const { data: source } = await ctx.admin
          .from("webhook_sources")
          .select("form_fields")
          .eq("id", capture.webhook_source_id)
          .eq("organization_id", ctx.organizationId)
          .maybeSingle();
        const formFields = (source as { form_fields?: unknown } | null)?.form_fields;
        if (Array.isArray(formFields)) {
          for (const field of formFields) {
            if (
              field &&
              typeof field === "object" &&
              typeof (field as { key?: unknown }).key === "string" &&
              typeof (field as { label?: unknown }).label === "string"
            ) {
              sourceLabels.set(
                (field as { key: string }).key,
                (field as { label: string }).label,
              );
            }
          }
        }
      }
      add(dataLocal, capture.fields, sourceLabels);
      add(dataLocal, capture.utm);
      return { dados: dataLocal, origem: capture.source_name, origemDaAbordagem: "formulario" };
    }
  }

  add(dataLocal, lead?.custom_fields, labels);
  add(dataLocal, lead?.source_metadata);
  return { dados: dataLocal, origem: null, origemDaAbordagem: "automacao" };
}
