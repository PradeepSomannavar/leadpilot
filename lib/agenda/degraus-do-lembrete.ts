
export function estaNaHora(now: Date, starts: Date, noticeMin: number): boolean {
  if (starts.getTime() <= now.getTime()) return false;
  return starts.getTime() - noticeMin * 60_000 <= now.getTime();
}

export function vencidoNaMarcacao(starts: Date, stepMin: number, bookedAt: Date | null | undefined): boolean {
  if (!bookedAt) return false;
  return starts.getTime() - stepMin * 60_000 <= bookedAt.getTime();
}


export const ESPERA_PELO_LINK_ATE_MIN = 15;

export type EstadoDoLink = "nao_e_meet" | "pronto" | "pendente" | "indisponivel";

export interface LinkDaReuniao {
  estado: EstadoDoLink;
  url: string | null;
}

export function linkDaReuniao(row: {
  location_kind?: string | null;
  meeting_state?: string | null;
  meeting_url?: string | null;
}): LinkDaReuniao {
  const url = typeof row.meeting_url === "string" && /^https:\/\//i.test(row.meeting_url.trim())
    ? row.meeting_url.trim()
    : null;
  if (row.location_kind !== "google_meet") {
    return row.location_kind === "video_link" && url ? { estado: "pronto", url } : { estado: "nao_e_meet", url: null };
  }
  if (row.meeting_state === "ready" && url) return { estado: "pronto", url };
  if (row.meeting_state === "pending" || row.meeting_state === "not_requested") {
    return { estado: "pendente", url: null };
  }
  return { estado: "indisponivel", url: null };
}

export function esperaPeloLink(link: LinkDaReuniao, starts: Date, now: Date): boolean {
  if (link.estado !== "pendente") return false;
  return starts.getTime() - now.getTime() > ESPERA_PELO_LINK_ATE_MIN * 60_000;
}


export interface LembreteJaReivindicado {
  degrau: number;
  inicio: string;
  status: string;
  enviadoEm: string | null;
}

export function degrauDoDonoAgora(input: {
  agora: Date;
  comeca: Date;
  degraus: number[];
  marcadoEm: Date | null;
  jaReivindicados: LembreteJaReivindicado[];
}): number | null {
  const expired = [...new Set(input.degraus)]
    .filter((d) => Number.isFinite(d) && d > 0)
    .filter((d) => estaNaHora(input.agora, input.comeca, d) && !vencidoNaMarcacao(input.comeca, d, input.marcadoEm))
    .sort((a, b) => a - b);
  const step = expired[0];
  if (step === undefined) return null;

  const target = input.comeca.getTime() - step * 60_000;
  const start = input.comeca.toISOString();
  for (const r of input.jaReivindicados) {
    if (r.degrau === step && Date.parse(r.inicio) === Date.parse(start)) continue;
    if (r.status !== "enviado" || !r.enviadoEm) continue;
    if (target - Date.parse(r.enviadoEm) < (step * 60_000) / 2) return null;
  }
  return step;
}
