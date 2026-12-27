
import type { SupabaseClient } from "@supabase/supabase-js";

import { mirrorRow, connectionTemplates } from "@/lib/channels/espelho-row";
import { isStatusSendable } from "@/lib/channels/meta/template-binding";
import { deriveTemplateContract, type TemplateContract } from "@/lib/channels/meta/template-contract";

import { mappingIssues, type CampaignVariables } from "./template";

export interface TemplateDefinition {
  name: string;
  language: string;
  status: string;
  category: string | null;
  components: unknown;
  parameterFormat: string | null;

  savedValues: Record<string, string>;
}

const COLUMNS = "name, language, status, category, components, parameter_format, saved_values";

interface MirrorRow {
  name: string;
  language: string;
  status: string;
  category: string | null;
  components: unknown;
  parameter_format: string | null;
  saved_values: unknown;
}

function toDefinition(l: MirrorRow): TemplateDefinition {
  const saved: Record<string, string> = {};
  if (l.saved_values && typeof l.saved_values === "object" && !Array.isArray(l.saved_values)) {
    for (const [k, v] of Object.entries(l.saved_values as Record<string, unknown>)) {
      if (typeof v === "string") saved[k] = v;
    }
  }
  return {
    name: l.name,
    language: l.language,
    status: l.status,
    category: l.category,
    components: l.components,
    parameterFormat: l.parameter_format,
    savedValues: saved,
  };
}

export function contractFor(d: TemplateDefinition): TemplateContract {
  return deriveTemplateContract({
    name: d.name,
    language: d.language,
    ...(d.parameterFormat ? { parameter_format: d.parameterFormat } : {}),
    components: d.components as Parameters<typeof deriveTemplateContract>[0]["components"],
  });
}


export async function listConnectionTemplates(
  db: SupabaseClient,
  key: { organizationId: string; channelSessionId: string },
): Promise<TemplateDefinition[]> {
  const { data, error } = await connectionTemplates<MirrorRow>(db, COLUMNS, key);
  if (error) throw new Error(`connection templates: ${error.message}`);
  return data.map(toDefinition);
}

export async function campaignDefinition(
  db: SupabaseClient,
  key: { organizationId: string; channelSessionId: string; name: string; language: string },
): Promise<TemplateDefinition | null> {
  const { data, error } = await mirrorRow<MirrorRow>(db, COLUMNS, key);
  if (error) throw new Error(`campaign template: ${error.message}`);
  return data ? toDefinition(data) : null;
}

export type TemplateCheck =
  | { ok: true; definicao: TemplateDefinition; contrato: TemplateContract }
  | { ok: false; codigo: "campaign_template_not_found" | "campaign_template_not_approved" | "campaign_invalid_template_variables"; mensagem: string };


export async function verifyCampaignTemplate(
  db: SupabaseClient,
  key: { organizationId: string; channelSessionId: string; name: string; language: string },
  variables: CampaignVariables,
): Promise<TemplateCheck> {
  const definition = await campaignDefinition(db, key);
  if (!definition) {
    return {
      ok: false,
      codigo: "campaign_template_not_found",
      mensagem: `The template "${key.name}" (${key.language}) doesn't exist on this number. Refresh the template list in Connections.`,
    };
  }
  if (!isStatusSendable(definition.status)) {
    return {
      ok: false,
      codigo: "campaign_template_not_approved",
      mensagem: `The template "${key.name}" is ${definition.status} on the platform — only an approved template can be sent.`,
    };
  }
  const contract = contractFor(definition);
  const problems = mappingIssues(contract, variables);
  if (problems.length > 0) {
    return { ok: false, codigo: "campaign_invalid_template_variables", mensagem: problems.join("; ") };
  }
  return { ok: true, definicao: definition, contrato: contract };
}
