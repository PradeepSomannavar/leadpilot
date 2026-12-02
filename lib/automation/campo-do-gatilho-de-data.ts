
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";

import { configDoGatilhoDeData, GATILHO_DE_DATA_DO_FUNIL } from "@/lib/automation/gatilho-de-data-do-funil";
import { traduzir } from "@/lib/i18n/dicionario";
import type { Idioma } from "@/lib/i18n/idiomas";
import { campoEhDoContato, camposDoFunil, escopoDoCampo } from "@/lib/leads/campos-do-funil";

export const MENSAGEM_CAMPO_DE_DATA_DO_CONTATO =
  "This date field belongs to the contact, and the date trigger only reads deal fields. Choose a deal date field.";


export async function campoDoGatilhoDeDataEhDoContato(
  supabase: SupabaseClient,
  orgId: string,
  triggerEvent: string,
  triggerConfig: unknown,
): Promise<{ erro: string } | { doContato: boolean }> {
  if (triggerEvent !== GATILHO_DE_DATA_DO_FUNIL) return { doContato: false };
  const config = configDoGatilhoDeData(triggerConfig);

  if (!config || !z.uuid().safeParse(config.pipeline_id).success) return { doContato: false };

  const { data, error } = await supabase
    .from("crm_pipelines")
    .select("settings")
    .eq("id", config.pipeline_id)
    .eq("organization_id", orgId)
    .maybeSingle();
  if (error) return { erro: error.message };

  const settings = (data?.settings ?? null) as Record<string, unknown> | null;
  return { doContato: campoEhDoContato(settings, config.campo) };
}


export async function regrasDeDataQuePerdemOCampo(
  supabase: SupabaseClient,
  orgId: string,
  pipelineId: string,
  before: Record<string, unknown> | null,
  after: Record<string, unknown> | null,
): Promise<{ erro: string } | { nomes: string[] }> {
  const becameContact = camposDoFunil(after)
    .filter((field) => escopoDoCampo(field) === "contato" && !campoEhDoContato(before, field.key))
    .map((field) => field.key);
  if (becameContact.length === 0) return { nomes: [] };

  const { data, error } = await supabase
    .from("automation_rules")
    .select("name, trigger_config")
    .eq("organization_id", orgId)
    .eq("is_active", true)
    .eq("trigger_event", GATILHO_DE_DATA_DO_FUNIL);
  if (error) return { erro: error.message };

  const names = (data ?? [])
    .filter((rule) => {
      const config = configDoGatilhoDeData(rule.trigger_config);
      return config?.pipeline_id === pipelineId && becameContact.includes(config.campo);
    })
    .map((rule) => String(rule.name));
  return { nomes: names };
}


export function mensagemDasRegrasQuePerdemOCampo(names: string[], language: Idioma): string {
  const t = (text: string) => traduzir(text, language);
  const quoted = names.slice(0, 3).map((name) => `"${name}"`).join(", ");
  const rest = names.length - 3;
  const rules = rest > 0 ? `${quoted} ${t("and {n} more").replace("{n}", String(rest))}` : quoted;
  return t(
    names.length === 1
      ? "The rule {regras} uses, in the date trigger, a field you marked as Contact, and the trigger only reads deal fields: it would stop firing. Change the rule's field or turn it off first."
      : "The rules {regras} use, in the date trigger, a field you marked as Contact, and the trigger only reads deal fields: they would stop firing. Change the rules' field or turn them off first.",
  ).replace("{regras}", () => rules);
}
