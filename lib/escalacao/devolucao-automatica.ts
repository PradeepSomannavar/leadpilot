

import { doesModeProtectOwner } from "@/lib/ai/elegibilidade/ia-com-dono";


export const PRAZO_MIN_MINUTOS = 5;


export const PRAZO_MAX_MINUTOS = 24 * 60;


export const PRAZO_MAX_MINUTOS_DEVOLUCAO = 30 * 24 * 60;


const STATUS_RETURNABLE = new Set(["open", "pending", "claimed", "ai_handling"]);

export interface ConversaEmHandoff {
  id: string;
  organization_id: string;
  channel_session_id: string | null;
  status: string | null;
  assignee_kind: string | null;
  assigned_to_user_id: string | null;
  assigned_at: string | null;
  bot_silenced_until: string | null;
  last_handoff_at: string | null;
  last_outbound_at: string | null;
  status_changed_at: string | null;

  metadata: unknown;
}


export function emModoIaComDono(c: ConversaEmHandoff): boolean {
  return doesModeProtectOwner({ metadata: c.metadata, assignedToUserId: c.assigned_to_user_id });
}


export function lerPrazoDeDevolucaoMinutos(settings: unknown): number | null {
  const routing = (settings as { routing?: unknown } | null)?.routing;
  const value = (routing as { handoff_return_after_minutes?: unknown } | null)
    ?.handoff_return_after_minutes;
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  if (value < PRAZO_MIN_MINUTOS || value > PRAZO_MAX_MINUTOS_DEVOLUCAO) return null;
  return Math.floor(value);
}


export function estaComHumanoDuravel(c: ConversaEmHandoff): boolean {
  if (c.assigned_to_user_id !== null) return true;
  if (c.assignee_kind === "user") return true;
  return c.bot_silenced_until === "infinity";
}

function epoch(iso: string | null): number | null {
  if (!iso) return null;
  const t = new Date(iso).getTime();
  return Number.isFinite(t) ? t : null;
}


export function ultimoSinalHumanoMs(c: ConversaEmHandoff): number | null {
  const candidates = [
    epoch(c.last_handoff_at),
    epoch(c.assigned_at),
    epoch(c.last_outbound_at),
  ].filter((t): t is number => t !== null);
  if (candidates.length === 0) {


    return epoch(c.status_changed_at);
  }
  return Math.max(...candidates);
}

export interface Selecao {
  prazoPorOrg: ReadonlyMap<string, number>;

  sessoesComAgente: ReadonlyMap<string, ReadonlySet<string>>;
  agoraMs: number;
}

export type MotivoDeNaoDevolver =
  | "sem_prazo"
  | "ia_com_dono"
  | "nao_esta_com_humano"
  | "status_nao_devolvivel"
  | "sessao_sem_agente"
  | "sem_relogio"
  | "dentro_do_prazo";

export function avaliarDevolucao(
  c: ConversaEmHandoff,
  sel: Selecao,
): { devolver: true; minutos: number } | { devolver: false; motivo: MotivoDeNaoDevolver } {
  const minutes = sel.prazoPorOrg.get(c.organization_id);
  if (minutes === undefined) return { devolver: false, motivo: "sem_prazo" };


  if (emModoIaComDono(c)) return { devolver: false, motivo: "ia_com_dono" };
  if (!estaComHumanoDuravel(c)) return { devolver: false, motivo: "nao_esta_com_humano" };
  if (!STATUS_RETURNABLE.has(c.status ?? "")) {
    return { devolver: false, motivo: "status_nao_devolvivel" };
  }
  const sessions = sel.sessoesComAgente.get(c.organization_id);
  if (!c.channel_session_id || !sessions?.has(c.channel_session_id)) {
    return { devolver: false, motivo: "sessao_sem_agente" };
  }
  const signal = ultimoSinalHumanoMs(c);
  if (signal === null) return { devolver: false, motivo: "sem_relogio" };
  if (sel.agoraMs - signal < minutes * 60_000) return { devolver: false, motivo: "dentro_do_prazo" };
  return { devolver: true, minutos: minutes };
}


export function selecionarVencidas(
  conversations: readonly ConversaEmHandoff[],
  sel: Selecao,
): Array<{ conversa: ConversaEmHandoff; minutos: number }> {
  const out: Array<{ conversa: ConversaEmHandoff; minutos: number }> = [];
  for (const conversation of conversations) {
    const r = avaliarDevolucao(conversation, sel);
    if (r.devolver) out.push({ conversa: conversation, minutos: r.minutos });
  }
  return out;
}
