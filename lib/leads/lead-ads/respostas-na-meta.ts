
import { graphBaseUrl } from "@/lib/channels/meta/graph-base";
import { respostasDoFieldData, type RespostaDoFormulario } from "./payload";


export const TEMPO_LIMITE_DA_BUSCA_MS = 5_000;


export type MotivoDaFalhaNaBusca =

  | "busca_desligada"

  | "sem_token_da_pagina"

  | "token_indecifravel"

  | "tempo_esgotado"

  | "recusada_pela_meta"

  | "resposta_ilegivel"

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

  token: string;
}


export async function buscarRespostasDoLead(
  request: PedidoDaBusca,
  options: { fetchImpl?: typeof fetch; tempoLimiteMs?: number } = {},
): Promise<ResultadoDaBusca> {
  const token = request.token.trim();
  if (token === "") return { ok: false, motivo: "sem_token_da_pagina" };
  if (request.leadgenId.trim() === "") return { ok: false, motivo: "resposta_ilegivel", detalhe: "leadgen_id vazio" };

  const search = options.fetchImpl ?? fetch;
  const limit = options.tempoLimiteMs ?? TEMPO_LIMITE_DA_BUSCA_MS;


  const url = `${graphBaseUrl()}/${encodeURIComponent(request.leadgenId)}?fields=field_data`;

  let response: Response;
  try {
    response = await search(url, {
      method: "GET",
      headers: { authorization: `Bearer ${token}`, accept: "application/json" },


      signal: AbortSignal.timeout(limit),
      cache: "no-store",
    });
  } catch (error) {


    const name = error instanceof Error ? error.name : "";
    if (name === "TimeoutError" || name === "AbortError") {
      return { ok: false, motivo: "tempo_esgotado", detalhe: `${limit}ms` };
    }
    return {
      ok: false,
      motivo: "tempo_esgotado",
      detalhe: error instanceof Error ? error.message.slice(0, 120) : "network failure",
    };
  }

  if (!response.ok) {
    // O status é o diagnóstico que quem opera precisa ("401 = token vencido",
    // "400 = leadgen_id de outra página"), e ele não é PII.
    return { ok: false, motivo: "recusada_pela_meta", detalhe: `http_${response.status}` };
  }

  let body: unknown;
  try {
    body = (await response.json()) as unknown;
  } catch {
    return { ok: false, motivo: "resposta_ilegivel", detalhe: "json_invalido" };
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return { ok: false, motivo: "resposta_ilegivel", detalhe: "corpo_nao_objeto" };
  }
  const fieldData = (body as { field_data?: unknown }).field_data;
  if (!Array.isArray(fieldData)) {
    return { ok: false, motivo: "resposta_ilegivel", detalhe: "sem_field_data" };
  }

  const responses = respostasDoFieldData(fieldData);
  if (responses.length === 0) {
    return { ok: false, motivo: "sem_respostas", detalhe: `field_data_itens=${fieldData.length}` };
  }
  return { ok: true, respostas: responses };
}


export type ResultadoDaPagina =
  | { ok: true; pageId: string }
  | { ok: false; motivo: "tempo_esgotado" | "recusada_pela_meta" | "resposta_ilegivel"; detalhe?: string };


export async function paginaDoToken(
  token: string,
  options: { fetchImpl?: typeof fetch; tempoLimiteMs?: number } = {},
): Promise<ResultadoDaPagina> {
  const search = options.fetchImpl ?? fetch;
  const limit = options.tempoLimiteMs ?? TEMPO_LIMITE_DA_BUSCA_MS;
  let response: Response;
  try {
    response = await search(`${graphBaseUrl()}/me?fields=id`, {
      method: "GET",
      headers: { authorization: `Bearer ${token.trim()}`, accept: "application/json" },
      signal: AbortSignal.timeout(limit),
      cache: "no-store",
    });
  } catch {
    return { ok: false, motivo: "tempo_esgotado", detalhe: `${limit}ms` };
  }
  if (!response.ok) return { ok: false, motivo: "recusada_pela_meta", detalhe: `http_${response.status}` };
  const body = (await response.json().catch(() => null)) as { id?: unknown } | null;
  const id = typeof body?.id === "string" ? body.id : null;
  if (!id || !/^\d{1,32}$/.test(id)) return { ok: false, motivo: "resposta_ilegivel", detalhe: "sem_id" };
  return { ok: true, pageId: id };
}
