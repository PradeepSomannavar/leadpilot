import type { SupabaseClient } from "@supabase/supabase-js";

import { fecharAvisoDePausaDoCanalArquivado } from "@/lib/channels/central-de-pausa";
import { resolverSaudeDaConexaoRemovida } from "@/lib/channels/health";
import { logger } from "@/lib/logger";

/** ARQUIVAR a sessão que nasceu só de um QR que ninguém leu (#3416). */

/** O que o descarte decidiu — é o que a logagem e o teste observam. */
export type DescarteDeSessaoSemNumero =
  /** Linha arquivada: fora do contador do plano, da faixa e dos avisos. */
  | "arquivada"
  /** Conexão em preparação agora — não se mexe. */
  | "em_execucao"
  /** Nada foi decidido (sessão com número, leitura ou escrita falhou). */
  | "preservada";

export async function descartarSessaoQueNuncaPareou(
  admin: SupabaseClient,
  sessao: {
    id: string;
    organization_id: string;
    /** O status que o evento trazia — é o que o aviso de saúde registra ao fechar. */
    status: string | null;
    phone_number: string | null;
  },
): Promise<DescarteDeSessaoSemNumero> {
  try {
    // (1) A guarda que torna o caminho inofensivo para quem já pareou.
    if ((sessao.phone_number ?? "").trim() !== "") return "preservada";

    // (2) Reserva viva = conexão em voo. Mesma leitura de
    // `assertWahaConnectionIdle`;
    const { data: reserva, error: erroReserva } = await admin
      .from("channel_connection_requests")
      .select("id, lease_until")
      .eq("organization_id", sessao.organization_id)
      .eq("channel_session_id", sessao.id)
      .in("state", ["processing"])
      .order("lease_until", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (erroReserva) {
      logger.warn("descarte de sessão sem número: não consegui ler a reserva", {
        channel_session_id: sessao.id,
        organization_id: sessao.organization_id,
        detail: erroReserva.message,
      });
      return "preservada";
    }
    const lease = reserva ? Date.parse(String(reserva.lease_until ?? "")) : NaN;
    if (Number.isFinite(lease) && lease > Date.now()) return "em_execucao";

    // (a) Fora da UI e da conta — é isto, e só isto, que liberta a vaga do
    // plano:
    const agora = new Date().toISOString();
    let arquivar = admin
      .from("channel_sessions")
      .update({ archived_at: agora, status: "STOPPED", last_status_change_at: agora })
      .eq("organization_id", sessao.organization_id)
      .eq("id", sessao.id)
      .is("archived_at", null)
      .neq("status", "WORKING");
    // O snapshot do webhook não decide pelo estado que mudou durante a leitura
    // da reserva. Número e estado são conferidos no próprio UPDATE atômico.
    arquivar = sessao.phone_number === null
      ? arquivar.is("phone_number", null)
      : arquivar.eq("phone_number", sessao.phone_number);
    const { data: arquivadas, error } = await arquivar.select("id");
    if (error) {
      logger.warn("descarte de sessão sem número: arquivamento falhou", {
        channel_session_id: sessao.id,
        organization_id: sessao.organization_id,
        detail: error.message,
      });
      return "preservada";
    }

    if (!arquivadas || arquivadas.length !== 1 || arquivadas[0]?.id !== sessao.id) return "preservada";

    // (b) O aviso não fica órfão — as MESMAS duas chamadas e o mesmo
    // best-effort da rota DELETE: saúde e pausa.
    try {
      await resolverSaudeDaConexaoRemovida(admin, sessao);
    } catch (err) {
      logger.warn("descarte de sessão sem número: não fechei os avisos de saúde", {
        channel_session_id: sessao.id,
        organization_id: sessao.organization_id,
        erro: err instanceof Error ? err.message : String(err),
      });
    }
    try {
      // A pausa é o aviso que a cerca `arquivar-canal-fecha-aviso-de-pausa`
      // cobra de todo caminho que grava `archived_at` (#2389):
      await fecharAvisoDePausaDoCanalArquivado(admin, {
        id: sessao.id,
        organization_id: sessao.organization_id,
      });
    } catch (err) {
      logger.warn("descarte de sessão sem número: não fechei o aviso de pausa", {
        channel_session_id: sessao.id,
        organization_id: sessao.organization_id,
        erro: err instanceof Error ? err.message : String(err),
      });
    }

    return "arquivada";
  } catch (err) {
    logger.warn("descarte de sessão sem número: erro inesperado, sessão preservada", {
      channel_session_id: sessao.id,
      organization_id: sessao.organization_id,
      erro: err instanceof Error ? err.message : String(err),
    });
    return "preservada";
  }
}
