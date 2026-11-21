/** A RÉGUA DO FAIL-SAFE DE CASO HUMANO (issue #3725). */
import { detectHumanHandoffRequest } from "../agent/human-handoff";

import { detectHumanHandoffPromise } from "./human-promise";

/** O que a régua lê de cada mensagem da conversa — estrutural, sem o tipo do turno. */
export interface MensagemDaConversaParaFailsafe {
  direction: string;
  body: string;
}

export interface EntradaDoFailsafeDoCaso {
  /** Últimas mensagens da conversa, na ordem (mais antiga primeiro). */
  mensagens: readonly MensagemDaConversaParaFailsafe[];
  /** A candidata a envio que o gate barrou. */
  corpo: string;
  /** `ai_agent_versions.handoff_keywords` — alvo humano próprio do tenant. */
  alvosExtras?: readonly string[];
}

/**
 * O vocabulário NOMINAL de pessoa/retaguarda, do lado de quem ESCREVE (o
 * cliente).
 */
const SINAL_DE_PESSOA =
  /\b(?:humano|humana|humanos|humanas|pessoa|pessoas|gente|alguem|ninguem|atendente|atendentes|gerente|gerentes|supervisor|supervisora|responsavel|responsaveis|setor|setores|departamento|equipe|equipes|time|times|consultor|consultora|vendedor|vendedora|representante|representantes|especialista|especialistas|operador|operadora|chefe|dono|dona|procon|advogado|advogada)\b/;

/** Minúsculas + sem diacríticos (NFD), como os demais detetores determinísticos. */
function normalize(text: string): string {
  return text
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/gu, "");
}

/**
 * True quando a mensagem do CLIENTE tem sinal de pessoa: pedido explícito de
 * atendimento humano (`detectHumanHandoffRequest`, a régua do handoff G1) ou …
 */
export function temSinalDePessoaNaMensagem(mensagem: string): boolean {
  if (mensagem.trim() === "") return false;
  if (detectHumanHandoffRequest(mensagem)) return true;
  return SINAL_DE_PESSOA.test(normalize(mensagem));
}

/**
 * True quando o fail-safe PODE abrir caso humano. Fora das duas réguas, ele
 * devolve o erro-de-ensino e deixa o modelo reformular.
 */
export function deveAbrirCasoDoFailsafe(entrada: EntradaDoFailsafeDoCaso): boolean {
  const pedidoDoCliente = entrada.mensagens.some(
    (m) => m.direction === "inbound" && temSinalDePessoaNaMensagem(m.body),
  );
  if (pedidoDoCliente) return true;
  return detectHumanHandoffPromise(entrada.corpo, entrada.alvosExtras);
}
