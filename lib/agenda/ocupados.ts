/** O que ocupa um horário — e o que só parece ocupar. */
import {
  CONEXAO_CONTA_COMO_OCUPACAO,
  SITUACOES_DO_AGENDAMENTO,
  type SituacaoDaConexao,
  type SituacaoExterna,
} from "./tipos";

import type { Ocupado } from "./horarios-livres";

/** A linha de `calendar_appointments` como o banco a devolve. */
export interface LinhaDeAgendamento {
  starts_at: string;
  ends_at: string;
  status: string;
}

/** A linha de `calendar_external_events`, já com a situação da conexão junto. */
export interface LinhaDeEventoExterno {
  starts_at: string;
  ends_at: string;
  transparency: string;
  status: string;
  situacaoDaConexao: string;
}

export interface OQueOcupa {
  ocupados: Ocupado[];
  /**
   * As situações de conexão que produziram algum conflito e NÃO estão
   * saudáveis — para a tela dizer "sua agenda do Google desconectou;
   */
  fontesDefasadas: SituacaoDaConexao[];
}

/**
 * Situações do agendamento que LIBERAM o horário. Todo o resto ocupa —
 * inclusive um valor que ainda não exista neste vocabulário.
 */
const LIBERAM_O_HORARIO = new Set<string>(["cancelled", "no_show"]);

/** O que cada situação de evento externo faz com o horário. */
const OCUPA_NO_GOOGLE: Record<SituacaoExterna, boolean> = {
  confirmed: true,
  tentative: true,
  cancelled: false,
};

function intervaloValido(inicioISO: string, fimISO: string): Ocupado | null {
  const inicio = new Date(inicioISO);
  const fim = new Date(fimISO);
  if (Number.isNaN(inicio.getTime()) || Number.isNaN(fim.getTime())) return null;
  if (fim.getTime() <= inicio.getTime()) return null;
  return { inicio, fim };
}

export function ocupadosDoDono(
  agendamentos: LinhaDeAgendamento[],
  externos: LinhaDeEventoExterno[],
): OQueOcupa {
  const ocupados: Ocupado[] = [];
  const defasadas = new Set<SituacaoDaConexao>();

  for (const linha of agendamentos) {
    if (LIBERAM_O_HORARIO.has(linha.status)) continue;
    const intervalo = intervaloValido(linha.starts_at, linha.ends_at);
    if (intervalo) ocupados.push(intervalo);
  }

  for (const linha of externos) {
    if (linha.transparency === "transparent") continue;
    // Situação fora do vocabulário ocupa — o mesmo desfecho seguro do lado do
    // CRM: o que não se conhece bloqueia, nunca libera.
    if (OCUPA_NO_GOOGLE[linha.status as SituacaoExterna] === false) continue;
    const intervalo = intervaloValido(linha.starts_at, linha.ends_at);
    if (!intervalo) continue;

    // ⚠️ A CONEXÃO CAÍDA CONTINUA OCUPANDO (DECISÃO 3.2, versão corrigida).
    const situacao = linha.situacaoDaConexao as SituacaoDaConexao;
    if (CONEXAO_CONTA_COMO_OCUPACAO[situacao] ?? true) ocupados.push(intervalo);
    if (situacao !== "healthy") {
      defasadas.add(situacao);
    }
  }

  return { ocupados, fontesDefasadas: [...defasadas] };
}

/**
 * As situações que OCUPAM, derivadas — e ela existe para ser VERIFICADA, não
 * para ser lida.
 */
export const SITUACOES_QUE_OCUPAM = SITUACOES_DO_AGENDAMENTO.filter(
  (s) => !LIBERAM_O_HORARIO.has(s),
);

/** O par: as que liberam. Exportada para o mesmo teste poder somar as duas. */
export const SITUACOES_QUE_LIBERAM = SITUACOES_DO_AGENDAMENTO.filter((s) =>
  LIBERAM_O_HORARIO.has(s),
);

/** Uma linha de `calendar_connections`, no que interessa para saber se dá para confiar. */
export interface LinhaDeConexao {
  status: string;
  last_sync_at: string | null;
}

/** A agenda externa deste dono é confiável AGORA? */
export function agendaExternaNuncaLida(conexoes: LinhaDeConexao[]): boolean {
  const vivas = conexoes.filter((c) => c.status !== "disconnected");
  if (vivas.length === 0) return false;
  return vivas.every((c) => c.last_sync_at === null);
}
