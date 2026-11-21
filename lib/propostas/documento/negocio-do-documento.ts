// lib/propostas/documento/negocio-do-documento.ts
/** A QUARTA FONTE do documento da proposta: o NEGÓCIO (#4533). */
import type { SupabaseClient } from "@supabase/supabase-js";

import { anexarCamposDoFunil, valorComRotulo } from "@/lib/automation/campos-do-render";
import { semAMoeda, valorDoCampoDeMoeda } from "@/lib/leads/campo-de-moeda";
import { camposDoFunil, camposPorEscopo } from "@/lib/leads/campos-do-funil";
import { formatCents, parseReaisToCents } from "@/lib/money";
import type { CustomFieldDef } from "@/lib/schemas/settings";
import { nomesDosAtendentesCom } from "@/lib/users/nome-do-atendente";

import { CHAVES_FIXAS_DO_NEGOCIO, rotulosDoNegocio } from "./rotulos-das-variaveis";

/** O que a leitura do card precisa entregar — e o rótulo de cada variável. */
export interface NegocioDoDocumento {
  /** `{{lead.<chave>}}` já formatado pelo tipo; chave vazia NÃO aparece. */
  dados: Record<string, unknown>;
  /** `lead.<chave>` → o rótulo que a empresa deu ao campo (editor e pendências). */
  rotulos: Record<string, string>;
}

/** A linha do negócio como o documento a lê. */
export interface NegocioParaDocumento {
  titulo: string | null;
  etapa: string | null;
  responsavel_nome: string | null;
  responsavel_telefone: string | null;
  /** `crm_leads.currency` — a moeda em que o campo `currency` foi digitado. */
  moeda: string | null;
  custom_fields: unknown;
}

/** Texto com conteúdo depois do `trim`; `null` para null/branco/não-texto. */
function textoComConteudo(valor: unknown): string | null {
  if (typeof valor !== "string") return null;
  const limpo = valor.trim();
  return limpo === "" ? null : limpo;
}

/** O `custom_fields` como record tolerante — lixo vira objeto vazio. */
function camposGravados(valor: unknown): Record<string, unknown> {
  return valor && typeof valor === "object" && !Array.isArray(valor) ? (valor as Record<string, unknown>) : {};
}

/** `YYYY-MM-DD` → `dd/mm/aaaa`. */
function diaMesAno(valor: string): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(valor.trim());
  if (!m) return null;
  const [ano, mes, dia] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const data = new Date(Date.UTC(ano, mes - 1, dia));
  const existe =
    data.getUTCFullYear() === ano && data.getUTCMonth() === mes - 1 && data.getUTCDate() === dia;
  return existe ? `${m[3]}/${m[2]}/${m[1]}` : null;
}

/** Centavos em moeda — o caminho do valor que veio como TEXTO digitado. */
function moedaDoTexto(valor: string, moeda: string): string | null {
  const cents = parseReaisToCents(semAMoeda(valor, moeda), moeda);
  return cents === null ? null : formatCents(cents, moeda);
}

/** O valor de UM campo, pelo TIPO declarado no funil — ou `null` para vazio. */
function textoDoCampo(
  campo: CustomFieldDef,
  valor: unknown,
  contexto: Record<string, unknown>,
  moeda: string,
): string | null {
  if (valor === null || valor === undefined) return null;
  if (Array.isArray(valor) && valor.length === 0) return null;

  switch (campo.type) {
    case "currency": {
      if (typeof valor === "number" && Number.isFinite(valor)) return valorDoCampoDeMoeda(valor, moeda);
      if (typeof valor === "string") return moedaDoTexto(valor, moeda) ?? textoComConteudo(valor);
      return null;
    }
    case "date": {
      if (typeof valor !== "string") return null;
      return diaMesAno(valor) ?? textoComConteudo(valor);
    }
    case "boolean": {
      if (typeof valor === "boolean") return valor ? "Yes" : "No";
      // jsonb de importação pode trazer o booleano como texto.
      const texto = textoComConteudo(valor);
      if (texto === "true") return "Yes";
      if (texto === "false") return "No";
      return texto;
    }
    case "select":
    case "multiselect":
    case "searchable_select": {
      const comRotulo = valorComRotulo(contexto, campo.key, valor);
      if (Array.isArray(comRotulo)) {
        const lista = comRotulo.filter((item): item is string => typeof item === "string" && item.trim() !== "");
        return lista.length > 0 ? lista.join(", ") : null;
      }
      return textoComConteudo(comRotulo);
    }
    case "number": {
      if (typeof valor === "number" && Number.isFinite(valor)) return String(valor);
      return textoComConteudo(valor);
    }
    default:
      return textoComConteudo(valor);
  }
}

/**
 * O objeto `lead` do dataset — PURO, para o comportamento ser testável sem
 * banco. As chaves vazias ficam de fora de propósito:
 */
export function dadosDoNegocio(
  negocio: NegocioParaDocumento,
  settings: Record<string, unknown> | null | undefined,
  moedaDaProposta: string,
): Record<string, unknown> {
  const saida: Record<string, unknown> = {};

  const titulo = textoComConteudo(negocio.titulo);
  if (titulo !== null) saida.titulo = titulo;
  const etapa = textoComConteudo(negocio.etapa);
  if (etapa !== null) saida.etapa = etapa;
  const responsavelNome = textoComConteudo(negocio.responsavel_nome);
  if (responsavelNome !== null) saida.responsavel_nome = responsavelNome;
  const responsavelTelefone = textoComConteudo(negocio.responsavel_telefone);
  if (responsavelTelefone !== null) saida.responsavel_telefone = responsavelTelefone;

  const gravados = camposGravados(negocio.custom_fields);
  const declarados = camposPorEscopo(camposDoFunil(settings), "negocio").filter(
    // Arquivo não é valor no jsonb: o anexo mora em `crm_lead_attachments`.
    // Homônimo de variável fixa também fica de fora — o fixo vence (doc 343).
    (campo) => campo.type !== "file" && !CHAVES_FIXAS_DO_NEGOCIO.has(campo.key),
  );

  const contexto: Record<string, unknown> = {};
  anexarCamposDoFunil(contexto, declarados);

  // A moeda do campo é a do NEGÓCIO (como no card); a da proposta é o
  // fallback para funil/moeda que a linha não declarou.
  const moeda = textoComConteudo(negocio.moeda) ?? moedaDaProposta;

  for (const campo of declarados) {
    const texto = textoDoCampo(campo, gravados[campo.key], contexto, moeda);
    if (texto !== null) saida[campo.key] = texto;
  }

  // Chave GRAVADA que o funil não declara (campo removido depois, importação
  // por API):
  for (const [chave, valor] of Object.entries(gravados)) {
    if (Object.hasOwn(saida, chave)) continue;
    if (CHAVES_FIXAS_DO_NEGOCIO.has(chave)) continue;
    if (declarados.some((campo) => campo.key === chave)) continue;
    const texto = Array.isArray(valor)
      ? valor.filter((item) => typeof item === "string" && item.trim() !== "").join(", ")
      : textoComConteudo(valor) ?? (typeof valor === "number" && Number.isFinite(valor) ? String(valor) : null);
    if (texto !== null && texto !== "") saida[chave] = texto;
  }

  return saida;
}

/** O `settings` do funil, filtrado pela organização; `null` quando ilegível. */
async function settingsDoFunil(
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
async function nomeDaEtapa(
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
  return textoComConteudo((data as { name?: unknown } | null)?.name);
}

/**
 * O WhatsApp do responsável — `user_organizations.whatsapp_e164`, o único
 * telefone de um membro que o produto guarda (o mesmo número do aviso de caso).
 */
async function whatsappDoResponsavel(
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
  return textoComConteudo((data as { whatsapp_e164?: unknown } | null)?.whatsapp_e164);
}

interface LinhaDoNegocio {
  title?: unknown;
  stage_id?: unknown;
  owner_user_id?: unknown;
  pipeline_id?: unknown;
  custom_fields?: unknown;
  currency?: unknown;
}

/** Lê o NEGÓCIO da proposta e devolve o dataset `lead` + os rótulos. */
export async function lerNegocioDoDocumento(
  db: SupabaseClient,
  organizationId: string,
  leadId: string | null | undefined,
  moedaDaProposta: string,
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
    const linha = (data ?? null) as LinhaDoNegocio | null;
    if (!linha) return null;

    const pipelineId = textoComConteudo(linha.pipeline_id);
    const stageId = textoComConteudo(linha.stage_id);
    const userId = textoComConteudo(linha.owner_user_id);

    const [settings, etapa, nomes, telefone] = await Promise.all([
      settingsDoFunil(db, organizationId, pipelineId),
      nomeDaEtapa(db, organizationId, stageId),
      userId ? nomesDosAtendentesCom(db, organizationId, [userId]) : Promise.resolve(new Map<string, string | null>()),
      whatsappDoResponsavel(db, organizationId, userId),
    ]);

    const negocio: NegocioParaDocumento = {
      titulo: textoComConteudo(linha.title),
      etapa,
      responsavel_nome: userId ? (nomes.get(userId) ?? null) : null,
      responsavel_telefone: telefone,
      moeda: textoComConteudo(linha.currency),
      custom_fields: linha.custom_fields,
    };

    return {
      dados: dadosDoNegocio(negocio, settings, moedaDaProposta),
      rotulos: rotulosDoNegocio(camposPorEscopo(camposDoFunil(settings), "negocio")),
    };
  } catch {
    // Silencioso por desenho: o documento de hoje já tem uma leitura de apoio
    // a menos, e o cliente continua recebendo a proposta.
    return null;
  }
}
