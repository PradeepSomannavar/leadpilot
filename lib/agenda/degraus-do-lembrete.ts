/**
 * AS RÉGUAS DO LEMBRETE — quando um degrau está na hora, e o que fazer com o
 * link da reunião. Puras, sem banco, compartilhadas pelos DOIS lembretes:
 */

/** Está na hora de lembrar? */
export function estaNaHora(agora: Date, comeca: Date, antecedenciaMin: number): boolean {
  if (comeca.getTime() <= agora.getTime()) return false;
  return comeca.getTime() - antecedenciaMin * 60_000 <= agora.getTime();
}

/** A hora deste degrau já tinha passado quando a reunião foi marcada? */
export function vencidoNaMarcacao(comeca: Date, degrauMin: number, marcadoEm: Date | null | undefined): boolean {
  if (!marcadoEm) return false;
  return comeca.getTime() - degrauMin * 60_000 <= marcadoEm.getTime();
}

// ─── O link da reunião ──────────────────────────────────────────────────────

/** Quanto antes do início um lembrete ainda ESPERA o link do Meet ficar pronto. */
export const ESPERA_PELO_LINK_ATE_MIN = 15;

export type EstadoDoLink = "nao_e_meet" | "pronto" | "pendente" | "indisponivel";

export interface LinkDaReuniao {
  estado: EstadoDoLink;
  /** Só existe com `estado = "pronto"`. */
  url: string | null;
}

/** O link que um lembrete pode levar, a partir da linha do compromisso. */
export function linkDaReuniao(linha: {
  location_kind?: string | null;
  meeting_state?: string | null;
  meeting_url?: string | null;
}): LinkDaReuniao {
  const url = typeof linha.meeting_url === "string" && /^https:\/\//i.test(linha.meeting_url.trim())
    ? linha.meeting_url.trim()
    : null;
  if (linha.location_kind !== "google_meet") {
    return linha.location_kind === "video_link" && url ? { estado: "pronto", url } : { estado: "nao_e_meet", url: null };
  }
  if (linha.meeting_state === "ready" && url) return { estado: "pronto", url };
  if (linha.meeting_state === "pending" || linha.meeting_state === "not_requested") {
    return { estado: "pendente", url: null };
  }
  return { estado: "indisponivel", url: null };
}

/** O lembrete deve esperar o link nesta rodada? */
export function esperaPeloLink(link: LinkDaReuniao, comeca: Date, agora: Date): boolean {
  if (link.estado !== "pendente") return false;
  return comeca.getTime() - agora.getTime() > ESPERA_PELO_LINK_ATE_MIN * 60_000;
}

// ─── O degrau do lembrete do DONO ───────────────────────────────────────────

/** Um lembrete ao dono já reivindicado para este compromisso e este destino. */
export interface LembreteJaReivindicado {
  degrau: number;
  /** O `starts_at` a que ele se referia — muda quando a reunião é remarcada. */
  inicio: string;
  status: string;
  enviadoEm: string | null;
}

/** Qual degrau do lembrete ao dono sai AGORA — ou `null`. */
export function degrauDoDonoAgora(input: {
  agora: Date;
  comeca: Date;
  degraus: number[];
  marcadoEm: Date | null;
  jaReivindicados: LembreteJaReivindicado[];
}): number | null {
  const vencidos = [...new Set(input.degraus)]
    .filter((d) => Number.isFinite(d) && d > 0)
    .filter((d) => estaNaHora(input.agora, input.comeca, d) && !vencidoNaMarcacao(input.comeca, d, input.marcadoEm))
    .sort((a, b) => a - b);
  const degrau = vencidos[0];
  if (degrau === undefined) return null;

  const alvo = input.comeca.getTime() - degrau * 60_000;
  const inicio = input.comeca.toISOString();
  for (const r of input.jaReivindicados) {
    // A mesma data e o mesmo degrau: quem decide é a chave única (a entrega
    // pendente é retomada; a resolvida não sai de novo).
    if (r.degrau === degrau && Date.parse(r.inicio) === Date.parse(inicio)) continue;
    if (r.status !== "enviado" || !r.enviadoEm) continue;
    if (alvo - Date.parse(r.enviadoEm) < (degrau * 60_000) / 2) return null;
  }
  return degrau;
}
