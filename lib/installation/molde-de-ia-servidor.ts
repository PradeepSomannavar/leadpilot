
import type { SupabaseClient } from "@supabase/supabase-js";

import {
  summarizeTemplate,
  type CompanyForTemplate,
  type TemplateBinding,
  type TemplateLlm,
  type TemplateSummary,
} from "@/lib/ai/molde-de-ia";
import { seedInstallationRow } from "@/lib/auth/politica-de-cadastro";
import { logger } from "@/lib/logger";
import { isOperating, OPERATING_STATUS } from "@/lib/organization/operante";


export async function readAiTemplate(db: SupabaseClient): Promise<string | null | undefined> {
  try {
    const { data, error } = await db
      .from("platform_settings")
      .select("molde_de_ia_org_id")
      .eq("id", 1)
      .maybeSingle();
    if (error) {
      logger.warn("molde de IA: não deu para ler a instalação", { codigo: error.code, detalhe: error.message });
      return undefined;
    }
    const value = (data as { molde_de_ia_org_id?: unknown } | null)?.molde_de_ia_org_id;
    return typeof value === "string" ? value : null;
  } catch (error) {
    logger.warn("molde de IA: leitura falhou", { detalhe: error instanceof Error ? error.message : String(error) });
    return undefined;
  }
}


export async function companiesForTemplate(
  db: SupabaseClient,
  templateCurrent: string | null,
): Promise<CompanyForTemplate[] | null> {
  try {
    const { data, error } = await db
      .from("organizations")
      .select("id, display_name, status")
      .or(templateCurrent ? `status.eq.${OPERATING_STATUS},id.eq.${templateCurrent}` : `status.eq.${OPERATING_STATUS}`)
      .order("display_name");
    if (error) {
      logger.warn("molde de IA: não deu para listar as empresas", { codigo: error.code, detalhe: error.message });
      return null;
    }


    return ((data ?? []) as { id: string; display_name: string | null; status: string }[]).map((org) => ({
      id: org.id,
      nome: org.display_name?.trim() || org.id,
      ativa: isOperating(org.status),
    }));
  } catch (error) {
    logger.warn("molde de IA: listagem falhou", { detalhe: error instanceof Error ? error.message : String(error) });
    return null;
  }
}


export async function databaseTemplateSummary(db: SupabaseClient, orgId: string): Promise<TemplateSummary | null> {
  try {
    const [functions, org] = await Promise.all([
      db
        .from("ai_purpose_bindings")
        .select("purpose, provider, model_id, base_url, is_enabled")
        .eq("organization_id", orgId),
      db.from("organizations").select("settings").eq("id", orgId).maybeSingle(),
    ]);
    if (functions.error || org.error || !org.data) {
      if (functions.error || org.error) {
        logger.warn("molde de IA: não deu para ler o molde", {
          codigo: functions.error?.code ?? org.error?.code,
        });
      }
      return null;
    }
    const llm = (org.data.settings as { llm?: TemplateLlm } | null)?.llm ?? null;
    return summarizeTemplate((functions.data ?? []) as TemplateBinding[], llm);
  } catch (error) {
    logger.warn("molde de IA: resumo falhou", { detalhe: error instanceof Error ? error.message : String(error) });
    return null;
  }
}


export async function saveAiTemplate(
  db: SupabaseClient,
  templateId: string | null,
  actorUserId: string,
): Promise<boolean> {
  try {


    if (!(await seedInstallationRow())) return false;
    const { error } = await db
      .from("platform_settings")
      .upsert({ id: 1, molde_de_ia_org_id: templateId, updated_by: actorUserId }, { onConflict: "id" });
    if (error) {
      logger.error("molde de IA: não deu para gravar", { codigo: error.code, detalhe: error.message });
      return false;
    }
    return true;
  } catch (error) {
    logger.error("molde de IA: gravação falhou", { detalhe: error instanceof Error ? error.message : String(error) });
    return false;
  }
}
