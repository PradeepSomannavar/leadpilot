import type { SupabaseClient } from "@supabase/supabase-js";

import { dayWindowInTimeZone, listAppointments } from "./consulta";

const LIVE_STATUSES = new Set(["pending", "confirmed"]);

export interface DashboardBooking {
  id: string;
  inicio: string;
  fim: string;
  situacao: string;
  turmaId: string | null;
  turma: string | null;
  capacidade: number | null;
  pessoas: number;
}

export interface DailyDashboardRow {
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

export interface DailyDashboardTotals {
  turmas: number;
  reservas: number;
  pessoasEsperadas: number;
  confirmadas: number;
  capacidade: number;
  percentual: number | null;
}

export interface DailyDashboard {
  dia: string;
  fuso: string;
  linhas: DailyDashboardRow[];
  totais: DailyDashboardTotals;
  vazio: boolean;
  truncado: boolean;
}

function percentageOf(confirmed: number, reservations: number): number | null {
  if (reservations <= 0) return null;
  return Math.round((confirmed * 100) / reservations);
}

export function summarizeDailyDashboard(
  day: string,
  timezone: string,
  reservations: readonly DashboardBooking[],
): DailyDashboard {
  const window = dayWindowInTimeZone(day, timezone) ?? {
    de: `${day}T00:00:00.000Z`,
    ate: `${day}T23:59:59.999Z`,
  };
  const from = Date.parse(window.de);
  const until = Date.parse(window.ate);

  const byClass = new Map<string, DailyDashboardRow>();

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

  const totals = rows.reduce<DailyDashboardTotals>(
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

export async function readDailyDashboard(
  supabase: SupabaseClient,
  organizationId: string,
  day: string,
  timezone: string,
): Promise<DailyDashboard> {
  const window = dayWindowInTimeZone(day, timezone);
  if (!window) return summarizeDailyDashboard(day, timezone, []);

  const result = await listAppointments(supabase, organizationId, {
    de: window.de,
    ate: window.ate,
    limite: 500,
  });
  if (!result.ok) throw new Error(result.motivoParaOperador);

  const reservations: DashboardBooking[] = [];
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

  return { ...summarizeDailyDashboard(day, timezone, reservations), truncado: Boolean(result.proximo) };
}
