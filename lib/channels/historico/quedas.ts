import type { SupabaseClient } from "@supabase/supabase-js";

import { audit } from "@/lib/audit";
import { lerGuardarHistorico } from "@/lib/channels/acervo-do-historico";
import { CHANNEL_PROVIDER_WAHA } from "@/lib/channels/capabilities";
import { avisarResumoDaRecuperacao, type MotivoDoResumo } from "@/lib/channels/historico/avisos-da-queda";
import { numeroObservadoDaSessao } from "@/lib/channels/numero-observado";
import { canonicalPhoneBR } from "@/lib/channels/phone-variants";
import { logger } from "@/lib/logger";
import { STATUS_OPERANTE } from "@/lib/organizacao/operante";
import { getWahaClient } from "@/lib/waha/client";

export interface Queda {
  organizationId: string;
  channelSessionId: string;
  eventoDeSaidaId: string;
  saidaEm: Date;
  voltaEm: Date;
}

export const DURACAO_MINIMA_MS = 5 * 60_000;
export const MARGEM_ANTES_MS = 10 * 60_000;
export const OLHAR_PARA_TRAS_MS = 7 * 24 * 3_600_000;
export const TETO_PARA_CONFIRMAR_NUMERO_MS = 60 * 60_000;

const EVENT_OF_STATUS = "channel_session.status_changed";
const WINDOW_OF_NOTICE_OF_ARCHIVE_MS = 10 * 60_000;
const TABLE = "importacoes_de_historico";
const PAGE_OF_EVENTS = 1000;
const BATCH_OF_PREPARATION = 50;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface Event {
  id: string;
  created_at: string;
  payload: Record<string, unknown>;
}

export function quedasDosEventos(
  events: Array<{ id: string; created_at: string; payload: Record<string, unknown> }>,
): Array<{ eventoDeSaidaId: string; saidaEm: Date; voltaEm: Date; numeroNaSaida: string | null }> {
  const drops: Array<{ eventoDeSaidaId: string; saidaEm: Date; voltaEm: Date; numeroNaSaida: string | null }> = [];
  let output: { id: string; em: Date; numero: string | null } | null = null;
  for (const ev of events) {
    if (output === null) {
      if (ev.payload.from_status === "WORKING" && ev.payload.to_status !== "WORKING") {
        const number = ev.payload.phone_number;
        output = { id: ev.id, em: new Date(ev.created_at), numero: typeof number === "string" && number ? number : null };
      }
      continue;
    }
    if (ev.payload.to_status === "WORKING") {
      const returnLocal = new Date(ev.created_at);
      if (returnLocal.getTime() - output.em.getTime() >= DURACAO_MINIMA_MS) {
        drops.push({ eventoDeSaidaId: output.id, saidaEm: output.em, voltaEm: returnLocal, numeroNaSaida: output.numero });
      }
      output = null;
    }
  }
  return drops;
}

export async function organizacoesOperantes(admin: SupabaseClient): Promise<string[]> {
  const { data, error } = await admin.from("organizations").select("id").eq("status", STATUS_OPERANTE);
  if (error) throw new Error(`organizations: ${error.message}`);
  return ((data ?? []) as Array<{ id: string }>).map((o) => o.id);
}

async function eventsOfOrganization(admin: SupabaseClient, organizationId: string, since: string): Promise<Event[]> {
  const all: Event[] = [];
  for (let of = 0; ; of += PAGE_OF_EVENTS) {
    // Toda consulta filtra a organização: o admin ignora RLS, e o log tem
    // eventos de todas as empresas.
    const { data, error } = await admin
      .from("event_log")
      .select("id, created_at, payload")
      .eq("organization_id", organizationId)
      .eq("event_type", EVENT_OF_STATUS)
      .gte("created_at", since)
      .order("created_at", { ascending: true })
      .order("id", { ascending: true })
      .range(of, of + PAGE_OF_EVENTS - 1);
    if (error) throw new Error(`event_log: ${error.message}`);
    const page = (data ?? []) as Event[];
    all.push(...page);
    if (page.length < PAGE_OF_EVENTS) break;
  }
  return all;
}

function returnedHas(returnIn: Date, now: Date, windowMs: number): boolean {
  return returnIn.getTime() >= now.getTime() - windowMs;
}

export async function abrirRecuperacoesDasQuedas(admin: SupabaseClient, nowLocal: Date): Promise<{ criadas: number }> {
  let createdItems = 0;
  const sinceLocal = new Date(nowLocal.getTime() - OLHAR_PARA_TRAS_MS - 24 * 3_600_000).toISOString();
  for (const organizationId of await organizacoesOperantes(admin)) {
    try {
      createdItems += await openOfOrganization(admin, organizationId, sinceLocal, nowLocal);
    } catch (err) {
      logger.warn("[historico-quedas] abrir recuperações falhou", {
        organizationId,
        detail: err instanceof Error ? err.message : "erro",
      });
    }
  }
  return { criadas: createdItems };
}

async function openOfOrganization(admin: SupabaseClient, organizationId: string, sinceLocal2: string, nowLocal2: Date): Promise<number> {
  const eventsLocal = await eventsOfOrganization(admin, organizationId, sinceLocal2);
  const byConnection = new Map<string, Event[]>();
  for (const ev of eventsLocal) {
    const connection = ev.payload.channel_session_id;
    if (typeof connection !== "string" || !UUID.test(connection)) continue;
    const list = byConnection.get(connection) ?? [];
    list.push(ev);
    byConnection.set(connection, list);
  }
  if (byConnection.size === 0) return 0;

  const { data: sessions, error } = await admin
    .from("channel_sessions")
    .select("id, metadata")
    .eq("organization_id", organizationId)
    .eq("provider", CHANNEL_PROVIDER_WAHA)
    .is("archived_at", null)
    .in("id", [...byConnection.keys()]);
  if (error) throw new Error(`channel_sessions: ${error.message}`);
  const byId = new Map(
    ((sessions ?? []) as Array<{ id: string; metadata: unknown }>).map((s) => [s.id, s]),
  );

  let createdItemsLocal = 0;
  for (const [connectionLocal, listLocal] of byConnection) {
    const session = byId.get(connectionLocal);
    if (!session) continue;
    for (const drop of quedasDosEventos(listLocal.map((e) => ({ id: e.id, created_at: e.created_at, payload: e.payload })))) {
      if (drop.voltaEm.getTime() < nowLocal2.getTime() - OLHAR_PARA_TRAS_MS) continue;
      const open: Queda = { organizationId, channelSessionId: connectionLocal, ...drop };

      if (!lerGuardarHistorico(session.metadata)) {
        if (returnedHas(drop.voltaEm, nowLocal2, WINDOW_OF_NOTICE_OF_ARCHIVE_MS)) {
          await avisarResumoDaRecuperacao(admin, {
            organizationId,
            channelSessionId: connectionLocal,
            motivo: "acervo_desligado",
          });
        }
        continue;
      }

      const sinceOfWindow = new Date(open.saidaEm.getTime() - MARGEM_ANTES_MS);
      const { data: created, error: errorOfCreation } = await admin
        .from(TABLE)
        .insert({
          organization_id: organizationId,
          channel_session_id: connectionLocal,
          status: "aguardando",
          dias: null,
          desde: sinceOfWindow.toISOString(),
          ate: open.voltaEm.toISOString(),
          escopo: "so_crm",
          origem: "queda",
          evento_de_saida_id: open.eventoDeSaidaId,
          numero_esperado: drop.numeroNaSaida,
          criada_por: null,
          cursor: {},
        } as never)
        .select("id")
        .single();
      if (errorOfCreation) {
        if ((errorOfCreation as { code?: string }).code === "23505") continue;
        throw new Error(`importacoes_de_historico: ${errorOfCreation.message}`);
      }
      const id = (created as { id: string }).id;
      createdItemsLocal += 1;
      void audit({
        action: "channel.historico_import_started",
        organizationId,
        resourceType: "channel_session",
        resourceId: open.channelSessionId,
        bypassedRls: true,
        metadata: {
          importacao_id: id,
          origem: "queda",
          desde: sinceOfWindow.toISOString(),
          ate: open.voltaEm.toISOString(),
        },
      });
    }
  }
  return createdItemsLocal;
}

async function numberOnLive(nameInChannel: string | null): Promise<string | null> {
  if (!nameInChannel) return null;
  const channel = getWahaClient();
  if (!channel) return null;
  const sessionLocal = await channel.getVerifiedSession(nameInChannel);
  if (!sessionLocal) return null;
  return numeroObservadoDaSessao({
    jid: typeof sessionLocal.me?.id === "string" ? sessionLocal.me.id : null,
    statusAoVivo: sessionLocal.status,
    gravado: null,
  });
}

interface RowWaiting {
  id: string;
  channel_session_id: string;
  numero_esperado: string | null;
  desde: string | null;
  ate: string | null;
  created_at: string;
}

export async function prepararRecuperacoesAguardando(
  admin: SupabaseClient,
  nowLocal3: Date,
): Promise<{ promovidas: number; canceladas: number }> {
  let promoted = 0;
  let canceled = 0;
  for (const organizationId of await organizacoesOperantes(admin)) {
    try {
      const r = await prepareOfOrganization(admin, organizationId, nowLocal3);
      promoted += r.promovidas;
      canceled += r.canceladas;
    } catch (err) {
      logger.warn("[historico-quedas] preparo das recuperações falhou", {
        organizationId,
        detail: err instanceof Error ? err.message : "erro",
      });
    }
  }
  return { promovidas: promoted, canceladas: canceled };
}

async function prepareOfOrganization(
  admin: SupabaseClient,
  organizationId: string,
  nowLocal4: Date,
): Promise<{ promovidas: number; canceladas: number }> {
  const { data, error } = await admin
    .from(TABLE)
    .select("id, channel_session_id, numero_esperado, desde, ate, created_at")
    .eq("organization_id", organizationId)
    .eq("origem", "queda")
    .eq("status", "aguardando")
    .order("created_at", { ascending: true })
    .limit(BATCH_OF_PREPARATION);
  if (error) throw new Error(`importacoes_de_historico: ${error.message}`);
  const rows = (data ?? []) as RowWaiting[];
  if (rows.length === 0) return { promovidas: 0, canceladas: 0 };

  const { data: sessionsLocal, error: errorOfSession } = await admin
    .from("channel_sessions")
    .select("id, waha_session_name")
    .eq("organization_id", organizationId)
    .in("id", rows.map((l) => l.channel_session_id));
  if (errorOfSession) throw new Error(`channel_sessions: ${errorOfSession.message}`);
  const nameByConnection = new Map(
    ((sessionsLocal ?? []) as Array<{ id: string; waha_session_name: string | null }>).map((s) => [s.id, s.waha_session_name]),
  );

  let promotedLocal = 0;
  let canceledLocal = 0;
  for (const imp of rows) {
    try {
      const name = nameByConnection.get(imp.channel_session_id) ?? null;
      let onLive: string | null = null;
      try {
        onLive = await numberOnLive(name);
      } catch (err) {
        logger.warn("[historico-quedas] leitura do número falhou", {
          importacaoId: imp.id,
          detail: err instanceof Error ? err.message : "erro",
        });
      }
      const expected = imp.numero_esperado;
      if (onLive === null || !expected) {
        if (nowLocal4.getTime() - new Date(imp.created_at).getTime() > TETO_PARA_CONFIRMAR_NUMERO_MS) {
          if (await cancelWaiting(admin, organizationId, imp, "number not confirmed", "numero_nao_confirmado")) {
            canceledLocal += 1;
          }
        }
        continue;
      }

      if (canonicalPhoneBR(onLive) !== canonicalPhoneBR(expected)) {
        if (await cancelWaiting(admin, organizationId, imp, "the connection's number changed", "numero_mudou")) {
          canceledLocal += 1;
        }
        continue;
      }

      const { data: uploaded, error: errorOfPromotion } = await admin
        .from(TABLE)
        .update({ status: "rodando", updated_at: nowLocal4.toISOString() } as never)
        .eq("id", imp.id)
        .eq("organization_id", organizationId)
        .eq("status", "aguardando")
        .select("id");
      if (errorOfPromotion) {
        if ((errorOfPromotion as { code?: string }).code === "23505") continue;
        throw new Error(`importacoes_de_historico: ${errorOfPromotion.message}`);
      }
      if ((uploaded ?? []).length > 0) promotedLocal += 1;
    } catch (err) {
      logger.warn("[historico-quedas] preparo de uma recuperação falhou", {
        importacaoId: imp.id,
        detail: err instanceof Error ? err.message : "erro",
      });
    }
  }
  return { promovidas: promotedLocal, canceladas: canceledLocal };
}

async function cancelWaiting(
  admin: SupabaseClient,
  organizationId: string,
  imp: RowWaiting,
  errorLocal: string,
  reason: MotivoDoResumo,
): Promise<boolean> {
  const { data, error } = await admin
    .from(TABLE)
    .update({ status: "cancelada", erro: errorLocal, updated_at: new Date().toISOString() } as never)
    .eq("id", imp.id)
    .eq("organization_id", organizationId)
    .eq("status", "aguardando")
    .select("id");
  if (error) throw new Error(`importacoes_de_historico: ${error.message}`);
  if ((data ?? []).length === 0) return false;
  void audit({
    action: "channel.historico_import_cancelled",
    organizationId,
    resourceType: "channel_session",
    resourceId: imp.channel_session_id,
    bypassedRls: true,
    metadata: { importacao_id: imp.id, origem: "queda", motivo: errorLocal },
  });
  await avisarResumoDaRecuperacao(admin, {
    organizationId,
    channelSessionId: imp.channel_session_id,
    motivo: reason,
    ...(imp.desde ? { desde: imp.desde } : {}),
    ...(imp.ate ? { ate: imp.ate } : {}),
  });
  return true;
}
