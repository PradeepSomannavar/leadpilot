
export type MotivoDaFalhaDaAgenda =
  | "acervo_desligado"
  | "sessao_recusada"
  | "servidor"
  | "sem_resposta"
  | "indisponivel";

export class FalhaDaAgendaDoAparelho extends Error {
  constructor(
    public readonly motivo: MotivoDaFalhaDaAgenda,
    public readonly causa: string,
  ) {
    super(causa);
    this.name = "FalhaDaAgendaDoAparelho";
  }
}

const STATUS_IN_ERROR = /^waha_(?:[a-z_]+_)?(\d{3})\b/;

const WITHOUT_RESPONSE =
  /^(waha_timeout\b|fetch failed$)|ECONNREFUSED|ECONNRESET|ENOTFOUND|EAI_AGAIN|socket hang up|aborted/i;

export function classificarFalhaDaAgenda(err: unknown): FalhaDaAgendaDoAparelho {
  if (err instanceof FalhaDaAgendaDoAparelho) return err;
  const causeLocal2 = err instanceof Error ? err.message : String(err);

  if (WITHOUT_RESPONSE.test(causeLocal2)) return new FalhaDaAgendaDoAparelho("sem_resposta", causeLocal2);

  const status = STATUS_IN_ERROR.exec(causeLocal2);
  if (status) {
    const code = Number(status[1]);
    if (code === 400) return new FalhaDaAgendaDoAparelho("acervo_desligado", causeLocal2);
    if (code === 401 || code === 403)
      return new FalhaDaAgendaDoAparelho("sessao_recusada", causeLocal2);
    if (code >= 500) return new FalhaDaAgendaDoAparelho("servidor", causeLocal2);
  }
  return new FalhaDaAgendaDoAparelho("indisponivel", causeLocal2);
}
