/**
 * AS RESPOSTAS DO FORMULÁRIO, BUSCADAS NA GRAPH API — a peça que faz o lead real
 * entrar (issue #3768, fatia 1-bis).
 */
import { graphBaseUrl } from "@/lib/channels/meta/graph-base";
import { respostasDoFieldData, type RespostaDoFormulario } from "./payload";

/** Teto da chamada. Ver o cabeçalho: curto porque quem espera é o webhook. */
export const TEMPO_LIMITE_DA_BUSCA_MS = 5_000;

/** O que a busca pode não conseguir, cada um com o seu dono. */
export type MotivoDaFalhaNaBusca =
  /** A fonte não ligou a busca (default da coluna). Não é erro: é configuração. */
  | "busca_desligada"
  /** A fonte ligou a busca e não tem token de página colado. */
  | "sem_token_da_pagina"
  /** O token está gravado e esta instalação não consegue decifrá-lo. */
  | "token_indecifravel"
  /** A plataforma não respondeu dentro do teto. */
  | "tempo_esgotado"
  /** A plataforma recusou a chamada (status HTTP fora de 2xx). */
  | "recusada_pela_meta"
  /** Respondeu algo que não é JSON, ou um JSON sem `field_data`. */
  | "resposta_ilegivel"
  /** Respondeu JSON com `field_data` presente e sem nenhuma resposta útil. */
  | "sem_respostas";

export type ResultadoDaBusca =
  | { ok: true; respostas: RespostaDoFormulario[] }
  /**
   * `detalhe` é diagnóstico CURTO e sem PII: o status HTTP, o código de erro do
   * corpo, o nome da exceção de rede. Nunca o corpo da resposta (ele carrega as
   * respostas de alguém) e nunca o token.
   */
  | { ok: false; motivo: MotivoDaFalhaNaBusca; detalhe?: string };

export interface PedidoDaBusca {
  leadgenId: string;
  /** Token de página em claro — a rota o decifra antes de chamar. */
  token: string;
}

/** Lê o lead na Graph API. Nunca lança: falha de rede é desfecho nomeado. */
export async function buscarRespostasDoLead(
  pedido: PedidoDaBusca,
  opcoes: { fetchImpl?: typeof fetch; tempoLimiteMs?: number } = {},
): Promise<ResultadoDaBusca> {
  const token = pedido.token.trim();
  if (token === "") return { ok: false, motivo: "sem_token_da_pagina" };
  if (pedido.leadgenId.trim() === "") return { ok: false, motivo: "resposta_ilegivel", detalhe: "leadgen_id vazio" };

  const buscar = opcoes.fetchImpl ?? fetch;
  const limite = opcoes.tempoLimiteMs ?? TEMPO_LIMITE_DA_BUSCA_MS;
  // `fields` explícito: sem ele o padrão da plataforma muda sem aviso, e o que
  // esta peça precisa é de UM campo só.
  const url = `${graphBaseUrl()}/${encodeURIComponent(pedido.leadgenId)}?fields=field_data`;

  let resposta: Response;
  try {
    resposta = await buscar(url, {
      method: "GET",
      headers: { authorization: `Bearer ${token}`, accept: "application/json" },
      // O teto anda junto do pedido: se a plataforma pendurar, a conexão morre
      // com esta chamada, e não com a resposta HTTP do webhook.
      signal: AbortSignal.timeout(limite),
      cache: "no-store",
    });
  } catch (erro) {
    // `AbortSignal.timeout` estoura como `TimeoutError`; um abort externo vem
    // como `AbortError`. Os dois são "não respondeu a tempo" para quem chama.
    const nome = erro instanceof Error ? erro.name : "";
    if (nome === "TimeoutError" || nome === "AbortError") {
      return { ok: false, motivo: "tempo_esgotado", detalhe: `${limite}ms` };
    }
    return {
      ok: false,
      motivo: "tempo_esgotado",
      detalhe: erro instanceof Error ? erro.message.slice(0, 120) : "network failure",
    };
  }

  if (!resposta.ok) {
    // O status é o diagnóstico que quem opera precisa ("401 = token vencido",
    // "400 = leadgen_id de outra página"), e ele não é PII.
    return { ok: false, motivo: "recusada_pela_meta", detalhe: `http_${resposta.status}` };
  }

  let corpo: unknown;
  try {
    corpo = (await resposta.json()) as unknown;
  } catch {
    return { ok: false, motivo: "resposta_ilegivel", detalhe: "json_invalido" };
  }
  if (!corpo || typeof corpo !== "object" || Array.isArray(corpo)) {
    return { ok: false, motivo: "resposta_ilegivel", detalhe: "corpo_nao_objeto" };
  }
  const fieldData = (corpo as { field_data?: unknown }).field_data;
  if (!Array.isArray(fieldData)) {
    return { ok: false, motivo: "resposta_ilegivel", detalhe: "sem_field_data" };
  }

  const respostas = respostasDoFieldData(fieldData);
  if (respostas.length === 0) {
    return { ok: false, motivo: "sem_respostas", detalhe: `field_data_itens=${fieldData.length}` };
  }
  return { ok: true, respostas };
}

/** A página que um token lê — ou por que não foi possível saber. */
export type ResultadoDaPagina =
  | { ok: true; pageId: string }
  | { ok: false; motivo: "tempo_esgotado" | "recusada_pela_meta" | "resposta_ilegivel"; detalhe?: string };

/**
 * A página que o token LÊ (`GET /me?fields=id`; com token de página, `/me` é a
 * própria página).
 */
export async function paginaDoToken(
  token: string,
  opcoes: { fetchImpl?: typeof fetch; tempoLimiteMs?: number } = {},
): Promise<ResultadoDaPagina> {
  const buscar = opcoes.fetchImpl ?? fetch;
  const limite = opcoes.tempoLimiteMs ?? TEMPO_LIMITE_DA_BUSCA_MS;
  let resposta: Response;
  try {
    resposta = await buscar(`${graphBaseUrl()}/me?fields=id`, {
      method: "GET",
      headers: { authorization: `Bearer ${token.trim()}`, accept: "application/json" },
      signal: AbortSignal.timeout(limite),
      cache: "no-store",
    });
  } catch {
    return { ok: false, motivo: "tempo_esgotado", detalhe: `${limite}ms` };
  }
  if (!resposta.ok) return { ok: false, motivo: "recusada_pela_meta", detalhe: `http_${resposta.status}` };
  const corpo = (await resposta.json().catch(() => null)) as { id?: unknown } | null;
  const id = typeof corpo?.id === "string" ? corpo.id : null;
  if (!id || !/^\d{1,32}$/.test(id)) return { ok: false, motivo: "resposta_ilegivel", detalhe: "sem_id" };
  return { ok: true, pageId: id };
}
