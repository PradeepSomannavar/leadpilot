import { ApiErrorCodes } from "@/lib/api/errors";
import { FRASES_DE_FALHA } from "@/lib/channels/frases-de-falha";
import type { ActionResultDetail } from "./types";


const CODES_OF_ACTIONS = new Set([
  "acao_alvo_desconhecida",
  "acao_fecharia_laco",
  "aguardando_o_canal",
  "ai_decide_desligado_na_empresa",
  "ai_decide_interruptor_ilegivel",
  "banco_do_roteiro_indisponivel",
  "canal_da_equipe_nao_encontrado",
  "canal_nao_suportado",
  "campo_nao_e_data",
  "canal_sem_chave",
  "carteira_nao_passou",
  "commercial_requires_human",
  "commercial_requires_human_duas_tentativas",
  "commercial_requires_human_sem_passagem",
  "compromisso_na_agenda",
  "config_invalida",
  "consent_declined",
  "contact_blocked",
  "conta_de_email_indisponivel",
  "continuacao_exige_outro_funil",
  "conversas_nao_passaram",
  "cross_pipeline_move_not_allowed",
  "custo_de_token_nao_registrado",
  "daily_limit",
  "data_do_compromisso_ilegivel",
  "dominio_nao_verificado",
  "dono_fora_da_equipe",
  "dono_sem_email",
  "elegibilidade_indeterminada",
  "email_limite_atingido",
  "email_nao_configurado",
  "email_recusado",
  "escolha_ausente",
  "escolha_fora_do_conjunto",
  "falha",
  "fila_vazia",
  "flow_not_active",
  "fora_da_janela_de_envio",
  "fora_da_lista_de_teste",
  "fora_do_pre_go_live",
  "ia_indisponivel",
  "internal_error",
  "invalid_owner",
  "lead_already_transferred_in_event",
  "lead_nao_encontrado",
  "live_enrollment_exists",
  "live_enrollment_paused",
  "low_confidence",
  "membro_fora_da_equipe",
  "membro_indeterminado",
  "membro_sem_email",
  "missing_config",
  "missing_input",
  "missing_url",
  "modulo_desligado",
  "nada_a_tirar",
  "ninguem_disponivel",
  "no_contact",
  "no_email",
  "no_lead_or_contact",
  "no_phone",
  "no_tags",
  "no_target",
  "numero_de_teste",
  "origin_capture_failed",

  "parada_no_assistido",
  "plano_nao_encontrado",
  "remetente_recusado",
  "resposta_vazia",
  "roteiro_nao_iniciado",
  "same_flow",
  "sem_agente_publicado",
  "sem_alvo",
  "sem_compromisso",
  "sem_contato",

  "conversa_encerrada",
  "conversa_nao_encontrada",
  "falha_ao_gravar",
  "limpeza_nao_permitida",
  "sector_id_ausente",
  "sem_conversa",
  "sem_destino",
  "sem_dono",
  "sem_json",
  "sem_membro",
  "sem_negocio",
  "sem_negocio_aberto",
  "sem_numero_de_aviso_cadastrado",
  "sem_rodizio",
  "setor_inexistente",
  "setor_manual_preservado",
  "setores_desligados",
  "telefone_da_equipe_invalido",
  "texto_vazio",
  "titulo_vazio",
  "uma_vez_por_contato",

  "intervalo_por_contato",
  "unknown_action",
  "user_not_in_org",
  "whatsapp_enviado",
  "whatsapp_falhou",
]);
const CODES_OF_INFRA = new Set([
  "23502",
  "23503",
  "23505",
  "23514",
  "22P02",
  "42501",
  "42703",
  "42P01",
  "57014",
  "53300",
  "08000",
  "08006",
  "ECONNREFUSED",
  "ECONNRESET",
  "ETIMEDOUT",
  "EAI_AGAIN",
]);
const KNOWN_SENTENCES = new Set(Object.values(FRASES_DE_FALHA));
const ERROR_TYPES = new Set([
  "Error",
  "TypeError",
  "RangeError",
  "SyntaxError",
  "TimeoutError",
  "AbortError",
]);
export const tipoDeErroConhecido = (value: unknown): value is string =>
  typeof value === "string" && ERROR_TYPES.has(value);


export function erroTecnicoConhecido(value: unknown): value is string {
  return (
    typeof value === "string" &&
    (CODES_OF_ACTIONS.has(value) ||
      CODES_OF_INFRA.has(value) ||
      Object.hasOwn(ApiErrorCodes, value) ||
      Object.hasOwn(FRASES_DE_FALHA, value) ||
      KNOWN_SENTENCES.has(value) ||
      /^http_[1-5][0-9]{2}$/.test(value) ||
      /^PGRST[0-9]{3}$/.test(value))
  );
}


export function falhaDeExecucaoParaRecibo(type: string, error: unknown): ActionResultDetail {
  let code: string = ApiErrorCodes.internal_error;
  let className = "Error";
  try {
    if (error !== null && typeof error === "object") {
      if ("code" in error && erroTecnicoConhecido(error.code)) code = error.code;
      if (error instanceof Error && tipoDeErroConhecido(error.name)) className = error.name;
    }
  } catch {
    /* Getter do erro também é entrada não confiável. O piso é código fixo. */
  }
  return {
    type: type,
    status: "failed",
    error: code,
    detail: { error_code: code, error_type: className },
  };
}


export function resultadoParaRecibo(result: ActionResultDetail): ActionResultDetail {
  const copy = { ...result };
  const detail = result.detail ? { ...result.detail } : undefined;
  const code =
    [detail?.error_code, result.error, detail?.reason, detail?.code].find(
      (value): value is string => erroTecnicoConhecido(value) && !KNOWN_SENTENCES.has(value),
    ) ?? ApiErrorCodes.internal_error;
  let freeText = false;
  if (result.error && !erroTecnicoConhecido(result.error)) {
    copy.error = code;
    freeText = true;
  }
  if (detail) {
    for (const key of ["error", "erro", "reason", "error_code", "code"]) {
      const value = detail[key];
      if (value === undefined || value === null || value === "") continue;
      if (!erroTecnicoConhecido(value)) {
        detail[key] = code;
        freeText = true;
      }
    }
  }
  if (detail?.error_type !== undefined && !tipoDeErroConhecido(detail.error_type)) {
    detail.error_type = "Error";
    freeText = true;
  }
  if (freeText) {
    if (!copy.error && result.status === "failed") copy.error = code;
    copy.detail = { ...detail, error_code: code };
  } else if (detail) copy.detail = detail;
  return copy;
}

export const resultadosParaRecibo = (
  results: readonly ActionResultDetail[],
): ActionResultDetail[] => results.map(resultadoParaRecibo);
