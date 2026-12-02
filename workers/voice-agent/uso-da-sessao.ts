



import type { ChamadaDeIa } from "@/lib/ai/usage/registrar-chamada";


export const PURPOSE_DA_VOZ = "voz_ao_vivo";

export interface UsoDaSessao {

  respostas: number;
  entrada: number;
  saida: number;
  entradaAudio: number;
  entradaTexto: number;
  entradaCache: number;
  saidaAudio: number;
  saidaTexto: number;
}

export function usoVazio(): UsoDaSessao {
  return {
    respostas: 0,
    entrada: 0,
    saida: 0,
    entradaAudio: 0,
    entradaTexto: 0,
    entradaCache: 0,
    saidaAudio: 0,
    saidaTexto: 0,
  };
}


function n(v: unknown): number {
  return typeof v === "number" && Number.isFinite(v) && v > 0 ? v : 0;
}





export function somarUsoDaResposta(accumulated: UsoDaSessao, usage: unknown): UsoDaSessao {
  if (usage === null || typeof usage !== "object") return accumulated;
  const u = usage as {
    input_tokens?: unknown;
    output_tokens?: unknown;
    input_token_details?: { audio_tokens?: unknown; text_tokens?: unknown; cached_tokens?: unknown };
    output_token_details?: { audio_tokens?: unknown; text_tokens?: unknown };
  };
  return {
    respostas: accumulated.respostas + 1,
    entrada: accumulated.entrada + n(u.input_tokens),
    saida: accumulated.saida + n(u.output_tokens),
    entradaAudio: accumulated.entradaAudio + n(u.input_token_details?.audio_tokens),
    entradaTexto: accumulated.entradaTexto + n(u.input_token_details?.text_tokens),
    entradaCache: accumulated.entradaCache + n(u.input_token_details?.cached_tokens),
    saidaAudio: accumulated.saidaAudio + n(u.output_token_details?.audio_tokens),
    saidaTexto: accumulated.saidaTexto + n(u.output_token_details?.text_tokens),
  };
}





export function linhaDaLigacao(entry: {
  organizationId: string;
  agentId: string | null;
  contactId: string | null;
  modelo: string;
  uso: UsoDaSessao;
  duracaoMs: number;
  erro: { message: string; status?: number } | null;
}): ChamadaDeIa {
  return {
    organization_id: entry.organizationId,
    agent_id: entry.agentId,
    contact_id: entry.contactId,
    purpose: PURPOSE_DA_VOZ,
    provider: "openai",
    model: entry.modelo,
    input_tokens: entry.uso.entrada,
    output_tokens: entry.uso.saida,

    cost_cents: null,
    latency_ms: entry.duracaoMs,
    erro: entry.erro,
  };
}
