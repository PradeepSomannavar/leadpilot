/**
 * OS CAMPOS QUE O FUNIL EXIGE — a pergunta única de TODOS os caminhos que mudam
 * etapa ou encerram (issue #1536).
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import { traduzir } from "@/lib/i18n/dicionario";
import { IDIOMA_PADRAO, type Idioma } from "@/lib/i18n/idiomas";
import { camposDoFunil, escopoDoCampo } from "@/lib/leads/campos-do-funil";
import { logger } from "@/lib/logger";
import { camposVisiveis } from "@/lib/schemas/mostrar-quando";
import type { CustomFieldDef } from "@/lib/schemas/settings";

/**
 * `crm_pipelines.settings` do funil do lead — a carga que TODOS os caminhos
 * fazem antes de validar.
 */
export async function settingsDoFunil(
  supabase: SupabaseClient,
  pipelineId: string | null | undefined,
): Promise<unknown> {
  if (!pipelineId) return null;
  try {
    const { data, error } = await supabase
      .from("crm_pipelines")
      .select("settings")
      .eq("id", pipelineId)
      .maybeSingle();
    if (error) return null;
    return (data as { settings?: unknown } | null)?.settings ?? null;
  } catch {
    return null;
  }
}

/** Um campo que a escrita pede e o lead não tem: chave + rótulo para a tela. */
export interface CampoFaltando {
  chave: string;
  rotulo: string;
  /**
   * O tipo do campo (`text`, `date`, `select`…) e as opções de um `select` —
   * ADITIVO ao contrato `{chave, rotulo}` da issue:
   */
  tipo?: CustomFieldDef["type"];
  opcoes?: { value: string; label: string }[];
}

/** O veredito: lista vazia = pode escrever. */
export interface VereditoDeCampos {
  faltando: CampoFaltando[];
}

/** O que a escrita faz com o negócio — os três gatilhos de exigência. */
export interface DestinoDaEscrita {
  /** Etapa de destino da escrita (para `obrigatorio_em.etapas`). */
  stageId?: string | null;
  /** `won`/`lost` quando a escrita fecha o negócio; `null` quando só move. */
  desfecho?: "won" | "lost" | null;
}

interface EntradaDeCampos {
  lead: Record<string, unknown>;
  /** `crm_pipelines.settings` cru (ou `null` — funil desconhecido = nada exigido). */
  settingsDoFunil: unknown;
  destino: DestinoDaEscrita;
  /**
   * O motivo de ganho que esta escrita traz (rota `/win`, `crm_close_demand`).
   * Vem separado porque ele NÃO mora em `custom_fields`:
   */
  motivoDeGanho?: string | null;
  /**
   * Os valores que a escrita TRAZ junto (o diálogo de campos obrigatórios
   * reenvia o move com eles — issue #1536).
   */
  customFieldsPropostos?: Record<string, unknown> | null;
  /**
   * As chaves de campo `file` que TÊM anexo em `crm_lead_attachments` (#3229) —
   * de `camposComAnexo()`. Campo de arquivo não se lê de `custom_fields`:
   */
  camposComAnexo?: ReadonlySet<string> | null;
  /**
   * A CRIAÇÃO de um negócio: o anexo é do negócio (`crm_lead_attachments.lead_id`)
   * e só pode ser enviado DEPOIS que ele existe, então o campo `file` não é …
   */
  semAnexosAinda?: boolean;
}

/** `undefined`/`null`/branco/array vazio são ausência; `false` e `0` são resposta. */
function valorPreenchido(valor: unknown): boolean {
  if (valor === undefined || valor === null) return false;
  if (typeof valor === "string") return valor.trim().length > 0;
  if (Array.isArray(valor)) return valor.length > 0;
  return true;
}

/** Quais campos `file` exigíveis deste funil têm anexo neste negócio (#3229). */
export async function camposComAnexo(
  supabase: SupabaseClient,
  settings: unknown,
  organizationId: string,
  leadId: string,
): Promise<ReadonlySet<string>> {
  const exigiveis = camposDoFunil(settingsComoRecord(settings)).some(
    (campo) => campo.type === "file" && campo.obrigatorio_em,
  );
  if (!exigiveis) return new Set();
  const { data, error } = await supabase
    .from("crm_lead_attachments")
    .select("field_key")
    .eq("organization_id", organizationId)
    .eq("lead_id", leadId);
  if (error) {
    logger.warn("[campos-exigidos] anexos não lidos; o campo de arquivo conta como vazio", {
      leadId,
      erro: error.message,
    });
    return new Set();
  }
  return new Set(((data ?? []) as { field_key: string }[]).map((linha) => linha.field_key));
}

/** O `settings` do funil como record tolerante — lixo vira objeto vazio. */
function settingsComoRecord(settings: unknown): Record<string, unknown> {
  return settings && typeof settings === "object" && !Array.isArray(settings)
    ? (settings as Record<string, unknown>)
    : {};
}

/** O campo é exigido NESTE destino? — a régua de `obrigatorio_em`. */
function campoExigidoNoDestino(
  campo: CustomFieldDef,
  destino: DestinoDaEscrita,
): boolean {
  const regra = campo.obrigatorio_em;
  if (!regra) return false;
  if (destino.stageId && regra.etapas?.includes(destino.stageId)) return true;
  if (destino.desfecho === "won" && regra.ao_ganhar) return true;
  if (destino.desfecho === "lost" && regra.ao_perder) return true;
  return false;
}

/** OS CAMPOS QUE ESTE DESTINO EXIGE — a lista, não o veredito. */
export function camposExigidosNoDestino(
  settingsDoFunil: unknown,
  destino: DestinoDaEscrita,
): CustomFieldDef[] {
  return camposDoFunil(settingsComoRecord(settingsDoFunil)).filter(
    (campo) => escopoDoCampo(campo) === "negocio" && campoExigidoNoDestino(campo, destino),
  );
}

/**
 * Devolve o que FALTA para esta escrita poder acontecer — nunca decide se a
 * escrita acontece (quem escreve é quem chama, e a recusa é 422 com esta lista …
 */
export function validaCamposExigidos(entrada: EntradaDeCampos): VereditoDeCampos {
  const faltando: CampoFaltando[] = [];
  const settings = settingsComoRecord(entrada.settingsDoFunil);
  const valores = {
    ...((entrada.lead.custom_fields as Record<string, unknown> | null | undefined) ?? {}),
    ...(entrada.customFieldsPropostos ?? {}),
  };

  const campos = camposDoFunil(settings);
  const visiveis = new Set(camposVisiveis(campos, valores).map((campo) => campo.key));

  // Escopo (só campo do NEGÓCIO) e destino (`obrigatorio_em`) são filtrados
  // pelo recorte compartilhado com a tela — ver `camposExigidosNoDestino`.
  for (const campo of camposExigidosNoDestino(settings, entrada.destino)) {
    // O campo OCULTO pela condição não é cobrado (issue #2728):
    if (!visiveis.has(campo.key)) continue;
    // A CRIAÇÃO não cobra o arquivo (#3433): o anexo é do negócio que ainda vai
    // nascer.
    if (campo.type === "file" && entrada.semAnexosAinda) continue;
    const preenchido =
      campo.type === "file"
        ? (entrada.camposComAnexo?.has(campo.key) ?? false)
        : valorPreenchido(valores[campo.key]);
    if (preenchido) continue;
    faltando.push({
      chave: campo.key,
      rotulo: campo.label,
      tipo: campo.type,
      ...(campo.options ? { opcoes: campo.options } : {}),
    });
  }

  // O MOTIVO DE GANHO NATIVO (issue #1536): coluna própria, lista própria,
  // opt-in por funil.
  if (
    entrada.destino.desfecho === "won" &&
    settings.won_reason_required === true &&
    !valorPreenchido(entrada.motivoDeGanho ?? entrada.lead.won_reason)
  ) {
    faltando.push({ chave: "won_reason", rotulo: "Win reason" });
  }

  return { faltando };
}

/**
 * A recusa pronta, no idioma pedido — o texto que todas as rotas devolvem.
 * A lista de faltando vai no `details`, nunca na frase:
 */
export function recusaDeCamposObrigatorios(
  faltando: CampoFaltando[],
  idioma?: Idioma | null,
): { codigo: "required_fields_missing"; mensagem: string } {
  // Só o rótulo nativo tem tradução; o de campo personalizado é texto do funil.
  const nomes = faltando
    .map((c) =>
      c.chave === "won_reason" ? traduzir("Win reason", idioma ?? IDIOMA_PADRAO) : c.rotulo,
    )
    .join(", ");
  return {
    codigo: "required_fields_missing",
    mensagem: traduzir(
      "Fill in the required fields before continuing: {campos}.",
      idioma ?? IDIOMA_PADRAO,
    ).replace("{campos}", nomes),
  };
}

/**
 * O motivo de ganho está no vocabulário do funil? — espelho de
 * `recusaDeMotivoForaDoVocabulario`, com DUAS diferenças honestas:
 */
export function recusaDeMotivoDoGanho(input: {
  motivo?: string | null;
  settingsDoFunil: unknown;
  idioma?: Idioma | null;
}): { codigo: "won_reason_invalid"; mensagem: string } | null {
  const motivo = (input.motivo ?? "").trim();
  if (motivo.length === 0) return null;

  const cadastrados = settingsComoRecord(input.settingsDoFunil).won_reasons;
  if (!Array.isArray(cadastrados) || cadastrados.length === 0) return null;

  const aceitos = new Set(
    cadastrados.filter((v): v is string => typeof v === "string"),
  );
  if (aceitos.has(motivo)) return null;

  return {
    codigo: "won_reason_invalid",
    mensagem: traduzir(
      "This win reason isn't on the pipeline's list. Choose one of the registered reasons.",
      input.idioma ?? IDIOMA_PADRAO,
    ),
  };
}
