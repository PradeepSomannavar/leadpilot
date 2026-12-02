import {
  CONEXAO_CONTA_COMO_OCUPACAO,
  SITUACOES_DO_AGENDAMENTO,
  type SituacaoDaConexao,
  type SituacaoExterna,
} from "./tipos";

import type { Ocupado } from "./horarios-livres";

export interface LinhaDeAgendamento {
  starts_at: string;
  ends_at: string;
  status: string;
}

export interface LinhaDeEventoExterno {
  starts_at: string;
  ends_at: string;
  transparency: string;
  status: string;
  situacaoDaConexao: string;
}

export interface OQueOcupa {
  ocupados: Ocupado[];
  fontesDefasadas: SituacaoDaConexao[];
}

const RELEASE_THE_SLOT = new Set<string>(["cancelled", "no_show"]);

const OCCUPIES_IN_GOOGLE: Record<SituacaoExterna, boolean> = {
  confirmed: true,
  tentative: true,
  cancelled: false,
};

function validInterval(isoStart: string, isoEnd: string): Ocupado | null {
  const start = new Date(isoStart);
  const end = new Date(isoEnd);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return null;
  if (end.getTime() <= start.getTime()) return null;
  return { inicio: start, fim: end };
}

export function ocupadosDoDono(
  appointments: LinhaDeAgendamento[],
  external: LinhaDeEventoExterno[],
): OQueOcupa {
  const busy: Ocupado[] = [];
  const stale = new Set<SituacaoDaConexao>();

  for (const row of appointments) {
    if (RELEASE_THE_SLOT.has(row.status)) continue;
    const interval = validInterval(row.starts_at, row.ends_at);
    if (interval) busy.push(interval);
  }

  for (const row of external) {
    if (row.transparency === "transparent") continue;
    if (OCCUPIES_IN_GOOGLE[row.status as SituacaoExterna] === false) continue;
    const interval = validInterval(row.starts_at, row.ends_at);
    if (!interval) continue;

    const status = row.situacaoDaConexao as SituacaoDaConexao;
    if (CONEXAO_CONTA_COMO_OCUPACAO[status] ?? true) busy.push(interval);
    if (status !== "healthy") {
      stale.add(status);
    }
  }

  return { ocupados: busy, fontesDefasadas: [...stale] };
}

export const SITUACOES_QUE_OCUPAM = SITUACOES_DO_AGENDAMENTO.filter(
  (s) => !RELEASE_THE_SLOT.has(s),
);

export const SITUACOES_QUE_LIBERAM = SITUACOES_DO_AGENDAMENTO.filter((s) =>
  RELEASE_THE_SLOT.has(s),
);

export interface LinhaDeConexao {
  status: string;
  last_sync_at: string | null;
}

export function agendaExternaNuncaLida(connections: LinhaDeConexao[]): boolean {
  const live = connections.filter((c) => c.status !== "disconnected");
  if (live.length === 0) return false;
  return live.every((c) => c.last_sync_at === null);
}
