/** A linha do quadro "Por canal" (issue #2390) — montagem PURA, sem banco. */

/** O que a RPC devolve por canal (uma linha por `channel_session_id`). */
export interface LinhaCanalBruta {
  channel_session_id: string;
  /** `null` = a sessão não tem número nem nome cadastrado; a tela dá rótulo. */
  channel_name: string | null;
  /** Tipo da conversa: `whatsapp` | `instagram` | `facebook` (check 0368). */
  channel: string | null;
  is_archived: boolean;
  conversations_handled: number;
  /** `null` = não medido na janela — nunca 0 (regra 1). */
  avg_first_response_seconds: number | null;
  sem_resposta: number;
}

/** O que a rota entrega e a tela pinta: a mesma linha, já normalizada. */
export type LinhaCanal = LinhaCanalBruta;

/**
 * Normaliza as linhas da RPC: descarta o que não tem `channel_session_id`
 * (a RPC nunca devolve, mas a rota não é o único leitor), preserva `null` na …
 */
export function montarLinhas(brutas: LinhaCanalBruta[] | null | undefined): LinhaCanal[] {
  if (!Array.isArray(brutas)) return [];
  return brutas
    .filter((b) => typeof b.channel_session_id === "string" && b.channel_session_id.length > 0)
    .map((b) => ({
      ...b,
      channel_name:
        typeof b.channel_name === "string" && b.channel_name.trim().length > 0
          ? b.channel_name.trim()
          : null,
      avg_first_response_seconds:
        typeof b.avg_first_response_seconds === "number" ? b.avg_first_response_seconds : null,
      is_archived: b.is_archived === true,
      conversations_handled: Number(b.conversations_handled) || 0,
      sem_resposta: Number(b.sem_resposta) || 0,
    }))
    .sort(
      (a, b) =>
        b.conversations_handled - a.conversations_handled ||
        a.channel_session_id.localeCompare(b.channel_session_id),
    );
}

/**
 * O total do quadro: a SOMA das linhas, e só. Nenhum denominador, nenhum
 * total que a própria tela recalcula — com 2 canais e 3 conversas o quadro …
 */
export function totalDeConversas(linhas: LinhaCanal[]): number {
  return linhas.reduce((acc, l) => acc + l.conversations_handled, 0);
}

/**
 * A duração como a tabela por atendente pinta: `—` para "não medido" (o
 * `null` da média), nunca `0s`.
 */
export function formatarDuracao(seconds: number | null): string {
  if (seconds == null) return "—";
  const s = Math.round(seconds);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  const rest = s % 60;
  return rest === 0 ? `${m}min` : `${m}min ${rest}s`;
}

/**
 * O rótulo da linha. Sem número/nome cadastrado o canal continua aparecendo —
 * sumir com a linha seria o "total engolido" com outra roupa.
 */
export function rotuloCanal(linha: LinhaCanal, t: (texto: string) => string): string {
  if (linha.channel_name) return linha.channel_name;
  return `${t("Channel")} ${linha.channel_session_id.slice(0, 8)}`;
}
