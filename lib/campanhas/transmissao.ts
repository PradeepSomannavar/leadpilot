
import type { SupabaseClient } from "@supabase/supabase-js";

import { getRequestPool } from "@/lib/agent-engine/db/request-pool";
import { decidePacing } from "@/lib/agent-engine/pacing/engine";
import { loadChannelKnobs, loadPacingState, recordSends } from "@/lib/agent-engine/pacing/store";
import { buildComponents, slotKey } from "@/lib/channels/meta/build-components";
import {
  ESTADOS_FINAIS_DA_TRANSMISSAO,
  ErroDaTransmissao,
  digitosDoTelefone,
  transmissaoDaConexao,
  type DestinatarioDaTransmissao,
  type EstadoDaTransmissao,
  type ModeloDaTransmissao,
  type OpsDeTransmissao,
} from "@/lib/channels/transmissao";
import { logger } from "@/lib/logger";

import { variaveisPorPessoa } from "./conteudo-do-canal";
import { motivoParaExcluir, recusouMarketing, statusDaSaida } from "./elegibilidade";
import { estadoDeEnvio } from "./estado-de-envio";
import { hashDoEndereco } from "./exclusoes";
import { variaveisDaCampanhaSchema } from "./modelo";
import { contratoDe, definicaoDaCampanha } from "./modelo-da-conexao";
import { podeMandarAgora } from "./ritmo";
import type { MotivoDeExclusao } from "./tipos";


export interface CampanhaDaTransmissao {
  id: string;
  organization_id: string;
  channel_session_id: string;
  name: string;
  provider_template_name: string | null;
  provider_template_language: string | null;
  provider_template_variables: unknown;
  provider_broadcast_id: string | null;
  janela_inicio_hora: number | null;
  janela_fim_hora: number | null;

  teto_diario?: number | null;
  teto_horario?: number | null;
}

export interface ResultadoDaTransmissao {
  enviadas: number;
  pulados: number;
  concluidas: number;
  detalhe: string;
}


const PER_PAGE = 1_000;
const MAX_PAGES = 200;

const PER_PROVIDER_PAGE = 100;

const IDS_BY_FILTER = 200;

const ONLY_COUNTER = { enviadas: 0, pulados: 0, concluidas: 0 } as const;

export async function rodarCampanhaEmTransmissao(
  admin: SupabaseClient,
  campaign: CampanhaDaTransmissao,
  now: Date,
): Promise<ResultadoDaTransmissao> {
  const ops = await transmissaoDaConexao(admin, {
    organizationId: campaign.organization_id,
    channelSessionId: campaign.channel_session_id,
  });
  if (!ops) {
    await pause(admin, campaign.id, now, {
      codigo: "transmissao_indisponivel",
      detalhe: "This number doesn't do broadcast. Change the speed to Fast and resume the campaign.",
    });
    return { ...ONLY_COUNTER, detalhe: "pausada:transmissao_indisponivel" };
  }

  try {
    const id = campaign.provider_broadcast_id;
    if (!id) return await deliverOnProvider(admin, campaign, ops, now, null);
    const { estado: state } = await ops.ler(id);
    if (state === "draft") return await deliverOnProvider(admin, campaign, ops, now, id);
    return await monitor(admin, campaign, ops, id, state, now);
  } catch (err) {
    if (!(err instanceof ErroDaTransmissao)) throw err;
    if (err.ehLimiteDeVelocidade) return { ...ONLY_COUNTER, detalhe: "limite:429" };
    logger.warn("[campanha] transmissão recusada pelo provedor", {
      campanha: campaign.id,
      status: err.status,
      codigo: err.codigo,
    });
    await pause(admin, campaign.id, now, {
      codigo: `transmissao_${err.codigo}`.slice(0, 80),
      detalhe: `The provider refused the broadcast: ${err.message}`.slice(0, 500),
    });
    return { ...ONLY_COUNTER, detalhe: `pausada:transmissao_${err.codigo}` };
  }
}



async function deliverOnProvider(
  admin: SupabaseClient,
  campaign: CampanhaDaTransmissao,
  ops: OpsDeTransmissao,
  now: Date,
  existingId: string | null,
): Promise<ResultadoDaTransmissao> {
  const window = await windowOpen(admin, campaign, now);
  if (!window.aberta) return { ...ONLY_COUNTER, detalhe: `ritmo:${window.motivo}` };

  if (!existingId) {
    const sending = await whoIsSendingWithoutId(admin, campaign.id);
    if (sending === "outra_rodada") return { ...ONLY_COUNTER, detalhe: "ja_entregue" };
    if (sending === "outra_velocidade") {
      logger.warn("[campanha] broadcast com envio da velocidade anterior em voo — pausada", { campanha: campaign.id });
      await pause(admin, campaign.id, now, { codigo: "transmissao_envio_em_voo", detalhe: DETALHE_ENVIO_EM_VOO });
      return { ...ONLY_COUNTER, detalhe: "pausada:transmissao_envio_em_voo" };
    }
  }

  const queue = await revalidate(admin, campaign, now, "pending");


  const waiting = existingId ? await revalidate(admin, campaign, now, "sending") : { prontos: [], pulados: 0 };
  const ready = queue.prontos;
  const inFlight = waiting.prontos;
  const skipped = queue.pulados + waiting.pulados;

  if (existingId) {
    const list = new Set([...ready, ...inFlight].map((d) => digitosDoTelefone(d.telefone)));
    if (!(await draftOnlyHasList(ops, existingId, list))) {
      return await discardDraft(admin, campaign, ops, existingId, inFlight, skipped, now);
    }
  }

  if (ready.length === 0 && inFlight.length === 0) {
    const completed = await completeIfNothingAtFlight(admin, campaign.id, now);
    return { enviadas: 0, pulados: skipped, concluidas: completed, detalhe: completed > 0 ? "concluida" : "aguardando" };
  }


  const size = ready.length + inFlight.length;
  const campaignDailyLimit = campaign.teto_diario ?? null;
  const campaignHourlyLimit = campaign.teto_horario ?? null;
  const spend =
    campaignDailyLimit !== null || campaignHourlyLimit !== null
      ? await estadoDeEnvio(admin, campaign.id, now, window.fuso)
      : null;
  const limit = tetoDaTransmissao({
    tamanho: size,
    limiteDoNumero: window.limiteDoNumero,
    enviadosHojeNoNumero: window.enviadosHoje,
    tetoDiarioDaCampanha: campaignDailyLimit,
    tetoHorarioDaCampanha: campaignHourlyLimit,
    enviadasHojeNaCampanha: spend?.enviadasHoje ?? 0,
    enviadasNaHoraNaCampanha: spend?.enviadasNaUltimaHora ?? 0,
  });
  if (!limit.cabe) {
    logger.warn("[campanha] broadcast acima do teto — pausada antes de entregar", {
      campanha: campaign.id,
      tamanho: size,
      livre: limit.livre,
      de: limit.de,
    });
    await pause(admin, campaign.id, now, {
      codigo: "transmissao_acima_do_teto",
      detalhe: limit.de === "numero" ? DETALHE_ACIMA_DO_TETO_DO_NUMERO : DETALHE_ACIMA_DO_TETO_DA_CAMPANHA,
    });
    return { ...ONLY_COUNTER, pulados: skipped, detalhe: `pausada:transmissao_acima_do_teto:${size}>${limit.livre}` };
  }

  const template = await modeloDaTransmissao(admin, campaign, [...ready, ...inFlight]);
  if (!template.ok) {
    await pause(admin, campaign.id, now, { codigo: template.codigo, detalhe: template.detalhe });
    return { ...ONLY_COUNTER, pulados: skipped, detalhe: `pausada:${template.codigo}` };
  }

  let id = existingId;
  if (!id) {
    const created = await ops.criar({ nome: campaign.name, modelo: template.modelo });
    const { data, error } = await admin
      .from("campaigns")
      .update({ provider_broadcast_id: created.id })
      .eq("id", campaign.id)
      .eq("status", "running")
      .is("provider_broadcast_id", null)
      .select("id");
    if (error) {


      logger.warn("[campanha] id da transmissão não gravado", { campanha: campaign.id, codigo: error.code ?? null });

      await ops.descartar(created.id).catch(() => false);
      await pause(admin, campaign.id, now, {
        codigo: "transmissao_id_nao_gravado",
        detalhe:
          "The CRM couldn't save the broadcast created at the provider and discarded it, so the list doesn't go out twice. Resume the campaign to try again.",
      });
      return { ...ONLY_COUNTER, pulados: skipped, detalhe: "pausada:transmissao_id_nao_gravado" };
    }
    if ((data ?? []).length === 0) {


      await ops.descartar(created.id).catch(() => false);
      return { ...ONLY_COUNTER, pulados: skipped, detalhe: "ja_entregue" };
    }
    id = created.id;
  }

  const reserved = await reserve(admin, campaign, ready, now);
  const list = [...reserved, ...inFlight];
  if (existingId && reserved.length < ready.length) {

    return await discardDraft(admin, campaign, ops, existingId, list, skipped, now);
  }
  let state: EstadoDaTransmissao;
  let skippedInProvider: number;
  try {
    skippedInProvider = (
      await ops.adicionar(
        id,
        list.map((d) => d.telefone),
      )
    ).pulados;


    const reread = await revalidate(admin, campaign, now, "sending");


    const status = await statusOfCampaign(admin, campaign.id);
    if (status !== "running") {
      if (status === "cancelled") {
        await closeWhoRemained(admin, campaign.id, "cancelled", now);
        await stopInProvider(admin, ops, campaign.id, id);
      } else {
        await returnToQueue(
          admin,
          reserved.map((d) => d.id),
        );
      }
      return { ...ONLY_COUNTER, pulados: skipped + reread.pulados, detalhe: `parada_antes_de_mandar:${status}` };
    }

    const stillInList = new Map(reread.prontos.map((d) => [d.id, digitosDoTelefone(d.telefone)]));
    if (list.some((d) => stillInList.get(d.id) !== digitosDoTelefone(d.telefone))) {
      return await discardDraft(admin, campaign, ops, id, list, skipped + reread.pulados, now);
    }
    state = (await ops.enviar(id)).estado;
  } catch (err) {


    if (err instanceof ErroDaTransmissao && err.status === 400) {
      const rereadLocal = await ops.ler(id).catch(() => null);
      if (rereadLocal && rereadLocal.estado !== "draft") {
        return await monitor(admin, campaign, ops, id, rereadLocal.estado, now);
      }
    }

    await returnToQueue(
      admin,
      reserved.map((d) => d.id),
    );
    throw err;
  }



  await countInPacingOfNumber(campaign, id, now, list.length);
  return {
    enviadas: list.length,
    pulados: skipped,
    concluidas: 0,


    detalhe: `transmissao:${state}:${list.length}${skippedInProvider > 0 ? `:pulados_pelo_provedor_${skippedInProvider}` : ""}`,
  };
}


async function countInPacingOfNumber(
  campaign: CampanhaDaTransmissao,
  id: string,
  leftAt: Date,
  howMany: number,
): Promise<void> {
  try {
    await recordSends(
      getRequestPool(),
      campaign.organization_id,
      campaign.channel_session_id,
      leftAt,
      howMany,
      `${campaign.id}:${id}`,
    );
  } catch (err) {
    logger.warn("[campanha] envios da transmissão não contados no ritmo do número", {
      campanha: campaign.id,
      motivo: err instanceof Error ? err.message : String(err),
    });
  }
}


async function whoIsSendingWithoutId(
  admin: SupabaseClient,
  campaignId: string,
): Promise<"outra_rodada" | "outra_velocidade" | null> {
  const { count, error } = await admin
    .from("campaign_recipients")
    .select("id", { count: "exact", head: true })
    .eq("campaign_id", campaignId)
    .eq("status", "sending");
  if (error) throw new Error(`recipients in flight: ${error.message}`);
  if (!count) return null;
  const { data, error: errorOfCampaign } = await admin
    .from("campaigns")
    .select("provider_broadcast_id")
    .eq("id", campaignId)
    .maybeSingle();
  if (errorOfCampaign) throw new Error(`broadcast id: ${errorOfCampaign.message}`);
  return (data as { provider_broadcast_id: string | null } | null)?.provider_broadcast_id
    ? "outra_rodada"
    : "outra_velocidade";
}


async function draftOnlyHasList(ops: OpsDeTransmissao, id: string, list: ReadonlySet<string>): Promise<boolean> {
  let skip = 0;
  const limit = paginasDoRelatorio(list.size);
  for (let page = 0; page < limit; page++) {
    const p = await ops.destinatarios(id, { pular: skip, quantos: PER_PROVIDER_PAGE });
    if (p.itens.length < p.lidos || p.itens.some((i) => !list.has(i.telefone))) return false;
    if (!p.temMais || p.lidos === 0) return p.total === skip + p.lidos;
    skip += p.lidos;
  }
  return false;
}


async function discardDraft(
  admin: SupabaseClient,
  campaign: CampanhaDaTransmissao,
  ops: OpsDeTransmissao,
  id: string,
  reserved: Ready[],
  skipped: number,
  now: Date,
): Promise<ResultadoDaTransmissao> {
  if (!(await ops.descartar(id))) {

    const { estado: state } = await ops.ler(id);
    return await monitor(admin, campaign, ops, id, state, now);
  }
  await returnToQueue(
    admin,
    reserved.map((d) => d.id),
  );
  const { error } = await admin
    .from("campaigns")
    .update({ provider_broadcast_id: null })
    .eq("id", campaign.id)
    .eq("provider_broadcast_id", id);
  if (error) throw new Error(`broadcast draft: ${error.message}`);
  logger.warn("[campanha] rascunho da transmissão refeito: podia trazer quem saiu da lista", { campanha: campaign.id });
  return { ...ONLY_COUNTER, pulados: skipped, detalhe: "rascunho_refeito" };
}

interface Ready {
  id: string;
  telefone: string;
  valores: Record<string, string> | null;
}


async function revalidate(
  admin: SupabaseClient,
  campaign: CampanhaDaTransmissao,
  now: Date,
  status: "pending" | "sending",
): Promise<{ prontos: Ready[]; pulados: number }> {
  const candidates: Array<Ready & { motivo: MotivoDeExclusao | null; endereco: string }> = [];
  for (let page = 0; page < MAX_PAGES; page++) {
    const { data, error } = await admin
      .from("campaign_recipients")
      .select(
        "id, contact_id, recipient_address, variables, " +
          "contacts(phone_number, is_blocked, is_personal, is_anonymized, consent)",
      )
      .eq("campaign_id", campaign.id)
      .eq("status", status)
      .order("created_at", { ascending: true })
      .order("id", { ascending: true })
      .range(page * PER_PAGE, page * PER_PAGE + PER_PAGE - 1);
    if (error) throw new Error(`broadcast recipients (${status}): ${error.message}`);
    const rows = (data ?? []) as unknown as Array<{
      id: string;
      contact_id: string;
      recipient_address: string | null;
      variables: unknown;
      contacts: {
        phone_number: string | null;
        is_blocked: boolean;
        is_personal: boolean;
        is_anonymized: boolean;
        consent: unknown;
      } | null;
    }>;
    for (const l of rows) {
      const phone = l.contacts?.phone_number ?? l.recipient_address;
      candidates.push({
        id: l.id,
        telefone: (phone ?? "").trim(),
        endereco: (phone ?? "").trim(),
        valores: frozenValues(l.variables),
        motivo: motivoParaExcluir({
          contactId: l.contact_id,
          telefone: phone,
          bloqueado: !!l.contacts?.is_blocked,
          pessoal: !!l.contacts?.is_personal,
          anonimizado: !!l.contacts?.is_anonymized,
          recusouMarketing: recusouMarketing(l.contacts?.consent),
        }),
      });
    }
    if (rows.length < PER_PAGE) break;
  }



  const withoutVeto = candidates.filter((c) => c.motivo === null && c.endereco !== "");
  const suppressed = new Set<string>();
  const hashes = [...new Set(withoutVeto.map((c) => hashDoEndereco(c.endereco)))];
  for (let i = 0; i < hashes.length; i += IDS_BY_FILTER) {
    const { data, error } = await admin
      .from("campaign_suppressions")
      .select("recipient_address_hash")
      .eq("organization_id", campaign.organization_id)
      .in("recipient_address_hash", hashes.slice(i, i + IDS_BY_FILTER));


    if (error) throw new Error(`broadcast exclusion list: ${error.message}`);
    for (const l of (data ?? []) as Array<{ recipient_address_hash: string }>) suppressed.add(l.recipient_address_hash);
  }

  const byReason = new Map<string, string[]>();
  const ready: Ready[] = [];
  for (const c of candidates) {
    const reason = c.motivo ?? (suppressed.has(hashDoEndereco(c.endereco)) ? "suprimido" : null);
    if (reason === null) {
      ready.push({ id: c.id, telefone: c.telefone, valores: c.valores });
      continue;
    }
    byReason.set(reason, [...(byReason.get(reason) ?? []), c.id]);
  }
  let skipped = 0;
  for (const [reason, ids] of byReason) {
    for (let i = 0; i < ids.length; i += IDS_BY_FILTER) {
      const { data } = await admin
        .from("campaign_recipients")
        .update({
          status: reason === "suprimido" ? "skipped" : statusDaSaida(reason as MotivoDeExclusao),
          eligibility_status: "excluded",
          exclusion_reason: reason,
          opted_out_at: reason === "opt_out" ? now.toISOString() : null,
          sending_at: null,
        })
        .in("id", ids.slice(i, i + IDS_BY_FILTER))
        .eq("status", status)
        .select("id");
      skipped += (data ?? []).length;
    }
  }
  return { prontos: ready, pulados: skipped };
}

async function reserve(
  admin: SupabaseClient,
  campaign: CampanhaDaTransmissao,
  ready: Ready[],
  now: Date,
): Promise<Ready[]> {
  const reservedIds = new Set<string>();
  for (let i = 0; i < ready.length; i += IDS_BY_FILTER) {
    const { data, error } = await admin
      .from("campaign_recipients")
      .update({
        status: "sending",
        sending_at: now.toISOString(),
        last_attempt_at: now.toISOString(),
        attempt_count: 1,
        channel_session_id: campaign.channel_session_id,
      })
      .in(
        "id",
        ready.slice(i, i + IDS_BY_FILTER).map((p) => p.id),
      )
      .eq("status", "pending")
      .select("id");
    if (error) throw new Error(`broadcast reservation: ${error.message}`);
    for (const l of (data ?? []) as Array<{ id: string }>) reservedIds.add(l.id);
  }
  return ready.filter((p) => reservedIds.has(p.id));
}

async function statusOfCampaign(admin: SupabaseClient, campaignId: string): Promise<string | null> {
  const { data } = await admin.from("campaigns").select("status").eq("id", campaignId).maybeSingle();
  return (data as { status?: string } | null)?.status ?? null;
}

async function returnToQueue(admin: SupabaseClient, ids: string[]): Promise<void> {
  for (let i = 0; i < ids.length; i += IDS_BY_FILTER) {
    await admin
      .from("campaign_recipients")
      .update({ status: "pending", sending_at: null })
      .in("id", ids.slice(i, i + IDS_BY_FILTER))
      .eq("status", "sending");
  }
}


async function windowOpen(
  admin: SupabaseClient,
  campaign: CampanhaDaTransmissao,
  now: Date,
): Promise<
  { aberta: true; limiteDoNumero: number | null; enviadosHoje: number; fuso: string } | { aberta: false; motivo: string }
> {
  const pool = getRequestPool();
  const k = await loadChannelKnobs(pool, campaign.organization_id, campaign.channel_session_id);
  const ofCampaign = podeMandarAgora(
    {
      intervaloSegundos: null,
      janelaInicioHora: campaign.janela_inicio_hora,
      janelaFimHora: campaign.janela_fim_hora,
      tetoDiario: null,
      tetoHorario: null,
    },
    { ultimoEnvio: null, enviadasHoje: 0, enviadasNaUltimaHora: 0 },
    now,
    k.knobs.timezone,
  );
  if (!ofCampaign.pode) return { aberta: false, motivo: ofCampaign.motivo };

  const { data: channel } = await admin
    .from("channel_sessions")
    .select("status, daily_message_limit")
    .eq("organization_id", campaign.organization_id)
    .eq("id", campaign.channel_session_id)
    .maybeSingle();
  const row = channel as { status: string; daily_message_limit: number | null } | null;
  if (!row || row.status !== "WORKING") return { aberta: false, motivo: "canal_fora_do_ar" };

  const state = await loadPacingState(pool, campaign.organization_id, campaign.channel_session_id, {
    now: now,
    timezone: k.knobs.timezone,
    numberActivatedAt: k.numberActivatedAt,
  });
  const decision = decidePacing({
    now: now,
    knobs: k.knobs,
    state: state,
    crmDailyLimit: row.daily_message_limit ?? null,

    banRisk: false,
  });
  if (!decision.allow) return { aberta: false, motivo: `canal_${decision.code}` };
  return {
    aberta: true,
    limiteDoNumero: row.daily_message_limit ?? null,
    enviadosHoje: state.sentToday,
    fuso: k.knobs.timezone,
  };
}

export const DETALHE_ACIMA_DO_TETO_DO_NUMERO =
  "The whole list doesn't fit within this number's daily cap (Connections › Sending protection). Broadcast doesn't send in parts: set the cap to the messaging tier the platform gave the number, or change the speed to Fast, and resume the campaign.";
export const DETALHE_ACIMA_DO_TETO_DA_CAMPANHA =
  "The whole list, added to what this campaign already sent today and in the last hour, exceeds its maximum per day or per hour, and broadcast doesn't send in parts. In «This campaign's pace», save with Broadcast to clear the maximum or change the speed to Fast, and resume the campaign.";
export const DETALHE_ENVIO_EM_VOO =
  "There are still messages going out at this campaign's previous speed, and the broadcast would send to those people again. Wait a minute and resume the campaign. If the warning comes back, change the speed to Fast and resume.";


export function tetoDaTransmissao(entry: {
  tamanho: number;
  limiteDoNumero: number | null;
  enviadosHojeNoNumero: number;
  tetoDiarioDaCampanha: number | null;
  tetoHorarioDaCampanha: number | null;
  enviadasHojeNaCampanha: number;
  enviadasNaHoraNaCampanha: number;
}): { cabe: true } | { cabe: false; de: "numero" | "campanha"; livre: number } {
  if (entry.limiteDoNumero !== null) {
    const free = Math.max(0, entry.limiteDoNumero - entry.enviadosHojeNoNumero);
    if (entry.tamanho > free) return { cabe: false, de: "numero", livre: free };
  }
  const ofCampaign = [
    entry.tetoDiarioDaCampanha === null ? null : entry.tetoDiarioDaCampanha - entry.enviadasHojeNaCampanha,
    entry.tetoHorarioDaCampanha === null ? null : entry.tetoHorarioDaCampanha - entry.enviadasNaHoraNaCampanha,
  ].filter((t): t is number => t !== null);
  if (ofCampaign.length > 0) {
    const free = Math.max(0, Math.min(...ofCampaign));
    if (entry.tamanho > free) return { cabe: false, de: "campanha", livre: free };
  }
  return { cabe: true };
}


function frozenValues(variables: unknown): Record<string, string> | null {
  if (!variables || typeof variables !== "object") return null;
  const template = (variables as Record<string, unknown>).modelo;
  if (!template || typeof template !== "object" || Array.isArray(template)) return null;
  const output: Record<string, string> = {};
  for (const [k, v] of Object.entries(template as Record<string, unknown>)) {
    if (typeof v === "string") output[k] = v;
  }
  return output;
}


function signature(values: Record<string, string> | null): string {
  if (values === null) return "null";
  return JSON.stringify(Object.keys(values).sort().map((k) => [k, values[k]]));
}

export async function modeloDaTransmissao(
  admin: SupabaseClient,
  campaign: CampanhaDaTransmissao,
  recipients: Pick<Ready, "valores">[],
): Promise<{ ok: true; modelo: ModeloDaTransmissao } | { ok: false; codigo: string; detalhe: string }> {
  const name = campaign.provider_template_name?.trim() ?? "";
  const language = campaign.provider_template_language?.trim() ?? "";
  if (!name || !language) {
    return { ok: false, codigo: "modelo_inexistente", detalhe: "Choose the campaign's approved template." };
  }
  const variablesLocal = variaveisDaCampanhaSchema.safeParse(campaign.provider_template_variables ?? {});
  const byPerson = variablesLocal.success ? variaveisPorPessoa(variablesLocal.data) : [];
  if (!variablesLocal.success || byPerson.length > 0) {
    return {
      ok: false,
      codigo: "transmissao_variavel",
      detalhe:
        "Broadcast sends the same text to everyone, and this template uses each person's data. Change the speed to Fast and resume the campaign.",
    };
  }

  const values = recipients[0]?.valores ?? {};
  const reference = signature(recipients[0]?.valores ?? null);
  if (recipients.some((d) => signature(d.valores) !== reference)) {
    return {
      ok: false,
      codigo: "transmissao_variavel",
      detalhe:
        "Recipients have different values in the template, and broadcast sends the same to everyone. Change the speed to Fast and resume the campaign.",
    };
  }

  const definition = await definicaoDaCampanha(admin, {
    organizationId: campaign.organization_id,
    channelSessionId: campaign.channel_session_id,
    name,
    language,
  });
  if (!definition) {
    return { ok: false, codigo: "modelo_inexistente", detalhe: "The campaign's template no longer exists on this number." };
  }
  const contract = contratoDe(definition);
  let components: ModeloDaTransmissao["components"] = [];
  try {
    if (contract.slots.length > 0) components = buildComponents(contract, values);
  } catch (err) {
    return {
      ok: false,
      codigo: "modelo_sem_valores",
      detalhe: err instanceof Error ? err.message.slice(0, 300) : "A value is missing for a template variable.",
    };
  }
  const bodyValues = contract.slots
    .filter((s) => s.address.kind === "body" && /^\d+$/.test(s.key))
    .sort((a, b) => Number(a.key) - Number(b.key))
    .map((s) => values[slotKey(s.address, s.key)] ?? "");
  return { ok: true, modelo: { name, language, components, valoresDoCorpo: bodyValues } };
}



interface Ours {
  id: string;
  status: string;
  sent_at: string | null;
  delivered_at: string | null;
  read_at: string | null;
  message_id: string | null;
  rendered_body: string | null;
  telefone: string;
}


const STABLE_STATUSES = new Set(["replied", "opted_out", "cancelled", "skipped", "personal"]);
const ORDER: Record<string, number> = { pending: 0, queued: 0, sending: 0, sent: 1, delivered: 2, read: 3 };


export function desfechoDaTransmissao(
  current: Pick<Ours, "status" | "sent_at" | "delivered_at" | "read_at">,
  item: DestinatarioDaTransmissao | undefined,
): Record<string, string | null> | null {
  if (!item) return null;
  const patch: Record<string, string | null> = {};
  if (item.enviadoEm && !current.sent_at) patch.sent_at = item.enviadoEm;
  if (item.entregueEm && !current.delivered_at) patch.delivered_at = item.entregueEm;
  if (item.lidoEm && !current.read_at) patch.read_at = item.lidoEm;

  if (!STABLE_STATUSES.has(current.status)) {
    if (item.status === "failed") {
      if (current.status in ORDER && current.status !== "delivered" && current.status !== "read") {
        patch.status = "failed";
        patch.last_error_code = item.codigoDoErro ?? "transmissao_falhou";
        patch.last_error_detail = item.erro;
        patch.sending_at = null;
      }
    } else if (item.status !== "pending" && current.status !== "failed") {
      if ((ORDER[item.status] ?? 0) > (ORDER[current.status] ?? 0)) patch.status = item.status;
    }
  }
  return Object.keys(patch).length > 0 ? patch : null;
}

async function monitor(
  admin: SupabaseClient,
  campaign: CampanhaDaTransmissao,
  ops: OpsDeTransmissao,
  id: string,
  state: EstadoDaTransmissao,
  now: Date,
): Promise<ResultadoDaTransmissao> {
  const { mudancas: changes, pendentesNoProvedor: pendingInProvider, completo: complete, noRelatorio: inReport, primeiroEnvio: firstSend } = await sincronizarTransmissao(
    admin,
    campaign,
    ops,
    id,
  );


  await countInPacingOfNumber(campaign, id, firstSend ?? now, inReport);
  if (!ESTADOS_FINAIS_DA_TRANSMISSAO.has(state) || pendingInProvider > 0) {
    return { ...ONLY_COUNTER, detalhe: `transmissao:${state}:${changes}` };
  }
  if (!complete) {


    logger.warn("[campanha] relatório da transmissão lido pela metade", { campanha: campaign.id, transmissao: id });
    return { ...ONLY_COUNTER, detalhe: `transmissao:${state}:${changes}:relatorio_incompleto` };
  }


  await closeWhoRemained(admin, campaign.id, state === "cancelled" ? "cancelled" : "failed", now);
  if (state !== "cancelled" && (await nobodyReceived(admin, campaign.id))) {
    await fail(admin, campaign.id, now, {
      codigo: "transmissao_tudo_falhou",
      detalhe:
        "The platform rejected the broadcast for all recipients. See each person's reason in the list and check the template and the number's quality before trying again.",
    });
    return { ...ONLY_COUNTER, detalhe: `transmissao:${state}:${changes}:tudo_falhou` };
  }
  const completed = await completeIfNothingAtFlight(admin, campaign.id, now);
  return { ...ONLY_COUNTER, concluidas: completed, detalhe: `transmissao:${state}:${changes}:concluida` };
}


async function nobodyReceived(admin: SupabaseClient, campaignId: string): Promise<boolean> {
  const { count: received } = await admin
    .from("campaign_recipients")
    .select("id", { count: "exact", head: true })
    .eq("campaign_id", campaignId)
    .in("status", ["sent", "delivered", "read", "replied", "opted_out"]);
  if ((received ?? 0) > 0) return false;
  const { count: failed } = await admin
    .from("campaign_recipients")
    .select("id", { count: "exact", head: true })
    .eq("campaign_id", campaignId)
    .eq("status", "failed");
  return (failed ?? 0) > 0;
}


export async function sincronizarTransmissao(
  admin: SupabaseClient,
  campaign: Pick<CampanhaDaTransmissao, "id" | "organization_id">,
  ops: OpsDeTransmissao,
  id: string,
): Promise<{
  mudancas: number;
  pendentesNoProvedor: number;
  completo: boolean;
  noRelatorio: number;
  primeiroEnvio: Date | null;
}> {
  const our = await recipientsDelivered(admin, campaign.id);
  const byPhone = new Map<string, DestinatarioDaTransmissao>();
  let skip = 0;
  let complete = false;
  const limit = paginasDoRelatorio(our.length);
  for (let page = 0; page < limit; page++) {
    const p = await ops.destinatarios(id, { pular: skip, quantos: PER_PROVIDER_PAGE });
    for (const item of p.itens) byPhone.set(item.telefone, item);
    if (!p.temMais || p.lidos === 0) {
      complete = true;
      break;
    }
    skip += p.lidos;
  }
  const pendingInProvider = [...byPhone.values()].filter((i) => i.status === "pending").length;

  let changes = 0;
  const withoutMessage: Array<{ id: string; wamid: string; corpo: string | null }> = [];
  for (const n of our) {
    const item = byPhone.get(digitosDoTelefone(n.telefone));
    const patch = desfechoDaTransmissao(n, item);
    if (patch) {
      const { data } = await admin
        .from("campaign_recipients")
        .update(patch)
        .eq("id", n.id)
        .eq("status", n.status)
        .select("id");
      changes += (data ?? []).length;
    }
    if (item?.idDaMensagem && !n.message_id) {
      withoutMessage.push({ id: n.id, wamid: item.idDaMensagem, corpo: n.rendered_body });
    }
  }
  await linkMessages(admin, campaign.organization_id, withoutMessage);
  let firstSend: Date | null = null;
  for (const { enviadoEm: sentAt } of byPhone.values()) {
    const at = sentAt ? new Date(sentAt) : null;
    if (at && !Number.isNaN(at.getTime()) && (!firstSend || at < firstSend)) firstSend = at;
  }
  return { mudancas: changes, pendentesNoProvedor: pendingInProvider, completo: complete, noRelatorio: byPhone.size, primeiroEnvio: firstSend };
}


export function paginasDoRelatorio(recipients: number): number {
  return Math.ceil(recipients / PER_PROVIDER_PAGE) + 10;
}

async function recipientsDelivered(admin: SupabaseClient, campaignId: string): Promise<Ours[]> {
  const our: Ours[] = [];
  for (let page = 0; page < MAX_PAGES; page++) {
    const { data, error } = await admin
      .from("campaign_recipients")
      .select(
        "id, status, sent_at, delivered_at, read_at, message_id, rendered_body, recipient_address, contacts(phone_number)",
      )
      .eq("campaign_id", campaignId)
      .in("status", ["pending", "queued", "sending", "sent", "delivered", "read", "failed"])
      .order("id", { ascending: true })
      .range(page * PER_PAGE, page * PER_PAGE + PER_PAGE - 1);
    if (error) throw new Error(`broadcast recipients: ${error.message}`);
    const rows = (data ?? []) as unknown as Array<
      Omit<Ours, "telefone"> & { recipient_address: string | null; contacts: { phone_number: string | null } | null }
    >;
    for (const l of rows) {
      our.push({
        id: l.id,
        status: l.status,
        sent_at: l.sent_at,
        delivered_at: l.delivered_at,
        read_at: l.read_at,
        message_id: l.message_id,
        rendered_body: l.rendered_body,
        telefone: l.contacts?.phone_number ?? l.recipient_address ?? "",
      });
    }
    if (rows.length < PER_PAGE) break;
  }
  return our;
}


async function linkMessages(
  admin: SupabaseClient,
  organizationId: string,
  pairs: Array<{ id: string; wamid: string; corpo: string | null }>,
): Promise<void> {
  for (let i = 0; i < pairs.length; i += IDS_BY_FILTER) {
    const batch = pairs.slice(i, i + IDS_BY_FILTER);
    const { data } = await admin
      .from("messages")
      .select("id, external_id, conversation_id")
      .eq("organization_id", organizationId)
      .in(
        "external_id",
        batch.map((p) => p.wamid),
      );
    const byWamid = new Map(
      ((data ?? []) as Array<{ id: string; external_id: string; conversation_id: string }>).map((m) => [m.external_id, m]),
    );
    for (const p of batch) {
      const m = byWamid.get(p.wamid);
      if (!m) continue;
      await admin
        .from("campaign_recipients")
        .update({ message_id: m.id, conversation_id: m.conversation_id })
        .eq("id", p.id)
        .is("message_id", null);
      if (p.corpo) {
        await admin
          .from("messages")
          .update({ body: p.corpo })
          .eq("organization_id", organizationId)
          .eq("id", m.id)
          .like("body", "[Template:%");
      }
    }
  }
}

async function closeWhoRemained(
  admin: SupabaseClient,
  campaignId: string,
  as: "failed" | "cancelled",
  now: Date,
): Promise<number> {
  const { data } = await admin
    .from("campaign_recipients")
    .update(
      as === "cancelled"
        ? { status: "cancelled", cancelled_at: now.toISOString(), sending_at: null }
        : {
            status: "failed",
            sending_at: null,
            last_error_code: "transmissao_sem_registro",
            last_error_detail:
              "The provider didn't register this recipient: the number doesn't have WhatsApp or was repeated in the list.",
          },
    )
    .eq("campaign_id", campaignId)
    .in("status", ["pending", "queued", "sending"])
    .select("id");
  return (data ?? []).length;
}

async function completeIfNothingAtFlight(admin: SupabaseClient, campaignId: string, now: Date): Promise<number> {
  const { count } = await admin
    .from("campaign_recipients")
    .select("id", { count: "exact", head: true })
    .eq("campaign_id", campaignId)
    .in("status", ["pending", "queued", "sending"]);
  if ((count ?? 0) > 0) return 0;
  const { data } = await admin
    .from("campaigns")
    .update({ status: "completed", completed_at: now.toISOString() })
    .eq("id", campaignId)
    .eq("status", "running")
    .select("id");
  return (data ?? []).length;
}

async function fail(
  admin: SupabaseClient,
  campaignId: string,
  now: Date,
  failure: { codigo: string; detalhe: string },
): Promise<void> {
  await admin
    .from("campaigns")
    .update({ status: "failed", failed_at: now.toISOString(), failure_code: failure.codigo, failure_detail: failure.detalhe })
    .eq("id", campaignId)
    .eq("status", "running");
}

async function pause(
  admin: SupabaseClient,
  campaignId: string,
  now: Date,
  failure: { codigo: string; detalhe: string },
): Promise<void> {
  await admin
    .from("campaigns")
    .update({ status: "paused", paused_at: now.toISOString(), failure_code: failure.codigo, failure_detail: failure.detalhe })
    .eq("id", campaignId)
    .eq("status", "running");
}



export const DETALHE_CANCELAMENTO_RECUSADO =
  "Canceled in the CRM, but the provider rejected canceling the broadcast, and sending may continue. Check their broadcast dashboard to see whether sending stopped and delete the draft, if it's still there.";
export const DETALHE_CANCELAMENTO_SEM_CONEXAO =
  "Canceled in the CRM, but this number no longer talks to the broadcast provider, and sending may continue. Check their broadcast dashboard to see whether sending stopped and delete the draft, if it's still there.";
export const DETALHE_ENVIO_PODE_CONTINUAR =
  "Canceled in the CRM, but the provider didn't confirm that the broadcast stopped, and sending may continue. Check their broadcast dashboard to see whether sending stopped and delete the draft, if it's still there.";
export const DETALHE_RASCUNHO_NAO_APAGADO =
  "Canceled in the CRM, but the broadcast draft may have stayed at the provider, with the list. Check their broadcast dashboard and delete it.";


async function notifyOfCancellation(
  admin: SupabaseClient,
  campaignId: string,
  id: string,
  notice: { codigo: string; detalhe: string; motivo: string },
): Promise<void> {
  logger.warn("[campanha] parada da transmissão cancelada não confirmada", {
    campanha: campaignId,
    transmissao: id,
    codigo: notice.codigo,
    motivo: notice.motivo,
  });
  await admin.from("campaigns").update({ failure_code: notice.codigo, failure_detail: notice.detalhe }).eq("id", campaignId);
}


async function stateRead(ops: OpsDeTransmissao, campaignId: string, id: string): Promise<EstadoDaTransmissao | null> {
  try {
    return (await ops.ler(id)).estado;
  } catch (err) {
    logger.warn("[campanha] estado da transmissão cancelada não lido", {
      campanha: campaignId,
      transmissao: id,
      motivo: err instanceof Error ? err.message : String(err),
    });
    return null;
  }
}

const isFinal = (state: EstadoDaTransmissao | null): boolean =>
  state !== null && ESTADOS_FINAIS_DA_TRANSMISSAO.has(state);


async function stopInProvider(
  admin: SupabaseClient,
  ops: OpsDeTransmissao,
  campaignId: string,
  id: string,
): Promise<{ apagado: boolean }> {
  const before = await stateRead(ops, campaignId, id);
  if (isFinal(before)) return { apagado: false };
  if (before === "draft") {
    try {
      if (await ops.descartar(id)) return { apagado: true };
    } catch (err) {
      await notifyOfCancellation(admin, campaignId, id, {
        codigo: "transmissao_rascunho_nao_apagado",
        detalhe: DETALHE_RASCUNHO_NAO_APAGADO,
        motivo: err instanceof Error ? err.message : String(err),
      });
      return { apagado: false };
    }
  }
  try {
    await ops.cancelar(id);
  } catch (err) {
    await notifyOfCancellation(admin, campaignId, id, {
      codigo: "transmissao_cancelamento_recusado",
      detalhe: DETALHE_CANCELAMENTO_RECUSADO,
      motivo: err instanceof Error ? err.message : String(err),
    });
    return { apagado: false };
  }
  const after = await stateRead(ops, campaignId, id);
  if (!isFinal(after)) {
    await notifyOfCancellation(admin, campaignId, id, {
      codigo: "transmissao_envio_pode_continuar",
      detalhe: DETALHE_ENVIO_PODE_CONTINUAR,
      motivo: `state after cancellation: ${after ?? "unread"}`,
    });
  }
  return { apagado: false };
}


export async function encerrarTransmissao(
  admin: SupabaseClient,
  campaign: {
    id: string;
    organization_id: string;

    channel_session_id: string | null;
    provider_broadcast_id: string | null;
  },
  now: Date,
): Promise<number> {


  const id = campaign.provider_broadcast_id;
  if (!id) return 0;

  if (campaign.channel_session_id === null) return 0;
  const ops = await transmissaoDaConexao(admin, {
    organizationId: campaign.organization_id,
    channelSessionId: campaign.channel_session_id,
  }).catch(() => null);
  if (!ops) {
    await notifyOfCancellation(admin, campaign.id, id, {
      codigo: "transmissao_cancelamento_recusado",
      detalhe: DETALHE_CANCELAMENTO_SEM_CONEXAO,
      motivo: "no connection to the provider",
    });
    return closeWhoRemained(admin, campaign.id, "cancelled", now);
  }
  const { apagado: deleted } = await stopInProvider(admin, ops, campaign.id, id);


  if (!deleted) {
    await sincronizarTransmissao(admin, campaign, ops, id).catch((err: unknown) => {
      logger.warn("[campanha] relatório da transmissão cancelada não lido", {
        campanha: campaign.id,
        motivo: err instanceof Error ? err.message : String(err),
      });
    });
  }
  return closeWhoRemained(admin, campaign.id, "cancelled", now);
}



export interface EcoDaTransmissao {
  campanhaId: string;
  destinatarioId: string;

  corpo: string | null;
  modelo: string | null;
  idioma: string | null;
  versaoDoConteudo: number;
  transmissaoId: string;
}


export async function ecoDaTransmissao(
  admin: SupabaseClient,
  entry: {
    organizationId: string;
    transmissaoId: string;
    contactId: string;

    telefone?: string | null;
  },
): Promise<EcoDaTransmissao | null> {
  const { data: campaign } = await admin
    .from("campaigns")
    .select("id, content_version, provider_template_name, provider_template_language")
    .eq("organization_id", entry.organizationId)
    .eq("provider_broadcast_id", entry.transmissaoId)
    .maybeSingle();
  if (!campaign) return null;
  const c = campaign as {
    id: string;
    content_version: number;
    provider_template_name: string | null;
    provider_template_language: string | null;
  };
  const byContact = await admin
    .from("campaign_recipients")
    .select("id, rendered_body")
    .eq("campaign_id", c.id)
    .eq("contact_id", entry.contactId)
    .limit(1)
    .maybeSingle();


  const recipient =
    byContact.data ??
    (entry.telefone
      ? (
          await admin
            .from("campaign_recipients")
            .select("id, rendered_body")
            .eq("campaign_id", c.id)
            .eq("recipient_address", entry.telefone)
            .limit(1)
            .maybeSingle()
        ).data
      : null);
  if (!recipient) return null;
  const d = recipient as { id: string; rendered_body: string | null };
  return {
    campanhaId: c.id,
    destinatarioId: d.id,
    corpo: d.rendered_body,
    modelo: c.provider_template_name,
    idioma: c.provider_template_language,
    versaoDoConteudo: c.content_version,
    transmissaoId: entry.transmissaoId,
  };
}


export async function ligarEcoAoDestinatario(
  admin: SupabaseClient,
  echo: EcoDaTransmissao,
  message: { id: string; conversationId: string; enviadaEm: string | null },
): Promise<void> {
  await admin
    .from("campaign_recipients")
    .update({ message_id: message.id, conversation_id: message.conversationId })
    .eq("id", echo.destinatarioId)
    .is("message_id", null);
  await admin
    .from("campaign_recipients")
    .update({ status: "sent", sent_at: message.enviadaEm ?? new Date().toISOString() })
    .eq("id", echo.destinatarioId)
    .in("status", ["pending", "queued", "sending"]);
}


export function metadataDoEco(echo: EcoDaTransmissao): Record<string, unknown> {
  return {
    source: "campaign",
    campaign_id: echo.campanhaId,
    campaign_recipient_id: echo.destinatarioId,
    campaign_content_version: echo.versaoDoConteudo,
    provider_broadcast_id: echo.transmissaoId,
  };
}
