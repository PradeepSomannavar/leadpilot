/**
 * #4340 — the router list must reflect the actual state of the NUMBER, not
 * only the `ai_routers` row.
 */
import type { SelectableChannel } from "@/lib/channels/selectable";
import type { RouterListItem } from "@/hooks/ai/useRouters";

/** A number that receives conversations and has no router assigned to it. */
export interface NumeroSemRoteador {
  id: string;
/** `display_name · phone_number`, matching the label used on other screens. */
  rotulo: string;
}

export interface EstadoDosRoteadores {
/** Routers with their EFFECTIVE `is_active` state (removed number ⇒ inactive). */
  itens: RouterListItem[];
  numerosSemRoteador: NumeroSemRoteador[];
/** Router IDs whose number is no longer among the available options. */
  numerosRemovidos: string[];
}

/** Format a number label in one place so screens do not invent their own format. */
export function rotuloDoNumero(channel: SelectableChannel): string {
  return channel.phone_number ? `${channel.display_name} · ${channel.phone_number}` : channel.display_name;
}

/** The router's channel, or `undefined` if it was archived or removed. */
export function canalDoRoteador(
  channels: SelectableChannel[],
  channelSessionId: string,
): SelectableChannel | undefined {
  return channels.find((c) => c.id === channelSessionId);
}

export function lerEstadoDosRoteadores(
  routers: RouterListItem[],
  channels: SelectableChannel[],
): EstadoDosRoteadores {
  const removedNumbers: string[] = [];
  const items = routers.map((r) => {
    if (canalDoRoteador(channels, r.channel_session_id) !== undefined) return r;
    removedNumbers.push(r.id);
  // An inactive router stays inactive; an active router pointing to a
  // nonexistent number is no longer active.
    return r.is_active ? { ...r, is_active: false } : r;
  });

  const withRouter = new Set(routers.map((r) => r.channel_session_id));
  const numbersWithoutRouter = channels
    .filter((c) => !withRouter.has(c.id))
    .map((c) => ({ id: c.id, rotulo: rotuloDoNumero(c) }));

  return { itens: items, numerosSemRoteador: numbersWithoutRouter, numerosRemovidos: removedNumbers };
}
