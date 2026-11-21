/** Idempotência de POST no nível da rota — reserva, replay e conflito. */

import { createHash } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";

/** Chave do header, nas duas grafias que o HTTP aceita. */
export function chaveDaRequisicao(req: Request): string | null {
  return req.headers.get("Idempotency-Key") ?? req.headers.get("idempotency-key");
}

/** 24h — o TTL que a spec 01 §7.3 fixa, e o mesmo default da coluna. */
export const TTL_MS = 24 * 60 * 60 * 1000;

/**
 * Quanto tempo uma RESERVA (linha sem recibo, efeito em curso) tranca a chave.
 * Curto de propósito: é o teto do efeito, não a janela da idempotência.
 */
export const JANELA_DA_RESERVA_MS = 60 * 1000;

export type Recibo = {
  /** `bytea` no banco: chega como o literal `\x…` (PostgREST) ou como `Buffer` (`pg`). */
  request_hash: unknown;
  /** `null` = reserva, efeito em curso; recibo terminal sempre tem número. */
  status_code: number | null;
  response_body: unknown;
};

/** A linha crua da tabela: `id` e `expires_at` são o que decide a retomada. */
type LinhaDaChave = Recibo & { id: string; expires_at: string };

/**
 * Hash do corpo da requisição. É o que distingue "mesma operação" de "mesma
 * chave, operação diferente" — e a única coisa que autoriza devolver a …
 */
export function hashDoCorpo(corpo: unknown): string {
  return createHash("sha256")
    .update(JSON.stringify(ordenar(corpo)))
    .digest("hex");
}

function ordenar(valor: unknown): unknown {
  if (Array.isArray(valor)) return valor.map(ordenar);
  if (valor && typeof valor === "object") {
    const saida: Record<string, unknown> = {};
    for (const chave of Object.keys(valor as Record<string, unknown>).sort()) {
      saida[chave] = ordenar((valor as Record<string, unknown>)[chave]);
    }
    return saida;
  }
  return valor;
}

/**
 * O hash no formato da COLUNA (`bytea`): o literal `\x…`, que é o que o
 * PostgREST aceita e o mesmo valor que ele devolve na leitura.
 */
export function hashDaColuna(hashHex: string): string {
  return `\\x${hashHex}`;
}

/**
 * O hash como ele VOLTA da coluna `bytea` — normalizado para hex minúsculo,
 * porque os dois transportes do repo o devolvem de formas diferentes:
 */
export function hashLido(valor: unknown): string | null {
  if (typeof valor === "string") {
    return (valor.startsWith("\\x") ? valor.slice(2) : valor).toLowerCase();
  }
  if (Buffer.isBuffer(valor)) return valor.toString("hex");
  return null;
}

export type DesfechoIdempotente<T> =
  | { tipo: "executou"; resposta: T; status: number }
  /** A resposta gravada da primeira execução, devolvida sem reexecutar. */
  | { tipo: "replay"; resposta: T; status: number }
  /** Mesma chave, corpo diferente: o chamador responde 409. */
  | { tipo: "conflito" }
  /**
   * Mesma chave, mesmo corpo, primeira execução AINDA em curso: a chave está
   * reservada e a resposta ainda não existe, então não há o que devolver nem
   * por que reexecutar. O chamador responde 409 `idempotency_in_progress`.
   */
  | { tipo: "em_curso" };

export type EntradaDaIdempotencia<T> = {
  /** Cliente Supabase com sessão. A policy `idempotency_tenant` cobre a org. */
  db: SupabaseClient;
  organizationId: string;
  endpoint: string;
  chave: string;
  /** O corpo já validado, que define a identidade da operação. */
  corpo: unknown;
  /** O efeito. Só é chamado por quem conseguir reservar a chave. */
  executar: () => Promise<{ resposta: T; status: number }>;
  /** Relógio injetado — o repo testa janela de tempo assim, não com sleep. */
  agora?: () => Date;
};

/** As colunas que a linha precisa devolver; nenhuma consulta pede menos que isto. */
const COLUNAS = "id, request_hash, status_code, response_body, expires_at";

export async function comIdempotencia<T>(
  entrada: EntradaDaIdempotencia<T>,
): Promise<DesfechoIdempotente<T>> {
  const { db, organizationId, endpoint, chave, corpo, executar } = entrada;
  const agora = entrada.agora ?? (() => new Date());
  const hash = hashDoCorpo(corpo);

  /**
   * Lê a linha da chave. `somenteVivo` é o filtro da janela: com ele, reserva
   * vencida e recibo vencido NÃO contam (a spec promete operação nova depois de …
   */
  const lerLinha = async (somenteVivo: boolean): Promise<LinhaDaChave | null> => {
    const consulta = db
      .from("idempotency_keys")
      .select(COLUNAS)
      .eq("organization_id", organizationId)
      .eq("key", chave)
      .eq("endpoint", endpoint);
    const comJanela = somenteVivo
      ? consulta.gt("expires_at", agora().toISOString())
      : consulta;
    const { data } = await comJanela.maybeSingle();
    return (data as LinhaDaChave | null) ?? null;
  };

  /**
   * Recibo terminal dentro da janela → replay ou conflito; linha com
   * `status_code` nulo → reserva em curso, que a segunda requisição não pode …
   */
  const classificar = (linha: LinhaDaChave): DesfechoIdempotente<T> => {
    if (hashLido(linha.request_hash) !== hash) return { tipo: "conflito" };
    if (linha.status_code === null) return { tipo: "em_curso" };
    return { tipo: "replay", resposta: linha.response_body as T, status: linha.status_code };
  };

  const anterior = await lerLinha(true);
  if (anterior) return classificar(anterior);

  const expiraEm = new Date(agora().getTime() + JANELA_DA_RESERVA_MS).toISOString();
  const { error: erroDaReserva } = await db.from("idempotency_keys").insert({
    organization_id: organizationId,
    key: chave,
    endpoint,
    request_hash: hashDaColuna(hash),
    status_code: null,
    response_body: null,
    expires_at: expiraEm,
  });

  // 23505: alguém passou pela leitura e reservou a chave primeiro. É o índice
  // único fazendo o trabalho dele — esta requisição NÃO executa o efeito.
  if (erroDaReserva && (erroDaReserva as { code?: string }).code === "23505") {
    const linha = await lerLinha(false);
    // A linha existia (o 23505 veio dela) e não está mais: é expurgo de
    // expirados no meio do caminho. Retentar resolve; 500, não.
    if (!linha) return { tipo: "em_curso" };

    if (new Date(linha.expires_at).getTime() > agora().getTime()) return classificar(linha);

    // Linha VENCIDA: recibo vencido não conta (o efeito roda de novo, como a
    // spec promete) e reserva vencida é de quem chegar depois.
    const { data: tomouPosse } = await db
      .from("idempotency_keys")
      .update({
        request_hash: hashDaColuna(hash),
        status_code: null,
        response_body: null,
        expires_at: expiraEm,
      })
      .eq("id", linha.id)
      .eq("expires_at", linha.expires_at)
      .select("id")
      .maybeSingle();
    if (!tomouPosse) return { tipo: "em_curso" };
  }

  let efeito: { resposta: T; status: number };
  try {
    efeito = await executar();
  } catch (erro) {
    // O efeito falhou: a reserva é LIBERADA (vence agora) antes de propagar.
    await db
      .from("idempotency_keys")
      .update({ expires_at: agora().toISOString() })
      .eq("organization_id", organizationId)
      .eq("key", chave)
      .eq("endpoint", endpoint)
      .eq("request_hash", hashDaColuna(hash));
    throw erro;
  }
  const { resposta, status } = efeito;

  // Recibo terminal NA MESMA linha da reserva: é ele que a próxima requisição
  // com esta chave vai ler (por 24h) em vez de reexecutar.
  await db
    .from("idempotency_keys")
    .update({
      status_code: status,
      response_body: resposta as unknown as Record<string, unknown>,
      expires_at: new Date(agora().getTime() + TTL_MS).toISOString(),
    })
    .eq("organization_id", organizationId)
    .eq("key", chave)
    .eq("endpoint", endpoint)
    .eq("request_hash", hashDaColuna(hash));

  return { tipo: "executou", resposta, status };
}
