/** A JANELA DE MANUTENÇÃO — a régua pura da pausa agendada (issue #2388). */
import { canalDesativado } from "@/lib/channels/desativado";

export type StatusDaAgenda = "scheduled" | "running" | "done" | "cancelled";

export type AgendaDePausa = {
  starts_at: string;
  ends_at: string;
  status: StatusDaAgenda | string;
};

/** O que o cron faz com a agenda nesta batida. */
export type AcaoDaAgenda =
  /** ainda não abriu a janela — espera a próxima batida; */
  | "aguardando"
  /** janela abriu: pausa o escopo ainda ligado (se nada da outra ponta rodar, fica assim até o fim); */
  | "pausar"
  /** janela fechou: retoma SÓ o que esta agenda pausou; */
  | "retomar"
  /** não faz nada (dentro da janela já pausada, cancelada ou encerrada); */
  | "nada"
  /** agendada que já passou inteira: NÃO pausa depois do fim, só encerra; */
  | "expirada";

const instanteDe = (valor: string | Date): number =>
  valor instanceof Date ? valor.getTime() : new Date(valor).getTime();

/** A régua da janela, em instantes absolutos. */
export function acaoDaAgenda(agenda: AgendaDePausa, agora: Date): AcaoDaAgenda {
  const inicio = instanteDe(agenda.starts_at);
  const fim = instanteDe(agenda.ends_at);
  const t = agora.getTime();

  if (agenda.status === "cancelled" || agenda.status === "done") return "nada";

  if (agenda.status === "running") {
    return t < fim ? "nada" : "retomar";
  }

  // scheduled (ou estado futuro que ainda nem começou)
  if (t < inicio) return "aguardando";
  if (t < fim) return "pausar";
  return "expirada";
}

/** Quem a agenda pode pausar: ligado e não arquivado (o `where` da RPC cuida do arquivado). */
export function canalElegivelParaPausa(metadata: unknown): boolean {
  return !canalDesativado(metadata);
}

/** Quem a agenda pode retomar: pausado POR ESTA janela. */
export function canalElegivelParaRetomada(metadata: unknown, agendaId: string): boolean {
  if (!canalDesativado(metadata)) return false;
  const m = (metadata ?? {}) as Record<string, unknown>;
  if (m.disabled_by !== "schedule") return false;
  return m.disabled_schedule_id === agendaId;
}

/**
 * A OUTRA janela aberta agora que também cobre o canal — quem herda a pausa
 * quando esta termina.
 */
export function janelaQueHerdaAPausa<
  T extends AgendaDePausa & { id: string; organization_id: string; channel_session_id: string | null },
>(agenda: T, canalId: string, vivas: readonly T[], agora: Date): T | undefined {
  const t = agora.getTime();
  return vivas.find(
    (outra) =>
      outra.id !== agenda.id &&
      outra.organization_id === agenda.organization_id &&
      (outra.channel_session_id === null || outra.channel_session_id === canalId) &&
      (outra.status === "scheduled" || outra.status === "running") &&
      instanteDe(outra.starts_at) <= t &&
      t < instanteDe(outra.ends_at),
  );
}
