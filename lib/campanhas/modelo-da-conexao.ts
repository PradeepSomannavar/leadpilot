
import type { SupabaseClient } from "@supabase/supabase-js";

import { linhaDoEspelho, modelosDaConexao } from "@/lib/channels/linha-do-espelho";
import { isStatusSendable } from "@/lib/channels/meta/template-binding";
import { deriveTemplateContract, type TemplateContract } from "@/lib/channels/meta/template-contract";

import { problemasDoMapa, type VariaveisDaCampanha } from "./modelo";

export interface DefinicaoDoModelo {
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

function toDefinition(l: MirrorRow): DefinicaoDoModelo {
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

export function contratoDe(d: DefinicaoDoModelo): TemplateContract {
  return deriveTemplateContract({
    name: d.name,
    language: d.language,
    ...(d.parameterFormat ? { parameter_format: d.parameterFormat } : {}),
    components: d.components as Parameters<typeof deriveTemplateContract>[0]["components"],
  });
}


export async function listarModelosDaConexao(
  db: SupabaseClient,
  key: { organizationId: string; channelSessionId: string },
): Promise<DefinicaoDoModelo[]> {
  const { data, error } = await modelosDaConexao<MirrorRow>(db, COLUMNS, key);
  if (error) throw new Error(`connection templates: ${error.message}`);
  return data.map(toDefinition);
}

export async function definicaoDaCampanha(
  db: SupabaseClient,
  key: { organizationId: string; channelSessionId: string; name: string; language: string },
): Promise<DefinicaoDoModelo | null> {
  const { data, error } = await linhaDoEspelho<MirrorRow>(db, COLUMNS, key);
  if (error) throw new Error(`campaign template: ${error.message}`);
  return data ? toDefinition(data) : null;
}

export type ConferenciaDoModelo =
  | { ok: true; definicao: DefinicaoDoModelo; contrato: TemplateContract }
  | { ok: false; codigo: "campanha_modelo_inexistente" | "campanha_modelo_nao_aprovado" | "campanha_modelo_variaveis"; mensagem: string };


export async function conferirModeloDaCampanha(
  db: SupabaseClient,
  key: { organizationId: string; channelSessionId: string; name: string; language: string },
  variables: VariaveisDaCampanha,
): Promise<ConferenciaDoModelo> {
  const definition = await definicaoDaCampanha(db, key);
  if (!definition) {
    return {
      ok: false,
      codigo: "campanha_modelo_inexistente",
      mensagem: `The template "${key.name}" (${key.language}) doesn't exist on this number. Refresh the template list in Connections.`,
    };
  }
  if (!isStatusSendable(definition.status)) {
    return {
      ok: false,
      codigo: "campanha_modelo_nao_aprovado",
      mensagem: `The template "${key.name}" is ${definition.status} on the platform — only an approved template can be sent.`,
    };
  }
  const contract = contratoDe(definition);
  const problems = problemasDoMapa(contract, variables);
  if (problems.length > 0) {
    return { ok: false, codigo: "campanha_modelo_variaveis", mensagem: problems.join("; ") };
  }
  return { ok: true, definicao: definition, contrato: contract };
}
