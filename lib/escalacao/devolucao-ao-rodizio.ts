
import { doesModeProtectOwner } from "@/lib/ai/elegibilidade/ia-com-dono";
import { PRAZO_MAX_MINUTOS, PRAZO_MIN_MINUTOS } from "@/lib/escalacao/devolucao-automatica";




export const MAX_DEVOLUCOES_AO_RODIZIO = 2;


export const JANELA_DE_EXCLUSAO_MINUTOS = 24 * 60;


export const JANELA_DE_ENTREGA_RECENTE_MINUTOS = 3 * 60;


export const CHAVE_DA_DEVOLUCAO_AO_RODIZIO = "devolucao_ao_rodizio";


const STATUS_RETURNABLE = new Set(["open", "pending", "claimed", "ai_handling"]);


export const MOTIVO_DO_RODIZIO = "routing";

export interface ExclusaoDoRodizio {

  user_id: string;

  ate: string;
}

export interface MarcasDeDevolucaoAoRodizio {
  devolucoes: number;
  exclusoes: ExclusaoDoRodizio[];
  ultima_devolucao_em?: string;
}


export interface ConversaEntregueAoRodizio {
  id: string;
  organization_id: string;
  status: string | null;
  assigned_to_user_id: string | null;
  metadata: unknown;

  ultimoEventoMotivo: string | null;

  entregueEm: string | null;
}


export function lerPrazoDeDevolucaoAoRodizioMinutos(settings: unknown): number | null {
  const routing = (settings as { routing?: unknown } | null)?.routing;
  const value = (routing as { unanswered_return_minutes?: unknown } | null)
    ?.unanswered_return_minutes;
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  if (value < PRAZO_MIN_MINUTOS || value > PRAZO_MAX_MINUTOS) return null;
  return Math.floor(value);
}


export function lerMarcasDeDevolucaoAoRodizio(metadata: unknown): MarcasDeDevolucaoAoRodizio {
  const empty: MarcasDeDevolucaoAoRodizio = { devolucoes: 0, exclusoes: [] };
  if (!metadata || typeof metadata !== "object" || Array.isArray(metadata)) return empty;
  const raw = (metadata as Record<string, unknown>)[CHAVE_DA_DEVOLUCAO_AO_RODIZIO];
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return empty;
  const object = raw as Record<string, unknown>;

  const returns =
    typeof object.devolucoes === "number" && Number.isFinite(object.devolucoes) && object.devolucoes > 0
      ? Math.floor(object.devolucoes)
      : 0;

  const exclusions: ExclusaoDoRodizio[] = Array.isArray(object.exclusoes)
    ? object.exclusoes.flatMap((input) => {
        if (!input || typeof input !== "object" || Array.isArray(input)) return [];
        const item = input as Record<string, unknown>;
        if (typeof item.user_id !== "string" || item.user_id.length === 0) return [];
        if (typeof item.ate !== "string" || Number.isNaN(Date.parse(item.ate))) return [];
        return [{ user_id: item.user_id, ate: item.ate }];
      })
    : [];

  const last =
    typeof object.ultima_devolucao_em === "string" && !Number.isNaN(Date.parse(object.ultima_devolucao_em))
      ? object.ultima_devolucao_em
      : undefined;

  return { devolucoes: returns, exclusoes: exclusions, ...(last ? { ultima_devolucao_em: last } : {}) };
}


export function contarDevolucoesAoRodizio(metadata: unknown): number {
  return lerMarcasDeDevolucaoAoRodizio(metadata).devolucoes;
}


export function pessoaExcluidaDoRodizio(metadata: unknown, userId: string, nowMs: number): boolean {
  return lerMarcasDeDevolucaoAoRodizio(metadata).exclusoes.some(
    (e) => e.user_id === userId && Date.parse(e.ate) > nowMs,
  );
}


export function filtrarCandidatosExcluidos<T extends { userId: string }>(
  candidates: readonly T[],
  metadata: unknown,
  nowMsLocal: number,
): T[] {
  const { exclusoes: exclusionsLocal1 } = lerMarcasDeDevolucaoAoRodizio(metadata);
  if (exclusionsLocal1.length === 0) return [...candidates];
  return candidates.filter(
    (c) => !exclusionsLocal1.some((e) => e.user_id === c.userId && Date.parse(e.ate) > nowMsLocal),
  );
}


export function registrarDevolucaoAoRodizio(
  metadata: unknown,
  userId: string,
  nowMsLocal2: number,
): Record<string, unknown> {
  const current = lerMarcasDeDevolucaoAoRodizio(metadata);
  const live = current.exclusoes.filter((e) => Date.parse(e.ate) > nowMsLocal2 && e.user_id !== userId);
  const until = new Date(nowMsLocal2 + JANELA_DE_EXCLUSAO_MINUTOS * 60_000).toISOString();
  const base =
    metadata && typeof metadata === "object" && !Array.isArray(metadata)
      ? { ...(metadata as Record<string, unknown>) }
      : {};
  return {
    ...base,
    [CHAVE_DA_DEVOLUCAO_AO_RODIZIO]: {
      devolucoes: current.devolucoes + 1,
      exclusoes: [...live, { user_id: userId, ate: until }],
      ultima_devolucao_em: new Date(nowMsLocal2).toISOString(),
    } satisfies MarcasDeDevolucaoAoRodizio,
  };
}


export function houveRespostaHumanaDepoisDaEntrega(
  deliveredIn: string,
  lastReplyHumanIn: string | null,
): boolean {
  if (!lastReplyHumanIn) return false;
  const delivery = Date.parse(deliveredIn);
  const reply = Date.parse(lastReplyHumanIn);
  if (Number.isNaN(delivery) || Number.isNaN(reply)) return true;
  return reply > delivery;
}

export interface Selecao {
  prazoPorOrg: ReadonlyMap<string, number>;
  agoraMs: number;
}

export type MotivoDeNaoDevolver =
  | "sem_prazo"
  | "status_nao_devolvivel"
  | "ia_com_dono"
  | "sem_dono"
  | "ciclos_esgotados"
  | "ultimo_evento_nao_e_rodizio"
  | "sem_entrega"
  | "entrega_antiga"
  | "dentro_do_prazo";


export function avaliarEntregaAoRodizio(
  c: ConversaEntregueAoRodizio,
  sel: Selecao,
): { candidata: true; minutos: number; entregueEm: string } | { candidata: false; motivo: MotivoDeNaoDevolver } {
  const minutes = sel.prazoPorOrg.get(c.organization_id);
  if (minutes === undefined) return { candidata: false, motivo: "sem_prazo" };
  if (!STATUS_RETURNABLE.has(c.status ?? "")) return { candidata: false, motivo: "status_nao_devolvivel" };


  if (doesModeProtectOwner({ metadata: c.metadata, assignedToUserId: c.assigned_to_user_id })) {
    return { candidata: false, motivo: "ia_com_dono" };
  }


  if (c.assigned_to_user_id === null) return { candidata: false, motivo: "sem_dono" };
  if (contarDevolucoesAoRodizio(c.metadata) >= MAX_DEVOLUCOES_AO_RODIZIO) {
    return { candidata: false, motivo: "ciclos_esgotados" };
  }
  if (c.ultimoEventoMotivo !== MOTIVO_DO_RODIZIO) {
    return { candidata: false, motivo: "ultimo_evento_nao_e_rodizio" };
  }
  const deliveryMs = c.entregueEm === null ? NaN : Date.parse(c.entregueEm);
  if (Number.isNaN(deliveryMs)) return { candidata: false, motivo: "sem_entrega" };


  if (sel.agoraMs - deliveryMs > JANELA_DE_ENTREGA_RECENTE_MINUTOS * 60_000) {
    return { candidata: false, motivo: "entrega_antiga" };
  }
  if (sel.agoraMs - deliveryMs < minutes * 60_000) return { candidata: false, motivo: "dentro_do_prazo" };
  return { candidata: true, minutos: minutes, entregueEm: c.entregueEm! };
}


export function selecionarCandidatasAoRodizio(
  conversations: readonly ConversaEntregueAoRodizio[],
  sel: Selecao,
): Array<{ conversa: ConversaEntregueAoRodizio; minutos: number; entregueEm: string }> {
  const out: Array<{ conversa: ConversaEntregueAoRodizio; minutos: number; entregueEm: string }> = [];
  for (const conversation of conversations) {
    const r = avaliarEntregaAoRodizio(conversation, sel);
    if (r.candidata) out.push({ conversa: conversation, minutos: r.minutos, entregueEm: r.entregueEm });
  }
  return out;
}
