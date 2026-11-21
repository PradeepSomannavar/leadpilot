/**
 * #4340 — a leitura da lista de roteadores precisa contar a verdade sobre o
 * NÚMERO, não só sobre a linha de `ai_routers`.
 */
import type { SelectableChannel } from "@/lib/channels/selectable";
import type { RouterListItem } from "@/hooks/ai/useRouters";

/** Um número que recebe conversas e não tem roteador nenhum apontando para ele. */
export interface NumeroSemRoteador {
  id: string;
  /** `display_name · phone_number`, o mesmo rótulo das outras telas. */
  rotulo: string;
}

export interface EstadoDosRoteadores {
  /** Os roteadores com o `is_active` EFETIVO (número removido ⇒ inativo). */
  itens: RouterListItem[];
  numerosSemRoteador: NumeroSemRoteador[];
  /** Ids dos roteadores cujo número não existe mais entre os oferecíveis. */
  numerosRemovidos: string[];
}

/** O rótulo de um número — um lugar só, para a tela não inventar formato. */
export function rotuloDoNumero(canal: SelectableChannel): string {
  return canal.phone_number ? `${canal.display_name} · ${canal.phone_number}` : canal.display_name;
}

/** O canal do roteador, ou `undefined` quando ele foi arquivado/removido. */
export function canalDoRoteador(
  canais: SelectableChannel[],
  channelSessionId: string,
): SelectableChannel | undefined {
  return canais.find((c) => c.id === channelSessionId);
}

export function lerEstadoDosRoteadores(
  roteadores: RouterListItem[],
  canais: SelectableChannel[],
): EstadoDosRoteadores {
  const numerosRemovidos: string[] = [];
  const itens = roteadores.map((r) => {
    if (canalDoRoteador(canais, r.channel_session_id) !== undefined) return r;
    numerosRemovidos.push(r.id);
    // Um roteador já inativo continua inativo; um ativo apontando para número
    // que não existe deixa de estar ativo.
    return r.is_active ? { ...r, is_active: false } : r;
  });

  const comRoteador = new Set(roteadores.map((r) => r.channel_session_id));
  const numerosSemRoteador = canais
    .filter((c) => !comRoteador.has(c.id))
    .map((c) => ({ id: c.id, rotulo: rotuloDoNumero(c) }));

  return { itens, numerosSemRoteador, numerosRemovidos };
}
