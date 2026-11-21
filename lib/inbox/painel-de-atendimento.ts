/** O PAINEL DE ATENDIMENTO — três colunas para quem atende um número só. */

import { comandosDaFila, esperaDaConversa, silencioVigente, STATUS_ENCERRADOS } from "@/lib/inbox/comando-da-conversa";
import { inicioDoDia } from "@/lib/notifications/push-de-venda";
import { dataIsoNoFuso } from "@/lib/propostas/data-no-fuso";

export interface ConversaDoPainel {
  id: string;
  status: string;
  comando_da_conversa?: string | null;
  created_at: string;
  last_inbound_at: string | null;
  last_outbound_at: string | null;
  last_message_at: string | null;
  awaiting_since: string | null;
  service_closed_at?: string | null;
  status_changed_at?: string | null;
  bot_silenced_until?: string | null;
  is_group?: boolean | null;
  contacts?: { force_human?: boolean | null; is_blocked?: boolean | null } | null;
}

export interface ColunasDoPainel<C extends ConversaDoPainel> {
  aguardando: Array<C & { esperandoDesde: string }>;
  emAtendimento: C[];
  atendidosHoje: C[];
}

const ms = (iso: string | null | undefined) => (iso ? new Date(iso).getTime() : Number.NaN);

/**
 * As três consultas da tela. A rota corta em 100, e por isso há duas para as
 * conversas vivas:
 */
export function consultasDoPainel({
  numero,
  automaticoDaOrg,
  fuso,
  agora = new Date(),
}: {
  numero: string;
  automaticoDaOrg: boolean | undefined;
  fuso: string | null | undefined;
  agora?: Date;
}) {
  const filtroNumero = numero ? `&channel_session_id=${numero}` : "";
  const desde = encodeURIComponent(inicioDoDia(agora, fuso).toISOString());
  return {
    abertas: `/api/v1/conversations?exclude_finished=true&limit=100${filtroNumero}`,
    fila: `/api/v1/conversations?comando=${comandosDaFila(automaticoDaOrg).join(",")}&limit=100${filtroNumero}`,
    encerradas: `/api/v1/conversations?status=closed&closed_since=${desde}&limit=100${filtroNumero}`,
  };
}

/** O cliente falou por último? (sem resposta nenhuma também conta) */
export function clienteFalouPorUltimo(c: ConversaDoPainel): boolean {
  const entrada = ms(c.last_inbound_at);
  if (Number.isNaN(entrada)) return false;
  const saida = ms(c.last_outbound_at);
  return Number.isNaN(saida) || entrada > saida;
}

/** Desde quando o cliente espera: `awaiting_since` só se for depois da nossa última resposta. */
export function esperandoDesde(c: ConversaDoPainel): string {
  const saida = ms(c.last_outbound_at);
  if (c.awaiting_since && (Number.isNaN(saida) || ms(c.awaiting_since) > saida)) return c.awaiting_since;
  return c.last_inbound_at as string;
}

/**
 * A conversa entregue à equipe segue na espera até alguém assumir, como na Fila.
 * O `status` não decide:
 */
function esperaUmaPessoa(c: ConversaDoPainel, agora: Date): boolean {
  if (c.comando_da_conversa !== "aguardando") return false;
  if (c.is_group || c.contacts?.force_human || c.contacts?.is_blocked) return true;
  return c.bot_silenced_until == null || silencioVigente(c.bot_silenced_until, agora).duravel;
}

/** O automático está no comando? É o selo do Inbox, e não `assignee_kind`: */
export function automaticoNoComando(c: ConversaDoPainel, automaticoDaOrg: boolean | undefined): boolean {
  return automaticoDaOrg === true && c.comando_da_conversa === "automatico";
}

export function montarColunas<C extends ConversaDoPainel>(
  conversas: C[],
  fuso: string | null | undefined,
  agora = new Date(),
): ColunasDoPainel<C> {
  const aguardando: Array<C & { esperandoDesde: string }> = [];
  const emAtendimento: C[] = [];
  const atendidosHoje: C[] = [];
  const hoje = dataIsoNoFuso(agora, fuso ?? "");
  // A mesma conversa pode vir de `abertas` e de `fila`.
  for (const c of new Map(conversas.map((conversa) => [conversa.id, conversa])).values()) {
    if (STATUS_ENCERRADOS.has(c.status)) {
      const encerrada = c.service_closed_at ?? c.status_changed_at;
      if (c.status === "closed" && encerrada && dataIsoNoFuso(new Date(encerrada), fuso ?? "") === hoje) {
        atendidosHoje.push(c);
      }
    } else if (esperaUmaPessoa(c, agora)) {
      aguardando.push({ ...c, esperandoDesde: esperaDaConversa(c) ?? c.created_at });
    } else if (clienteFalouPorUltimo(c)) {
      aguardando.push({ ...c, esperandoDesde: esperandoDesde(c) });
    } else {
      emAtendimento.push(c);
    }
  }
  aguardando.sort((a, b) => ms(a.esperandoDesde) - ms(b.esperandoDesde));
  const recentePrimeiro = (a: C, b: C) => (ms(b.last_message_at) || 0) - (ms(a.last_message_at) || 0);
  emAtendimento.sort(recentePrimeiro);
  atendidosHoje.sort((a, b) => ms(b.service_closed_at ?? b.status_changed_at) - ms(a.service_closed_at ?? a.status_changed_at));
  return { aguardando, emAtendimento, atendidosHoje };
}

/** "25 min", "2 h", "3 d" — o tempo de espera no cartão, sempre para baixo. */
export function haQuantoTempo(iso: string, agora = new Date()): string {
  const min = Math.max(0, Math.floor((agora.getTime() - new Date(iso).getTime()) / 60_000));
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  return h < 48 ? `${h} h` : `${Math.floor(h / 24)} d`;
}
