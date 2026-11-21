/** POR QUE A LEITURA DA AGENDA DO APARELHO FALHOU — e de quem é a culpa (#4102). */

/** Em vocabulário de CANAL — nunca "waha_400". */
export type MotivoDaFalhaDaAgenda =
  /** O aparelho não entrega a agenda sem o store ligado. Ação: ligar a opção. */
  | "acervo_desligado"
  /** A sessão com o WhatsApp não vale mais (401/403). Ação: reconectar o número. */
  | "sessao_recusada"
  /** O servidor do canal falhou (5xx). Ação: esperar e tentar de novo. */
  | "servidor"
  /** O transporte não respondeu no teto, ou a rede caiu. Ação: conferir a conexão. */
  | "sem_resposta"
  /** O que não se encaixa acima — não invente causa. */
  | "indisponivel";

/** A falha da leitura da agenda, já classificada, COM a causa técnica preservada. */
export class FalhaDaAgendaDoAparelho extends Error {
  constructor(
    public readonly motivo: MotivoDaFalhaDaAgenda,
    public readonly causa: string,
  ) {
    super(causa);
    this.name = "FalhaDaAgendaDoAparelho";
  }
}

/** O status HTTP embutido no erro do transporte (`waha_<operação>_<status>`). */
const STATUS_NO_ERRO = /^waha_(?:[a-z_]+_)?(\d{3})\b/;

/** Falhas de rede/relógio que não são HTTP nenhum. */
const SEM_RESPOSTA =
  /^(waha_timeout\b|fetch failed$)|ECONNREFUSED|ECONNRESET|ENOTFOUND|EAI_AGAIN|socket hang up|aborted/i;

/** Classifica o erro da leitura da agenda. */
export function classificarFalhaDaAgenda(err: unknown): FalhaDaAgendaDoAparelho {
  if (err instanceof FalhaDaAgendaDoAparelho) return err;
  const causa = err instanceof Error ? err.message : String(err);

  // O relógio antes do status: `waha_timeout: …` não traz status nenhum, e um
  // corpo de erro que cite "400" não faz do timeout um 400.
  if (SEM_RESPOSTA.test(causa)) return new FalhaDaAgendaDoAparelho("sem_resposta", causa);

  const status = STATUS_NO_ERRO.exec(causa);
  if (status) {
    const codigo = Number(status[1]);
    // 400 em `contacts/all`: o store da sessão está desligado (doc do WAHA).
    if (codigo === 400) return new FalhaDaAgendaDoAparelho("acervo_desligado", causa);
    if (codigo === 401 || codigo === 403)
      return new FalhaDaAgendaDoAparelho("sessao_recusada", causa);
    if (codigo >= 500) return new FalhaDaAgendaDoAparelho("servidor", causa);
  }
  return new FalhaDaAgendaDoAparelho("indisponivel", causa);
}
