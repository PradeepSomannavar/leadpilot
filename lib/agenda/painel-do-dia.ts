import type { SupabaseClient } from "@supabase/supabase-js";

import { janelaDoDiaNoFuso, listaAgendamentos } from "./consulta";

const LIVE_STATUSES = new Set(["pending", "confirmed"]);

export interface ReservaDoPainel {
  id: string;
  inicio: string;
  fim: string;
  situacao: string;
  turmaId: string | null;
  turma: string | null;
  capacidade: number | null;
  pessoas: number;
}

export interface LinhaDoPainelDoDia {
  turmaId: string;
  turma: string | null;
  inicio: string;
  fim: string;
  capacidade: number | null;
  reservas: number;
  pessoasEsperadas: number;
  confirmadas: number;
  percentual: number | null;
}

export interface TotaisDoPainelDoDia {
  turmas: number;
  reservas: number;
  pessoasEsperadas: number;
  confirmadas: number;
  capacidade: number;
  percentual: number | null;
}

export interface PainelDoDia {
  dia: string;
  fuso: string;
  linhas: LinhaDoPainelDoDia[];
  totais: TotaisDoPainelDoDia;
  vazio: boolean;
  truncado: boolean;
}

function percentageOf(confirmed: number, reservations: number): number | null {
  if (reservations <= 0) return null;
  return Math.round((confirmed * 100) / reservations);
}

export function resumirPainelDoDia(
  day: string,
  timezone: string,
  reservations: readonly ReservaDoPainel[],
): PainelDoDia {
  const window = janelaDoDiaNoFuso(day, timezone) ?? {
    de: `${day}T00:00:00.000Z`,
    ate: `${day}T23:59:59.999Z`,
  };
  const from = Date.parse(window.de);
  const until = Date.parse(window.ate);

  const byClass = new Map<string, LinhaDoPainelDoDia>();

  for (const reservation of reservations) {
    if (!reservation.turmaId) continue;
    if (!LIVE_STATUSES.has(reservation.situacao)) continue;
    const start = Date.parse(reservation.inicio);
    if (Number.isNaN(start) || start < from || start >= until) continue;

    const current = byClass.get(reservation.turmaId) ?? {
      turmaId: reservation.turmaId,
      turma: reservation.turma,
      inicio: reservation.inicio,
      fim: reservation.fim,
      capacidade: reservation.capacidade,
      reservas: 0,
      pessoasEsperadas: 0,
      confirmadas: 0,
      percentual: null,
    };

    current.reservas += 1;
    current.pessoasEsperadas += Math.max(1, Math.trunc(reservation.pessoas));
    if (reservation.situacao === "confirmed") current.confirmadas += 1;
    if (Date.parse(reservation.inicio) < Date.parse(current.inicio)) {
      current.inicio = reservation.inicio;
      current.fim = reservation.fim;
    }
    byClass.set(reservation.turmaId, current);
  }

  const rows = [...byClass.values()]
    .map((row) => ({ ...row, percentual: percentageOf(row.confirmadas, row.reservas) }))
    .sort((a, b) => Date.parse(a.inicio) - Date.parse(b.inicio) || a.turmaId.localeCompare(b.turmaId));

  const totals = rows.reduce<TotaisDoPainelDoDia>(
    (acc, row) => ({
      turmas: acc.turmas + 1,
      reservas: acc.reservas + row.reservas,
      pessoasEsperadas: acc.pessoasEsperadas + row.pessoasEsperadas,
      confirmadas: acc.confirmadas + row.confirmadas,
      capacidade: acc.capacidade + (row.capacidade ?? 0),
      percentual: null,
    }),
    { turmas: 0, reservas: 0, pessoasEsperadas: 0, confirmadas: 0, capacidade: 0, percentual: null },
  );

  return {
    dia: day,
    fuso: timezone,
    linhas: rows,
    totais: { ...totals, percentual: percentageOf(totals.confirmadas, totals.reservas) },
    vazio: rows.length === 0,
    truncado: false,
  };
}

export async function lerPainelDoDia(
  supabase: SupabaseClient,
  organizationId: string,
  day: string,
  timezone: string,
): Promise<PainelDoDia> {
  const window = janelaDoDiaNoFuso(day, timezone);
  if (!window) return resumirPainelDoDia(day, timezone, []);

  const result = await listaAgendamentos(supabase, organizationId, {
    de: window.de,
    ate: window.ate,
    limite: 500,
  });
  if (!result.ok) throw new Error(result.motivoParaOperador);

  const reservations: ReservaDoPainel[] = [];
  for (const appointment of result.agendamentos) {
    if (!appointment.servico) continue;
    reservations.push({
      id: appointment.id,
      inicio: appointment.iniciaEm,
      fim: appointment.terminaEm,
      situacao: appointment.situacao,
      turmaId: appointment.servico.occurrence_id,
      turma: appointment.tipo?.nome ?? appointment.titulo,
      capacidade: appointment.servico.capacity_limit,
      pessoas: appointment.servico.pessoas,
    });
  }

  return { ...resumirPainelDoDia(day, timezone, reservations), truncado: Boolean(result.proximo) };
}
