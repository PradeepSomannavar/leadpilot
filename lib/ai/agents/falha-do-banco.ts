/** A FALHA FOI DO BANCO? — a pergunta que faltava ao teste do agente (#4020). */

/**
 * Classes de SQLSTATE em que o banco EXISTE mas não conseguiu atender agora —
 * as `22xxx` (dado) e `23xxx` (integridade) ficam de fora de propósito:
 */
const SQLSTATE_SEM_ATENDIMENTO = /^(08|40|53|57|58)[0-9A-Z]{3}$/;

/**
 * Frases que o driver/pool do Postgres e o pooler produzem. Cada uma foi
 * escolhida por ser exclusiva deste caminho — nenhuma aparece em erro de …
 */
const MENSAGENS_DO_BANCO: readonly RegExp[] = [
  // `query_timeout` do `pg`: o socket ficou mudo e a leitura estourou.
  /query read timeout/i,
  // Servidor/pooler derrubou a conexão no meio (restart do Postgres, blip).
  /connection terminated/i,
  /terminating connection due to administrator command/i,
  /the database system is (starting up|shutting down|in recovery mode)/i,
  /cannot connect now/i,
  // Fila do pool estourada no servidor.
  /too many clients already/i,
  /timeout exceeded when trying to connect/i,
  // `getRequestPool()` sem `SUPABASE_DB_URL` — a instalação não tem banco da IA.
  /supabase_db_url ausente/i,
];

/**
 * `true` só quando dá para PROVAR que a falha veio do banco. Ver o cabeçalho:
 * o custo de um falso positivo é mandar a pessoa olhar o lugar errado de novo.
 */
export function ehFalhaDoBanco(err: unknown): boolean {
  const codigo = (err as { code?: unknown } | null | undefined)?.code;
  if (typeof codigo === "string" && SQLSTATE_SEM_ATENDIMENTO.test(codigo.trim())) {
    return true;
  }

  const mensagem = err instanceof Error ? err.message : typeof err === "string" ? err : "";
  if (mensagem === "") return false;

  return MENSAGENS_DO_BANCO.some((padrao) => padrao.test(mensagem));
}
