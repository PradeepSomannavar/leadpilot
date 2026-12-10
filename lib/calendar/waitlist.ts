import { z } from "zod";

import { scheduleWindowSchema, type ScheduleWindow } from "@/lib/schemas/routing";
import { localLabel } from "@/lib/time/agora";

import { localDayOfWeek, partsInTimeZone } from "./time-zone";

export type WaitlistStatus = "waiting" | "offered" | "booked" | "expired" | "cancelled";

export interface WaitlistEntry {
  id: string;
  contactId: string;
  eventTypeId: string;
  ownerUserId: string | null;
  janelas: ScheduleWindow[];
  antecedenciaMinimaHoras: number;
  validoAte: Date | null;
  urgencia: number;
  createdAt: Date;
  vagaRecusadaInicio?: Date | null;
}

export interface OpenSlot {
  appointmentId: string;
  startsAt: Date;
  endsAt: Date;
  ownerUserId: string | null;
  timeZone: string;
}

export interface WaitlistService {
  eventTypeId: string;
  nome: string;
  duracaoMinutos: number;
  avisoMinimoMinutos: number;
}

export type RejectionReason =
  | "vaga_no_passado"
  | "servico_nao_cabe"
  | "profissional_diferente"
  | "fora_da_janela"
  | "antecedencia_insuficiente"
  | "inscricao_vencida"
  | "vaga_ja_recusada";

export type WaitlistOfferDecision =
  | { cabe: true }
  | { cabe: false; motivo: RejectionReason };

const OFFER_MINUTES = z.number().int().min(1).max(1440);

export const waitlistConfigSchema = z
  .strictObject({
    ativa: z.boolean(),
    prazo_maximo_minutos: OFFER_MINUTES,
    margem_antes_minutos: z.number().int().min(0).max(1440),
    prazo_minimo_minutos: OFFER_MINUTES,
  })
  .refine((c) => c.prazo_minimo_minutos <= c.prazo_maximo_minutos, {
    message: "The minimum notice can't be longer than the maximum.",
  });
export type WaitlistConfig = z.infer<typeof waitlistConfigSchema>;

export const waitlistWindowsSchema = z.array(scheduleWindowSchema).max(50);

const HHMM = /^([01]\d|2[0-3]):([0-5]\d)$/;

export function wallTimeMinutes(time: string): number | null {
  const m = HHMM.exec(time.trim());
  if (!m) return null;
  return Number(m[1]) * 60 + Number(m[2]);
}

function localWallTime(instant: Date, timezone: string): { dow: number; minutos: number } {
  const p = partsInTimeZone(instant, timezone);
  return { dow: localDayOfWeek(instant, timezone), minutos: p.hora * 60 + p.minuto };
}

export function fitsWindow(
  windows: readonly ScheduleWindow[],
  start: Date,
  durationMinutes: number,
  timezone: string,
): boolean {
  if (windows.length === 0) return true;
  const { dow, minutos: minutes } = localWallTime(start, timezone);
  const end = minutes + durationMinutes;
  if (end > 24 * 60) return false;
  return windows.some((window) => {
    if (window.dow !== dow) return false;
    const from = wallTimeMinutes(window.start);
    const until = wallTimeMinutes(window.end);
    if (from === null || until === null) return false;
    return minutes >= from && end <= until;
  });
}

export function decideWaitlistOffer(
  slot: OpenSlot,
  service: WaitlistService,
  enrollment: WaitlistEntry,
  now: Date,
): WaitlistOfferDecision {
  const start = slot.startsAt.getTime();
  const endOfSlot = slot.endsAt.getTime();
  if (start <= now.getTime()) return { cabe: false, motivo: "vaga_no_passado" };
  if (enrollment.vagaRecusadaInicio?.getTime() === start) {
    return { cabe: false, motivo: "vaga_ja_recusada" };
  }
  const durationMs = service.duracaoMinutos * 60_000;
  if (start + durationMs > endOfSlot) return { cabe: false, motivo: "servico_nao_cabe" };
  if (enrollment.ownerUserId !== null && enrollment.ownerUserId !== slot.ownerUserId) {
    return { cabe: false, motivo: "profissional_diferente" };
  }
  if (!fitsWindow(enrollment.janelas, slot.startsAt, service.duracaoMinutos, slot.timeZone)) {
    return { cabe: false, motivo: "fora_da_janela" };
  }
  if (enrollment.validoAte !== null && enrollment.validoAte.getTime() < now.getTime()) {
    return { cabe: false, motivo: "inscricao_vencida" };
  }
  const noticeMs =
    Math.max(enrollment.antecedenciaMinimaHoras * 60, service.avisoMinimoMinutos) * 60_000;
  if (start - now.getTime() < noticeMs) {
    return { cabe: false, motivo: "antecedencia_insuficiente" };
  }
  return { cabe: true };
}

export function sortQueue(enrollments: readonly WaitlistEntry[]): WaitlistEntry[] {
  return [...enrollments].sort(
    (a, b) =>
      b.urgencia - a.urgencia ||
      a.createdAt.getTime() - b.createdAt.getTime() ||
      a.id.localeCompare(b.id),
  );
}

export interface WaitlistCandidate {
  inscricao: WaitlistEntry;
  servico: WaitlistService;
}

export function waitlistCandidates(
  slot: OpenSlot,
  queue: readonly WaitlistEntry[],
  serviceOf: (eventTypeId: string) => WaitlistService | null,
  now: Date,
): WaitlistCandidate[] {
  const candidates: WaitlistCandidate[] = [];
  for (const enrollment of sortQueue(queue)) {
    const service = serviceOf(enrollment.eventTypeId);
    if (service && decideWaitlistOffer(slot, service, enrollment, now).cabe) {
      candidates.push({ inscricao: enrollment, servico: service });
    }
  }
  return candidates;
}

export function chooseCandidate(
  slot: OpenSlot,
  queue: readonly WaitlistEntry[],
  serviceOf: (eventTypeId: string) => WaitlistService | null,
  now: Date,
): WaitlistCandidate | null {
  return waitlistCandidates(slot, queue, serviceOf, now)[0] ?? null;
}

export function offerDeadline(
  slot: OpenSlot,
  now: Date,
  config: WaitlistConfig,
): Date | null {
  const limit = Math.min(
    slot.startsAt.getTime() - config.margem_antes_minutos * 60_000,
    now.getTime() + config.prazo_maximo_minutos * 60_000,
  );
  if (limit - now.getTime() < config.prazo_minimo_minutos * 60_000) return null;
  return new Date(limit);
}

export function offerText(
  slot: OpenSlot,
  service: WaitlistService,
  expiresAt: Date,
): string {
  const when = localLabel(slot.startsAt, slot.timeZone);
  const limit = localLabel(expiresAt, slot.timeZone);
  const until = limit.slice(-5);
  return (
    `${when} opened up for ${service.nome} (${service.duracaoMinutos} min). Do you want this time? Reply YES by ${until} — if I don't get a reply by then, it goes to the next person on the list.`
  );
}
