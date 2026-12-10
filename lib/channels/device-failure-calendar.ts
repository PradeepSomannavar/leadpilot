
export type ScheduleFailureReason =
  | "acervo_desligado"
  | "sessao_recusada"
  | "servidor"
  | "sem_resposta"
  | "indisponivel";

export class DeviceScheduleFailure extends Error {
  constructor(
    public readonly motivo: ScheduleFailureReason,
    public readonly causa: string,
  ) {
    super(causa);
    this.name = "FalhaDaAgendaDoAparelho";
  }
}

const STATUS_IN_ERROR = /^waha_(?:[a-z_]+_)?(\d{3})\b/;

const WITHOUT_RESPONSE =
  /^(waha_timeout\b|fetch failed$)|ECONNREFUSED|ECONNRESET|ENOTFOUND|EAI_AGAIN|socket hang up|aborted/i;

export function classifyScheduleFailure(err: unknown): DeviceScheduleFailure {
  if (err instanceof DeviceScheduleFailure) return err;
  const causeLocal2 = err instanceof Error ? err.message : String(err);

  if (WITHOUT_RESPONSE.test(causeLocal2)) return new DeviceScheduleFailure("sem_resposta", causeLocal2);

  const status = STATUS_IN_ERROR.exec(causeLocal2);
  if (status) {
    const code = Number(status[1]);
    if (code === 400) return new DeviceScheduleFailure("acervo_desligado", causeLocal2);
    if (code === 401 || code === 403)
      return new DeviceScheduleFailure("sessao_recusada", causeLocal2);
    if (code >= 500) return new DeviceScheduleFailure("servidor", causeLocal2);
  }
  return new DeviceScheduleFailure("indisponivel", causeLocal2);
}
