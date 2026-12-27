
import type { SupabaseClient } from "@supabase/supabase-js";

import { mirrorRow, connectionTemplates } from "@/lib/channels/espelho-row";
import { isStatusSendable } from "@/lib/channels/meta/template-binding";
import { deriveTemplateContract } from "@/lib/channels/meta/template-contract";
import { logger } from "@/lib/logger";

import type { OfferedTemplate } from "./notice-state";


export const TEMPLATE_VALUE_CAP = 700;

const SEPARATOR = " · ";
const ELLIPSIS = "…";
const HAS_LINK = /https?:\/\//i;


const COLUMNS = "id, name, language, status, components, parameter_format";


export interface TemplateRow {
  id: string;
  name: string;
  language: string;
  status: string;
  components: unknown;
  parameter_format?: string | null;
}


export interface NoticeTemplate {
  id: string;
  name: string;
  language: string;

  chave: string;

  corpo: string;
}


export type TemplateRejectionReason =
  | "inexistente"
  | "outra_conexao"
  | "nao_aprovado"
  | "variaveis"
  | "indeterminado";

export type TemplateAssessment =
  | { ok: true; modelo: NoticeTemplate }
  | { ok: false; motivo: TemplateRejectionReason };


export function singleLineForTemplate(textLocal: string, cap: number = TEMPLATE_VALUE_CAP): string {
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


export function assessNoticeTemplate(row: TemplateRow): TemplateAssessment {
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


export async function loadNoticeTemplate(
  db: SupabaseClient,
  input: { organizationId: string; channelSessionId: string; modeloId: string },
): Promise<TemplateAssessment> {
  const { data, error } = await db
    .from("meta_templates")
    .select("name, language")
    .eq("organization_id", input.organizationId)
    .eq("id", input.modeloId)
    .maybeSingle();
  if (error) return { ok: false, motivo: "indeterminado" };
  const target = data as { name: string; language: string } | null;
  if (!target) return { ok: false, motivo: "inexistente" };

  const definition = await mirrorRow<TemplateRow>(db, COLUMNS, {
    organizationId: input.organizationId,
    name: target.name,
    language: target.language,
    channelSessionId: input.channelSessionId,
  });
  if (definition.error) return { ok: false, motivo: "indeterminado" };
  if (!definition.data) return { ok: false, motivo: "outra_conexao" };
  return assessNoticeTemplate(definition.data);
}


export async function currentNoticeTemplate(
  db: SupabaseClient,
  organizationId: string,
  channelSessionId: string,
): Promise<NoticeTemplate | null> {
  const { data, error } = await db
    .from("case_notice_settings")
    .select("channel_session_id, modelo_id:template_id")
    .eq("organization_id", organizationId)
    .maybeSingle();
  if (error || !data) return null;
  const rowLocal = data as { channel_session_id: string | null; modelo_id: string | null };
  if (rowLocal.channel_session_id !== channelSessionId || !rowLocal.modelo_id) return null;
  const evaluation = await loadNoticeTemplate(db, {
    organizationId,
    channelSessionId,
    modeloId: rowLocal.modelo_id,
  });
  return evaluation.ok ? evaluation.modelo : null;
}


export async function connectionNoticeTemplates(
  db: SupabaseClient,
  organizationId: string,
  channelSessionId: string,
): Promise<OfferedTemplate[]> {
  const { data, error } = await connectionTemplates<TemplateRow>(db, COLUMNS, {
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
  const offered: OfferedTemplate[] = [];
  for (const rowLocal2 of data) {
    const evaluationLocal = assessNoticeTemplate(rowLocal2);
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
