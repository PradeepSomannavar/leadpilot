
import type { SupabaseClient } from "@supabase/supabase-js";

import { linhaDoEspelho, modelosDaConexao } from "@/lib/channels/linha-do-espelho";
import { isStatusSendable } from "@/lib/channels/meta/template-binding";
import { deriveTemplateContract } from "@/lib/channels/meta/template-contract";
import { logger } from "@/lib/logger";

import type { ModeloOferecido } from "./estado-do-aviso";


export const TETO_DO_VALOR_DO_MODELO = 700;

const SEPARATOR = " · ";
const ELLIPSIS = "…";
const HAS_LINK = /https?:\/\//i;


const COLUMNS = "id, name, language, status, components, parameter_format";


export interface LinhaDoModelo {
  id: string;
  name: string;
  language: string;
  status: string;
  components: unknown;
  parameter_format?: string | null;
}


export interface ModeloDoAviso {
  id: string;
  name: string;
  language: string;

  chave: string;

  corpo: string;
}


export type MotivoDoModeloRecusado =
  | "inexistente"
  | "outra_conexao"
  | "nao_aprovado"
  | "variaveis"
  | "indeterminado";

export type AvaliacaoDoModelo =
  | { ok: true; modelo: ModeloDoAviso }
  | { ok: false; motivo: MotivoDoModeloRecusado };


export function umaLinhaParaOModelo(textLocal: string, cap: number = TETO_DO_VALOR_DO_MODELO): string {
  const excerpts = textLocal
    .split(/\r?\n/)
    .map((l) => l.replace(/\s+/g, " ").trim())
    .filter((l) => l !== "");
  const entire = excerpts.join(SEPARATOR);
  if (entire.length <= cap) return entire;

  const links = excerpts.filter((t) => HAS_LINK.test(t));
  const spaceOfLinks = links.reduce((n, l) => n + l.length + SEPARATOR.length, 0);
  let remainder = cap - spaceOfLinks;
  const output: string[] = [];
  for (const excerpt of excerpts) {
    if (HAS_LINK.test(excerpt)) {
      output.push(excerpt);
      continue;
    }
    const cost = excerpt.length + SEPARATOR.length;
    if (cost <= remainder) {
      output.push(excerpt);
      remainder -= cost;
      continue;
    }
    const fits = remainder - SEPARATOR.length - ELLIPSIS.length;
    if (fits > 0) output.push(`${excerpt.slice(0, fits).trimEnd()}${ELLIPSIS}`);
    remainder = 0;
  }
  const result = output.join(SEPARATOR);
  return result.length <= cap ? result : `${result.slice(0, cap - ELLIPSIS.length)}${ELLIPSIS}`;
}


function bodyOfModel(components: unknown): string {
  if (!Array.isArray(components)) return "";
  for (const c of components as Array<{ type?: unknown; text?: unknown }>) {
    if (String(c?.type ?? "").toUpperCase() === "BODY" && typeof c.text === "string") return c.text;
  }
  return "";
}


export function avaliarModeloDoAviso(row: LinhaDoModelo): AvaliacaoDoModelo {
  if (!isStatusSendable(row.status)) return { ok: false, motivo: "nao_aprovado" };
  const contract = deriveTemplateContract({
    name: row.name,
    language: row.language,
    parameter_format: row.parameter_format ?? undefined,
    components: (Array.isArray(row.components) ? row.components : []) as never,
  });
  const [unique, ...rest] = contract.slots;
  if (!unique || rest.length > 0) return { ok: false, motivo: "variaveis" };
  if (unique.address.kind !== "body" || unique.expects !== "text") return { ok: false, motivo: "variaveis" };
  return {
    ok: true,
    modelo: {
      id: row.id,
      name: row.name,
      language: row.language,
      chave: unique.key,
      corpo: bodyOfModel(row.components),
    },
  };
}


export async function carregarModeloDoAviso(
  db: SupabaseClient,
  input: { organizationId: string; channelSessionId: string; modeloId: string },
): Promise<AvaliacaoDoModelo> {
  const { data, error } = await db
    .from("meta_templates")
    .select("name, language")
    .eq("organization_id", input.organizationId)
    .eq("id", input.modeloId)
    .maybeSingle();
  if (error) return { ok: false, motivo: "indeterminado" };
  const target = data as { name: string; language: string } | null;
  if (!target) return { ok: false, motivo: "inexistente" };

  const definition = await linhaDoEspelho<LinhaDoModelo>(db, COLUMNS, {
    organizationId: input.organizationId,
    name: target.name,
    language: target.language,
    channelSessionId: input.channelSessionId,
  });
  if (definition.error) return { ok: false, motivo: "indeterminado" };
  if (!definition.data) return { ok: false, motivo: "outra_conexao" };
  return avaliarModeloDoAviso(definition.data);
}


export async function modeloDoAvisoEmVigor(
  db: SupabaseClient,
  organizationId: string,
  channelSessionId: string,
): Promise<ModeloDoAviso | null> {
  const { data, error } = await db
    .from("config_aviso_de_caso")
    .select("channel_session_id, modelo_id")
    .eq("organization_id", organizationId)
    .maybeSingle();
  if (error || !data) return null;
  const rowLocal = data as { channel_session_id: string | null; modelo_id: string | null };
  if (rowLocal.channel_session_id !== channelSessionId || !rowLocal.modelo_id) return null;
  const evaluation = await carregarModeloDoAviso(db, {
    organizationId,
    channelSessionId,
    modeloId: rowLocal.modelo_id,
  });
  return evaluation.ok ? evaluation.modelo : null;
}


export async function modelosDoAvisoDaConexao(
  db: SupabaseClient,
  organizationId: string,
  channelSessionId: string,
): Promise<ModeloOferecido[]> {
  const { data, error } = await modelosDaConexao<LinhaDoModelo>(db, COLUMNS, {
    organizationId,
    channelSessionId,
  });
  if (error) {
    logger.warn("[aviso-de-caso] modelos da conexão não lidos", {
      organizationId,
      channelSessionId,
      causa: error.message,
    });
    return [];
  }
  const offered: ModeloOferecido[] = [];
  for (const rowLocal2 of data) {
    const evaluationLocal = avaliarModeloDoAviso(rowLocal2);
    if (!evaluationLocal.ok) continue;
    offered.push({
      id: evaluationLocal.modelo.id,
      nome: evaluationLocal.modelo.name,
      idioma: evaluationLocal.modelo.language,
      corpo: evaluationLocal.modelo.corpo,
    });
  }
  return offered;
}
