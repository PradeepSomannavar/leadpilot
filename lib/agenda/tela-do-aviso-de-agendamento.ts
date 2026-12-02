import type { SupabaseClient } from "@supabase/supabase-js";

import { listSelectableChannels } from "@/lib/channels/selectable";
import { mascara } from "@/lib/escalacao/aviso-ao-suporte";
import { logger } from "@/lib/logger";

const DELIVERIES_IN_LIST = 20;

export interface ConexaoDoAvisoDeAgendamento {
  id: string;
  nome: string;
  status: string;
  aceitaMensagemLivre: boolean;
}

export interface ConfigDoAvisoDeAgendamentoNaTela {
  usa_numero_do_aviso_de_caso: boolean;
  channel_session_id: string | null;
  telefone: string | null;
  grupo: string | null;
  ligado: boolean;
  lembrar_antes?: boolean;
  atualizado_em: string;
}

export interface AvisoDeCasoNaTela {
  destino_mascarado: string;
  channel_session_id: string | null;
}

export interface EntregaDeAgendamentoNaTela {
  id: string;
  tipo: string;
  evento: string | null;
  dia: string | null;
  destino_mascarado: string;
  status: string;
  erro_codigo: string | null;
  enviado_em: string | null;
  created_at: string;
}

export interface EstadoDaTelaDoAvisoDeAgendamento {
  config: ConfigDoAvisoDeAgendamentoNaTela | null;
  aviso_de_caso: AvisoDeCasoNaTela | null;
  conexoes: ConexaoDoAvisoDeAgendamento[];
  entregas: EntregaDeAgendamentoNaTela[];
  fuso: string;
}

export async function lerEstadoDaTelaDoAvisoDeAgendamento(
  db: SupabaseClient,
  organizationId: string,
): Promise<EstadoDaTelaDoAvisoDeAgendamento> {
  const [config, caseNotice, connections, deliveries, timezone] = await Promise.all([
    readConfig(db, organizationId),
    readNoticeOfCase(db, organizationId),
    readConnections(db, organizationId),
    readDeliveries(db, organizationId),
    readTimezone(db, organizationId),
  ]);
  return { config, aviso_de_caso: caseNotice, conexoes: connections, entregas: deliveries, fuso: timezone };
}

async function readConfig(db: SupabaseClient, orgId: string): Promise<ConfigDoAvisoDeAgendamentoNaTela | null> {
  const { data, error } = await db
    .from("config_aviso_de_agendamento")
    .select("usa_numero_do_aviso_de_caso, channel_session_id, telefone_destino, grupo_destino, ligado, lembrar_antes, updated_at")
    .eq("organization_id", orgId)
    .maybeSingle();
  if (error) {
    logger.warn("[aviso-de-agendamento] configuração não lida", { organizationId: orgId, causa: error.message });
    return null;
  }
  const row = data as {
    usa_numero_do_aviso_de_caso: boolean;
    channel_session_id: string | null;
    telefone_destino: string | null;
    grupo_destino: string | null;
    ligado: boolean;
    lembrar_antes: boolean | null;
    updated_at: string;
  } | null;
  if (!row) return null;
  return {
    usa_numero_do_aviso_de_caso: row.usa_numero_do_aviso_de_caso,
    channel_session_id: row.channel_session_id,
    telefone: row.telefone_destino,
    grupo: row.grupo_destino,
    ligado: row.ligado,
    lembrar_antes: row.lembrar_antes === true,
    atualizado_em: row.updated_at,
  };
}

async function readNoticeOfCase(db: SupabaseClient, orgId: string): Promise<AvisoDeCasoNaTela | null> {
  const { data, error } = await db
    .from("config_aviso_de_caso")
    .select("telefone_destino, channel_session_id")
    .eq("organization_id", orgId)
    .maybeSingle();
  if (error) {
    logger.warn("[aviso-de-agendamento] aviso de caso não lido", { organizationId: orgId, causa: error.message });
    return null;
  }
  const row = data as { telefone_destino: string | null; channel_session_id: string | null } | null;
  if (!row?.telefone_destino) return null;
  return { destino_mascarado: mascara(row.telefone_destino), channel_session_id: row.channel_session_id };
}

async function readConnections(db: SupabaseClient, orgId: string): Promise<ConexaoDoAvisoDeAgendamento[]> {
  try {
    const channels = await listSelectableChannels(db, orgId);
    return channels.map((c) => ({
      id: c.id,
      nome: c.display_name,
      status: c.status,
      aceitaMensagemLivre: c.aceitaMensagemLivre,
    }));
  } catch (err) {
    logger.warn("[aviso-de-agendamento] conexões não lidas", {
      organizationId: orgId,
      causa: err instanceof Error ? err.message : String(err),
    });
    return [];
  }
}

async function readDeliveries(db: SupabaseClient, orgId: string): Promise<EntregaDeAgendamentoNaTela[]> {
  const { data, error } = await db
    .from("entregas_de_aviso_de_agendamento")
    .select("id, tipo, evento, dia, destino, status, erro_codigo, enviado_em, created_at")
    .eq("organization_id", orgId)
    .order("created_at", { ascending: false })
    .limit(DELIVERIES_IN_LIST);
  if (error) {
    logger.warn("[aviso-de-agendamento] histórico não lido", { organizationId: orgId, causa: error.message });
    return [];
  }
  return ((data ?? []) as Array<Omit<EntregaDeAgendamentoNaTela, "destino_mascarado"> & { destino: string | null }>).map(
    ({ destino: destination, ...rest }) => ({ ...rest, destino_mascarado: destination ? mascara(destination) : "" }),
  );
}

async function readTimezone(db: SupabaseClient, orgId: string): Promise<string> {
  const { data } = await db.from("organizations").select("timezone").eq("id", orgId).maybeSingle();
  return (data as { timezone?: string | null } | null)?.timezone || "America/Sao_Paulo";
}
