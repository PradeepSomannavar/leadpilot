import type pg from "pg";
import { ZodError } from "zod";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createContactHandler } from "@/app/api/v1/contacts/_handler";
import { createLeadHandler } from "@/app/api/v1/leads/_handler";
import { loadActiveRouter } from "@/lib/agent-engine/agent/router-config";
import { loadPublishedAgentConfig } from "@/lib/agent-engine/agent/agent-config";
import { createLeadSchema } from "@/lib/schemas/leads";
import { logger } from "@/lib/logger";
import { beginServiceAtOrigin } from "@/lib/atendimento/origem";
import { capabilitiesOf } from "@/lib/channels/capabilities";
import type { ChannelProvider } from "@/lib/channels/types";
import { canonicalPhoneBR, phoneLookupVariants } from "@/lib/channels/phone-variants";
import { decryptWebhookSecret, encryptWebhookSecret } from "@/lib/webhooks/secrets";
import {
  campaignConfigSchema,
  normalizeProspect,
  RAZAO_NAO_SELECIONADA,
  razaoDeAbordarSelecionado,
  type CampaignConfig,
  type CampaignBriefing,
  type CampaignPace,
  type SearchInput,
  type BuscaDaPlanilha,
  type Prospect,
} from "./schema";
import { CanalReconectandoError, ProspectingError } from "./provider";
import { arquivadaEm, semMarcadorDeArquivamento } from "./arquivamento";
import type {
  LeituraComMotivos,
  LinhaExcluida,
  MotivoDeExclusao,
  PreviaDaImportacao,
} from "./importacao-previa";
import { montarPrevia, motivosDe, resumoVazio } from "./importacao-previa";
import { audit } from "@/lib/audit";
import { vereditoPuro } from "./site-classify";
import { linksDoCandidato } from "./links-do-candidato";
import { aplicarLinks } from "@/lib/leads/links-de-contato";
import { segmentoDoContatoNovo } from "@/lib/contacts/diagnostico-do-contato";
import { defsDoPadraoDaOrg } from "@/lib/leads/padrao-do-campo";
import { pedidoDaProspeccao } from "./pedido-da-prospeccao";
import { motivoSemWhatsapp } from "./whatsapp";
import { idiomaDaOrganizacao } from "./idioma";
import { isMediaPathInOrganization } from "@/lib/messaging/media/upload-validation";
import {
  palavraDeSaida,
  problemaNoTextoDaSaidaNoIdioma,
  TAMANHO_MAXIMO_DO_TEXTO_DA_SAIDA,
} from "./rodape-de-saida";
import {
  provedorDaOrganizacao,
  provedorExigeCredencialDaOrganizacao,
  validarCredencialDaOrganizacao,
} from "./provedor";

export interface Campaign {
  id: string;
  organization_id: string;
  name: string;
  search: SearchInput | BuscaDaPlanilha;
  config: CampaignConfig | null;
  status: string;
  search_status: string;
  run_id: string | null;
  dataset_id: string | null;
  next_send_at: Date;
  created_at: Date;
  error: string | null;
  /** O NÚMERO DE WHATSAPP DESTA CAMPANHA (issue #3896). */
  channel_session_id: string | null;

  /** DESDE QUANDO ESTA CAMPANHA ESPERA O CANAL VOLTAR AO `WORKING` (issue #3073). */
  channel_down_since: Date | null;
}
export interface Candidate {
  id: string;
  organization_id: string;
  campaign_id: string;
  data: Prospect;
  status: string;
  selected: boolean;
  phone: string | null;
  contact_id: string | null;
  lead_id: string | null;
  conversation_id: string | null;
  service_boundary: unknown;
  message_id: string;
}
/** Session-scoped PostgreSQL lock shared by commands and worker; no process-local lock. */
export async function withProspectingLock<T>(
  pool: pg.Pool,
  org: string,
  fn: (db: pg.PoolClient) => Promise<T>,
): Promise<T> {
  const db = await pool.connect();
  // #2624: um cliente que falhou aqui NÃO pode voltar ao pool — sem erro, o
  // pg-pool o reempresta com o pg_advisory_unlock pendente e o lock fica preso …
  let erroNaTransacao: Error | undefined;
  let locked = false;
  try {
    locked =
      (
        await db.query<{ locked: boolean }>(
          "select pg_try_advisory_lock(hashtextextended($1,0)) as locked",
          [`prospecting:${org}`],
        )
      ).rows[0]?.locked === true;
    if (!locked)
      throw new ProspectingError(
        "An operation is in progress. Try again in a few seconds.",
        409,
      );
    return await fn(db);
  } catch (err) {
    erroNaTransacao = err instanceof Error ? err : new Error(String(err));
    throw err;
  } finally {
    let erroNoUnlock: Error | undefined;
    try {
      if (locked)
        await db.query("select pg_advisory_unlock(hashtextextended($1,0))", [`prospecting:${org}`]);
    } catch (unlockErr) {
      // #2624: o unlock falhou. O lock de sessão só morre junto com a conexão,
      // então o cliente é liberado COM erro — o pg-pool chama _remove e o …
      erroNoUnlock = unlockErr instanceof Error ? unlockErr : new Error(String(unlockErr));
    }
    db.release(erroNaTransacao ?? erroNoUnlock);
  }
}
export async function credential(db: pg.Pool | pg.PoolClient, admin: SupabaseClient, org: string) {
  const { rows } = await db.query<{ credential_encrypted: Buffer }>(
    "select credential_encrypted from prospecting_settings where organization_id=$1",
    [org],
  );
  const encrypted = rows[0]?.credential_encrypted;
  if (!encrypted)
    throw new ProspectingError("Set up the search key before extracting companies.");
  const key = await decryptWebhookSecret(admin, encrypted.toString("hex"));
  if (!key)
    throw new ProspectingError(
      "Couldn't open the search key. Save the settings again.",
    );
  return key;
}
export async function configureCredential(
  pool: pg.Pool,
  admin: SupabaseClient,
  org: string,
  key: string,
) {
  // A régua é a DO PROVEDOR ESCOLHIDO (#1758). Sem escolha nenhuma, `apify`
  // responde com a MESMA validação de sempre — `users/me`, mesma URL, mesmo …
  await validarCredencialDaOrganizacao(pool, org, key);
  // #2942: o `local-http` NÃO tem segredo por organização — a URL do engine
  // vem da INSTALAÇÃO (`PROSPECTING_LOCAL_HTTP_URL`).
  if (!(await provedorExigeCredencialDaOrganizacao(pool, org))) return;
  const encrypted = await encryptWebhookSecret(admin, key);
  if (!encrypted)
    throw new ProspectingError("The installation's credential encryption isn't available.");
  await pool.query(
    "insert into prospecting_settings(organization_id,credential_encrypted) values ($1,$2::bytea) on conflict(organization_id) do update set credential_encrypted=excluded.credential_encrypted,updated_at=now()",
    [org, encrypted],
  );
}
export async function createSearch(
  pool: pg.Pool,
  admin: SupabaseClient,
  org: string,
  requestId: string,
  search: SearchInput,
) {
  return withProspectingLock(pool, org, async (db) => {
    const prior = await db.query<Campaign>(
      "select * from prospecting_campaigns where organization_id=$1 and request_id=$2",
      [org, requestId],
    );
    if (prior.rows[0]) return prior.rows[0];
    // O provedor é ESCOLHA desta organização (#1758) e resolve-se ANTES de
    // qualquer escrita:
    const provedor = await provedorDaOrganizacao(db, org);
    // A credencial só é exigida de quem tem segredo POR ORGANIZAÇÃO:
    const key = (await provedorExigeCredencialDaOrganizacao(db, org))
      ? await credential(db, admin, org)
      : "";
    const { rows } = await db.query<Campaign>(
      "insert into prospecting_campaigns(organization_id,request_id,name,search) values($1,$2,$3,$4) returning *",
      [org, requestId, search.name, search],
    );
    const campaign = rows[0]!;
    try {
      // O idioma da organização: o rubro e o endereço voltam na língua de quem vai abordar.
      const run = await provedor.startSearch(key, search, {
        idioma: await idiomaDaOrganizacao(db, org),
      });
      await db.query(
        "update prospecting_campaigns set run_id=$3,dataset_id=$4,search_status='running',updated_at=now() where organization_id=$1 and id=$2",
        [org, campaign.id, run.id, run.defaultDatasetId ?? null],
      );
    } catch (error) {
      await db.query(
        "update prospecting_campaigns set search_status='unknown',error=$3,updated_at=now() where organization_id=$1 and id=$2",
        [
          org,
          campaign.id,
          error instanceof ProspectingError
            ? error.message
            : "Couldn't confirm the search. Check the runs at the provider before repeating.",
        ],
      );
    }
    return (
      await db.query<Campaign>(
        "select * from prospecting_campaigns where organization_id=$1 and id=$2",
        [org, campaign.id],
      )
    ).rows[0]!;
  });
}
/**
 * O ÚNICO lugar onde um candidato entra na base — a busca do provedor e a planilha passam
 * por aqui, para não nascer a segunda verdade sobre "como um candidato é gravado".
 */
export async function gravarCandidatos(
  db: pg.PoolClient,
  org: string,
  campaignId: string,
  prospects: Prospect[],
): Promise<{ inseridos: number; classesPuras: Record<string, number> }> {
  let inseridos = 0;
  const classesPuras: Record<string, number> = {};
  const agoraIso = new Date().toISOString();
  for (const p of prospects) {
    const puro = vereditoPuro(p.website, agoraIso);
    const data = puro ? { ...p, site: puro } : p;
    const result = await db.query(
      "insert into prospecting_candidates(organization_id,campaign_id,place_id,phone,data) values($1,$2,$3,$4,$5) on conflict do nothing",
      [org, campaignId, p.key, p.phone, data],
    );
    const gravou = result.rowCount ?? 0;
    inseridos += gravou;
    if (gravou > 0 && puro) {
      classesPuras[puro.classe] = (classesPuras[puro.classe] ?? 0) + 1;
    }
  }
  return { inseridos, classesPuras };
}
export async function synchronizeSearch(db: pg.PoolClient, admin: SupabaseClient, c: Campaign) {
  if (!c.run_id) return;
  // Campanha importada de planilha nasce `succeeded` e sem `run_id`; este ponto não a alcança,
  // mas o tipo da união exige o guard para ler `limit`.
  if ("origem" in c.search) return;
  // A escolha ATUAL desta organização (#1758), relida a cada tick — e não
  // necessariamente o provedor que lançou esta execução:
  const provedor = await provedorDaOrganizacao(db, c.organization_id);
  // Como em `createSearch`: só quem tem segredo POR ORGANIZAÇÃO busca a
  // credencial aqui (#2942, `local-http` lê a URL da instalação).
  const key = (await provedorExigeCredencialDaOrganizacao(db, c.organization_id))
    ? await credential(db, admin, c.organization_id)
    : "";
  const run = await provedor.readSearch(key, c.run_id);
  if (["FAILED", "ABORTED", "TIMED-OUT"].includes(run.status)) {
    await db.query(
      "update prospecting_campaigns set search_status='failed',error=$3,updated_at=now() where organization_id=$1 and id=$2",
      [c.organization_id, c.id, `The search ended with state ${run.status}.`],
    );
    return;
  }
  if (run.status !== "SUCCEEDED") return;
  const dataset = run.defaultDatasetId ?? c.dataset_id;
  if (!dataset) throw new ProspectingError("Search completed with no result available.");
  const items = await provedor.readResults(key, dataset, c.search.limit);
  let invalidos = 0;
  const validos: Prospect[] = [];
  for (const item of items) {
    const p = normalizeProspect(item);
    if (!p) invalidos++;
    else validos.push(p);
  }
  let inserted = 0;
  let classesPuras: Record<string, number> = {};
  await db.query("begin");
  try {
    ({ inseridos: inserted, classesPuras } = await gravarCandidatos(
      db,
      c.organization_id,
      c.id,
      validos,
    ));
    await db.query(
      "update prospecting_campaigns set search_status='succeeded',dataset_id=$3,cost_usd=$4,result_count=$5,skipped_count=$6,error=null,updated_at=now() where organization_id=$1 and id=$2",
      [
        c.organization_id,
        c.id,
        dataset,
        run.usageTotalUsd ?? null,
        inserted,
        items.length - inserted,
      ],
    );
    await db.query("commit");
  } catch (error) {
    await db.query("rollback");
    throw error;
  }
  // Funil de descarte (spec 24): inválidos + duplicados (já na base) + classes
  // puras do enriquecimento.
  if (items.length > 0) {
    void audit({
      action: "prospecting.search_completed",
      organizationId: c.organization_id,
      bypassedRls: true,
      resourceType: "prospecting",
      resourceId: c.id,
      metadata: {
        campaign_id: c.id,
        total: items.length,
        inseridos: inserted,
        duplicados: items.length - invalidos - inserted,
        invalidos,
        classes_puras: classesPuras,
      },
      requestId: `prospecting:search:${c.id}`,
    });
  }
}
/** O que o operador informa ao importar; o resto da `BuscaDaPlanilha` é fixo (`origem`). */
export type CamposDaImportacao = Omit<BuscaDaPlanilha, "origem">;

export interface ResultadoDaImportacao {
  campaign: Campaign;
  inseridos: number;
  ja_na_base: number;
  classesPuras: Record<string, number>;
  repetida: boolean;
  /** Quem ficou de fora, com o motivo — a mesma lista da prévia. */
  fora: LinhaExcluida[];
  resumo: Record<MotivoDeExclusao, number>;
  total_linhas: number;
}

/** O mínimo do `pg` que a prévia usa: serve o `Pool` (rota) e o `PoolClient` (dentro do lock). */
type Consulta = {
  query<R extends pg.QueryResultRow = pg.QueryResultRow>(
    sql: string,
    params?: unknown[],
  ): Promise<pg.QueryResult<R>>;
};

/** OS TELEFONES DA PLANILHA QUE JÁ SÃO CONTATO DO CRM — nas duas tabelas e nas duas grafias. */
async function telefonesQueSaoContato(
  db: Consulta,
  org: string,
  phones: string[],
): Promise<Set<string>> {
  const variantes = [...new Set(phones.flatMap((p) => phoneLookupVariants(p)))];
  if (variantes.length === 0) return new Set();
  const { rows } = await db.query<{ phone: string }>(
    `select c.phone_number as phone
       from contacts c
      where c.organization_id = $1 and c.phone_number = any($2::text[])
        and c.is_merged_into is null
     union
     select cp.phone_number as phone
       from contact_phones cp
       join contacts c on c.id = cp.contact_id and c.organization_id = cp.organization_id
      where cp.organization_id = $1 and cp.phone_number = any($2::text[])
        and c.is_merged_into is null`,
    [org, variantes],
  );
  const conhecidos = new Set(rows.map((r) => r.phone));
  return new Set(phones.filter((p) => phoneLookupVariants(p).some((v) => conhecidos.has(v))));
}

/** OS TELEFONES QUE FORAM APAGADOS A PEDIDO DO TITULAR (supressão da LGPD). */
async function telefonesSuprimidos(
  db: Consulta,
  org: string,
  phones: string[],
): Promise<Set<string>> {
  if (phones.length === 0) return new Set();
  const { rows } = await db.query<{ phone: string }>(
    `select t.phone
       from unnest($2::text[]) as t(phone)
      where exists (
        select 1 from prospecting_candidates p
         where p.organization_id = $1
           and p.suppression_salt is not null
           and p.suppression_phone = hmac(convert_to(t.phone,'UTF8'), p.suppression_salt, 'sha256')
      )`,
    [org, phones],
  );
  return new Set(rows.map((r) => r.phone));
}

/** A PRÉVIA: o que entra e o que fica de fora, com o motivo de cada exclusão. */
export async function previaDaPlanilha(
  db: Consulta,
  org: string,
  planilha: LeituraComMotivos,
): Promise<PreviaDaImportacao> {
  const phones = planilha.candidatos.map((c) => c.prospect.phone);
  const [contatos, suprimidos] = await Promise.all([
    telefonesQueSaoContato(db, org, phones),
    telefonesSuprimidos(db, org, phones),
  ]);
  return montarPrevia(planilha, { contatos, suprimidos });
}

/** Cria a campanha a partir da planilha já lida e validada (`lerPlanilhaDeProspeccao`). */
export async function importarPlanilha(
  pool: pg.Pool,
  org: string,
  requestId: string,
  campos: CamposDaImportacao,
  planilha: LeituraComMotivos,
): Promise<ResultadoDaImportacao> {
  return withProspectingLock(pool, org, async (db) => {
    const prior = await db.query<Campaign & { result_count: number | null; skipped_count: number | null }>(
      "select * from prospecting_campaigns where organization_id=$1 and request_id=$2",
      [org, requestId],
    );
    const existente = prior.rows[0];
    if (existente) {
      return {
        campaign: existente,
        inseridos: existente.result_count ?? 0,
        ja_na_base: existente.skipped_count ?? 0,
        classesPuras: {},
        repetida: true,
        fora: [],
        resumo: resumoVazio(),
        total_linhas: (existente.result_count ?? 0) + (existente.skipped_count ?? 0),
      };
    }
    const previa = await previaDaPlanilha(db, org, planilha);
    const search: BuscaDaPlanilha = { origem: "importacao", ...campos };
    await db.query("begin");
    try {
      const { rows } = await db.query<Campaign>(
        "insert into prospecting_campaigns(organization_id,request_id,name,search,search_status) values($1,$2,$3,$4,'succeeded') returning *",
        [org, requestId, campos.name, search],
      );
      const campaign = rows[0]!;
      const { inseridos, classesPuras } = await gravarCandidatos(
        db,
        org,
        campaign.id,
        previa.entram.map((c) => c.prospect),
      );
      // `skipped_count` é toda linha lida que não entrou: as que a prévia já explicava e a que
      // o `unique` de telefone/identificador barrou (reimportação da mesma lista).
      const foraDaBase = previa.total_linhas - inseridos;
      await db.query(
        "update prospecting_campaigns set result_count=$3,skipped_count=$4,updated_at=now() where organization_id=$1 and id=$2",
        [org, campaign.id, inseridos, foraDaBase],
      );
      await db.query("commit");
      return {
        campaign,
        inseridos,
        ja_na_base: foraDaBase,
        classesPuras,
        repetida: false,
        fora: previa.fora,
        resumo: motivosDe(previa.fora),
        total_linhas: previa.total_linhas,
      };
    } catch (error) {
      await db.query("rollback");
      throw error;
    }
  });
}
/** A SESSÃO VAI VOLTAR SOZINHA? */
function canalReconectando(status: string): boolean {
  return status === "STARTING" || status === "STOPPED";
}

/** A FRASE DA ATIVAÇÃO E DA RETOMADA — UMA SÓ, porque a origem é uma só (issue #3073). */
export const MSG_CANAL_RECONECTANDO =
  "The outgoing connection is reconnecting. Try again in a moment.";

/** A RECUSA DO CANAL QUE NÃO VOLTA SOZINHO — e o motivo do TETO do adiamento. */
export const MSG_CANAL_DESCONECTADO =
  "The outgoing connection is disconnected and needs to be reconnected before the campaign continues.";

/** AS DUAS CAUSAS DO "O AGENTE AINDA NÃO SERVE" — SEPARADAS (issue #4118). */
export type FaltaDoAgentePublicado = { causa: "ferramenta" | "funil"; frase: string };

/** O id da ferramenta que a campanha precisa para mover o negócio de etapa. */
export const FERRAMENTA_DE_MOVER_NEGOCIO = "crm_move_lead_stage";

export function faltasDoAgentePublicado(
  agent: { tool_ids?: string[] | null; pipeline_ids?: string[] | null },
  funil: { id: string; name: string | null },
): FaltaDoAgentePublicado[] {
  const faltas: FaltaDoAgentePublicado[] = [];
  if (!agent.tool_ids?.includes(FERRAMENTA_DE_MOVER_NEGOCIO))
    faltas.push({
      causa: "ferramenta",
      frase:
        'The published agent can\'t move opportunities between stages. Turn on "Move opportunity between stages" in the agent\'s "Organizes the system" tab.',
    });
  if (!agent.pipeline_ids?.includes(funil.id))
    faltas.push({
      causa: "funil",
      frase: funil.name
        ? `The published agent doesn't have access to the pipeline "${funil.name}". Check that pipeline in "Organizes the system" › "Which deals it can work on".`
        : 'The published agent doesn\'t have access to this campaign\'s pipeline. Check that pipeline in "Organizes the system" › "Which deals it can work on".',
    });
  return faltas;
}

/** O FECHO QUE FALA DA VERSÃO PUBLICADA — uma vez, depois das faltas. */
export const FECHO_DA_VERSAO_PUBLICADA =
  "The campaign uses the agent's published version: the adjustment only applies after publishing.";

export function mensagemDoAgenteIncompleto(
  faltas: readonly FaltaDoAgentePublicado[],
): string {
  return [...faltas.map((f) => f.frase), FECHO_DA_VERSAO_PUBLICADA].join(" ");
}

/** O TEXTO DA SAÍDA NO IDIOMA DA INSTALAÇÃO (#4370). */
async function validarTextoDaSaidaNoIdioma(
  db: pg.PoolClient,
  org: string,
  texto: string | undefined,
): Promise<void> {
  const proprio = (texto ?? "").trim();
  // Vazio é o contrato: usa a frase padrão, e nada há para recusar.
  if (proprio === "") return;
  const idioma = await idiomaDaOrganizacao(db, org);
  const problema = problemaNoTextoDaSaidaNoIdioma(proprio, idioma);
  if (problema === null) return;
  if (problema === "sem_palavra")
    throw new ProspectingError(
      `The stop option's text must contain "${palavraDeSaida(idioma)}", the word the person replies with to opt out on this installation.`,
      422,
      "campanha",
    );
  throw new ProspectingError(
    problema === "longo"
      ? `The stop option's text has up to ${TAMANHO_MAXIMO_DO_TEXTO_DA_SAIDA} characters.`
      : "The stop option's text can't have a link.",
    422,
    "campanha",
  );
}

export async function validateConfig(db: pg.PoolClient, org: string, input: CampaignConfig) {
  const config = campaignConfigSchema.parse(input);
  await validarTextoDaSaidaNoIdioma(db, org, config.texto_da_saida);
  // A MÍDIA DA ABORDAGEM (#4581) é um arquivo que JÁ EXISTE — e tem de ser DESTA
  // organização.
  const midia = config.midia_da_abordagem;
  if (midia && !isMediaPathInOrganization(midia.storage_path, org))
    throw new ProspectingError(
      "The outreach media must be a file from this organization. Choose the file again.",
      422,
      "campanha",
    );
  const agent = (
    await db.query(
      "select v.tool_ids,v.pipeline_ids from ai_agents a join ai_agent_versions v on v.id=a.published_version_id and v.organization_id=a.organization_id where a.organization_id=$1 and a.id=$2 and v.status='published' and a.archived_at is null and a.paused_at is null and a.operation_mode='automatic'",
      [org, config.agent_id],
    )
  ).rows[0];
  if (!agent) throw new ProspectingError("Choose a published agent in automatic operation.");
  // O NOME do funil só é buscado quando ele é a causa: o operador lê "Clínicas de
  // Sorocaba", não um uuid — e a frase é a única coisa que ele tem para achar a …
  const funilDaCampanha = agent.pipeline_ids?.includes(config.pipeline_id)
    ? null
    : ((
        await db.query<{ name: string }>(
          "select name from crm_pipelines where organization_id=$1 and id=$2",
          [org, config.pipeline_id],
        )
      ).rows[0] ?? null);
  const faltas = faltasDoAgentePublicado(agent, {
    id: config.pipeline_id,
    name: funilDaCampanha?.name ?? null,
  });
  if (faltas.length)
    throw new ProspectingError(
      mensagemDoAgenteIncompleto(faltas),
      422,
      "campanha",
      // O código de wire: a tela usa `details.agent_id` para oferecer o link
      // direto do agente.
      "prospecting_agent_incompleto",
      {
        agent_id: config.agent_id,
        pipeline_id: config.pipeline_id,
        faltando: faltas.map((f) => f.causa),
      },
    );
  const channel = (
    await db.query<{ provider: ChannelProvider; status: string }>(
      "select provider,status from channel_sessions where organization_id=$1 and id=$2 and archived_at is null",
      [org, config.channel_session_id],
    )
  ).rows[0];
  // TRÊS MOTIVOS MUITO DIFERENTES, TRÊS RECUSAS DIFERENTES. Antes os três caíam
  // na MESMA mensagem e no MESMO escopo `campanha` — que é o escopo que o tick …
  if (!channel)
    throw new ProspectingError(
      "The chosen connection doesn't exist in this organization or was archived. Choose an active connection for this campaign.",
    );
  if (!capabilitiesOf(channel.provider).freeformOutsideWindow)
    throw new ProspectingError(
      "This connection requires an approved template and isn't part of this campaign yet. Choose a connection that allows starting text conversations.",
    );
  // O ÚNICO dos três que NÃO é defeito: a sessão está voltando sozinha.
  if (canalReconectando(channel.status))
    throw new CanalReconectandoError(MSG_CANAL_RECONECTANDO);
  if (channel.status !== "WORKING")
    // Fora dos estados que voltam sozinhos (reconexão em curso / sessão parada
    // que o vigia religa) e fora das escaladas:
    throw new ProspectingError(MSG_CANAL_DESCONECTADO);
  const router = await loadActiveRouter(db as unknown as pg.Pool, org, config.channel_session_id);
  if (router) {
    if (!router.sticky || !router.members.some((m) => m.agentId === config.agent_id))
      throw new ProspectingError(
        "Add the agent to this channel's router and turn on the agent's continuity before starting.",
      );
  } else {
    const bound = await loadPublishedAgentConfig(
      db as unknown as pg.Pool,
      org,
      config.channel_session_id,
    );
    if (bound?.agentId !== config.agent_id)
      throw new ProspectingError(
        "Publish the agent on the chosen channel so it also handles the replies.",
      );
  }
  const stages = (
    await db.query<{ id: string }>(
      "select id from crm_stages where organization_id=$1 and pipeline_id=$2 and id=any($3::uuid[]) and not is_archived and not is_won and not is_lost",
      [org, config.pipeline_id, [config.stage_id, config.qualified_stage_id]],
    )
  ).rows;
  if (config.stage_id === config.qualified_stage_id || stages.length !== 2)
    throw new ProspectingError(
      "Choose two open, different stages from the same pipeline: entry and qualified.",
    );
  return config;
}
/** TRIAGEM DE UMA EMPRESA: ela merece virar contato? Decide só olhando; não escreve nada. */
export async function triarCandidato(
  db: pg.PoolClient,
  org: string,
  campaignId: string,
  p: Candidate,
): Promise<{ motivo: string } | { contatoDaCampanha: string | null }> {
  if (!p.phone) return { motivo: "No valid Brazilian phone number." };
  // O WhatsApp já respondeu que este número não existe lá (`whatsapp.ts`): abordar
  // seria escrever (e pagar) uma mensagem que ninguém recebe.
  const semWhatsapp = motivoSemWhatsapp(p.data);
  if (semWhatsapp) return { motivo: semWhatsapp };
  let known = await db.query(
    "select id from contacts where organization_id=$1 and phone_number=any($2::text[])",
    [org, phoneLookupVariants(p.phone)],
  );
  // Sem principal com o número, conta como existente a ficha que o tem como EXTRA
  // (`contact_phones`, forma canônica).
  if (known.rows.length === 0) {
    known = await db.query(
      "select cp.contact_id as id from contact_phones cp join contacts c on c.id = cp.contact_id and c.organization_id = cp.organization_id where cp.organization_id=$1 and cp.phone_number=$2 and c.is_merged_into is null limit 1",
      [org, canonicalPhoneBR(p.phone)],
    );
  }
  let contactId = p.contact_id;
  if (known.rows.length && !contactId) {
    const owned = await db.query(
      "select id from contacts where organization_id=$1 and id=$2 and source='prospecting' and source_metadata->>'campaign_id'=$3 and source_metadata->>'place_id'=$4",
      [org, known.rows[0].id, campaignId, p.data.key],
    );
    if (owned.rows[0]) contactId = owned.rows[0].id;
  }
  if (known.rows.length && !contactId)
    return { motivo: "Contact already exists in the CRM; conversation kept." };
  // `p.contact_id` preenchido não é passe livre: ele precisa ser o MESMO contato
  // que o telefone acha.
  if (contactId && known.rows.some((r: { id: string }) => r.id !== contactId))
    return { motivo: "Contact already exists in the CRM; conversation kept." };
  return { contatoDaCampanha: contactId };
}

/**
 * Põe as etiquetas da campanha no contato, pela MESMA junção atômica que a ação `add_tag`
 * usa (`fn_contato_adicionar_etiquetas`, migration 0682), e anuncia `contact.tag_added` só …
 */
export async function marcarEtiquetasDaCampanha(
  admin: SupabaseClient,
  org: string,
  campaignId: string,
  contato: string,
  etiquetas: readonly string[],
): Promise<void> {
  try {
    const { data, error } = await admin.rpc("fn_contato_adicionar_etiquetas", {
      p_org: org,
      p_contato: contato,
      p_etiquetas: [...etiquetas],
    });
    if (error) throw new Error(error.message);
    const retorno = (data ?? {}) as { tags?: unknown; adicionadas?: unknown };
    const adicionadas = Array.isArray(retorno.adicionadas) ? retorno.adicionadas.map(String) : [];
    if (!adicionadas.length) return;
    const tags = Array.isArray(retorno.tags) ? retorno.tags.map(String) : [];
    // `service_origin: null` DE PROPÓSITO. A ação add_tag preenche esta chave com
    // `originFromAutomationEvent(ctx, contactId)` (lib/atendimento/origem-automacao.ts), que …
    const { error: erroDoEvento } = await admin.rpc("emit_event", {
      p_event_type: "contact.tag_added",
      p_entity_kind: "contact",
      p_entity_id: contato,
      p_payload: { added_tags: adicionadas, tags, service_origin: null },
      p_metadata: { caused_by_rule: null, campaign_id: campaignId },
      p_organization_id: org,
    });
    if (erroDoEvento) throw new Error(erroDoEvento.message);
  } catch (erro) {
    logger.warn("etiquetas da campanha não gravadas no contato — a abordagem segue", {
      organization_id: org,
      campaign_id: campaignId,
      contact_id: contato,
      erro: erro instanceof Error ? erro.message : String(erro),
    });
  }
}

/**
 * Os `link_<tipo>` que o contato NOVO já nasce carregando (Spec 26 §3.2), mais o
 * `segmento` do diagnóstico da ficha, copiado da categoria da busca …
 */
async function camposDoContatoNovo(
  admin: SupabaseClient,
  org: string,
  p: Candidate,
): Promise<Record<string, unknown> | undefined> {
  try {
    const chavesDaOrganizacao = p.data.category?.trim()
      ? (await defsDoPadraoDaOrg(admin, org, "contato")).map((def) => def.key)
      : [];
    const campos = {
      ...aplicarLinks({}, linksDoCandidato(p.data)),
      ...segmentoDoContatoNovo(p.data.category, chavesDaOrganizacao),
    };
    return Object.keys(campos).length > 0 ? campos : undefined;
  } catch (error) {
    logger.warn("[prospecting] mapeador de links falhou; o contato nasce sem links", {
      candidate_id: p.id,
      error: error instanceof Error ? error.message : String(error),
    });
    return undefined;
  }
}

/** A PEGADA DE UMA EMPRESA NO CRM: contato, negócio no funil e conversa. */
export async function criarPegadaDoCandidato(
  db: pg.PoolClient,
  admin: SupabaseClient,
  org: string,
  c: Pick<Campaign, "id" | "name">,
  config: CampaignConfig,
  p: Candidate,
  contatoDaCampanha: string | null,
): Promise<Candidate> {
  // A triagem já recusou quem não tem telefone; esta guarda só diz isso ao compilador,
  // que não enxerga a triagem daqui (no laço original o `continue` já estreitava o tipo).
  if (!p.phone) throw new ProspectingError("No valid Brazilian phone number.", 422, "candidato");
  // Este `requestId` vai parar em `metadata.request_id` do `lead.created` que o
  // `createLeadHandler` emite (`app/api/v1/leads/_handler.ts`).
  const ctx = {
    organization_id: org,
    actor: { type: "webhook_source" as const, id: c.id },
    requestId: pedidoDaProspeccao(c.id),
  };
  // O negócio é VALIDADO antes de qualquer escrita: `normalizeProspect` aceita um nome de
  // uma letra, e o negócio exige duas.
  const negocioBase = createLeadSchema.parse({
    pipeline_id: config.pipeline_id,
    stage_id: config.stage_id,
    title: p.data.name,
    owner_agent_id: config.agent_id,
    source: "prospecting",
    // #4586 — AS MESMAS ETIQUETAS DO CONTATO VÃO PARA O CARD.
    tags: [...(config.contact_tags ?? [])],
    description: `Campaign: ${c.name}
Qualification: ${config.qualification}`.slice(0, 2000),
  });
  let contactId = contatoDaCampanha ?? p.contact_id;
  if (!contactId) {
    const linksDoNovo = await camposDoContatoNovo(admin, org, p);
    // Porta `prospeccao`: a conversa abre logo abaixo, no canal da CAMPANHA.
    const contact = await createContactHandler(
      admin,
      ctx,
      {
        name: p.data.name,
        display_name: p.data.name,
        phone_number: p.phone,
        source: "prospecting",
        source_metadata: { campaign_id: c.id, place_id: p.data.key, maps_url: p.data.maps_url },
        consent: { legitimate_interest: { ref: config.legal_basis_ref } },
        ...(linksDoNovo ? { custom_fields: linksDoNovo } : {}),
      },
      undefined,
      { porta: "prospeccao" },
    );
    contactId = String(contact.contact.id);
    await db.query(
      "update prospecting_candidates set contact_id=$3 where organization_id=$1 and id=$2",
      [org, p.id, contactId],
    );
  }
  // Contato que já existe (criado antes, ou reaproveitado da campanha) NÃO é tocado aqui.
  // Decisão do dono (spec 26 §7.1):
  if (config.contact_tags?.length)
    await marcarEtiquetasDaCampanha(admin, org, c.id, contactId, config.contact_tags);
  let leadId = p.lead_id;
  if (!leadId) {
    const existing = await db.query(
      "select id from crm_leads where organization_id=$1 and source='prospecting' and external_id=$2",
      [org, p.id],
    );
    leadId = existing.rows[0]?.id ?? null;
  }
  if (!leadId) {
    const lead = await createLeadHandler(admin, ctx, {
      ...negocioBase,
      contact_id: contactId,
      external_id: p.id,
    });
    leadId = String(lead.id);
    await db.query(
      "update prospecting_candidates set lead_id=$3 where organization_id=$1 and id=$2",
      [org, p.id, leadId],
    );
  }
  await db.query(
    "update prospecting_candidates set contact_id=$3,lead_id=$4 where organization_id=$1 and id=$2",
    [org, p.id, contactId, leadId],
  );
  const boundary = await beginServiceAtOrigin(admin, org, contactId, config.channel_session_id);
  await db.query(
    "update conversations set active_ai_agent_id=$3,metadata=coalesce(metadata,'{}'::jsonb) || jsonb_build_object('prospecting_campaign_id',$4::text) where organization_id=$1 and id=$2",
    [org, boundary.conversation_id, config.agent_id, c.id],
  );
  const { rows } = await db.query<Candidate>(
    "update prospecting_candidates set status='queued',conversation_id=$3,service_boundary=$4,error=null,updated_at=now() where organization_id=$1 and id=$2 returning *",
    [org, p.id, boundary.conversation_id, boundary],
  );
  return rows[0] as Candidate;
}

/**
 * Modo `on_send`: prepara a empresa NA HORA de abordá-la. Devolve a linha pronta, ou
 * `null` quando ela saiu da fila (pulada ou falhada) e o envio deve passar à próxima.
 */
export async function prepararCandidatoNoEnvio(
  db: pg.PoolClient,
  admin: SupabaseClient,
  c: Pick<Campaign, "id" | "name" | "organization_id">,
  config: CampaignConfig,
  p: Candidate,
): Promise<Candidate | null> {
  const org = c.organization_id;
  const triagem = await triarCandidato(db, org, c.id, p);
  if ("motivo" in triagem) {
    await db.query(
      "update prospecting_candidates set status='skipped',error=$3,updated_at=now() where organization_id=$1 and id=$2 and status='queued'",
      [org, p.id, triagem.motivo],
    );
    return null;
  }
  try {
    return await criarPegadaDoCandidato(db, admin, org, c, config, p, triagem.contatoDaCampanha);
  } catch (error) {
    if (error instanceof ZodError) {
      // Dados da empresa que o cadastro não aceita (nome curto demais, por exemplo). A
      // validação roda ANTES de qualquer escrita, então não sobra contato órfão.
      await db.query(
        "update prospecting_candidates set status='failed',error=$3,updated_at=now() where organization_id=$1 and id=$2 and status='queued'",
        [
          org,
          p.id,
          "This company's data doesn't pass the profile validation (for example, name too short).",
        ],
      );
      return null;
    }
    const status = (error as { status?: unknown } | null)?.status;
    if (typeof status !== "number" || status < 400 || status >= 500) throw error;
    const detalhe = error instanceof Error ? error.message.slice(0, 300) : "";
    await db.query(
      "update prospecting_candidates set status='failed',error=$3,updated_at=now() where organization_id=$1 and id=$2 and status='queued'",
      [org, p.id, `Couldn't put this company in the pipeline.${detalhe ? ` ${detalhe}` : ""}`],
    );
    return null;
  }
}
/** Põe na fila as empresas que sobraram da busca, no instante de iniciar. */
export async function enfileirarCandidatos(
  db: pg.PoolClient,
  admin: SupabaseClient,
  org: string,
  c: Pick<Campaign, "id" | "name">,
  config: CampaignConfig,
  candidates: Candidate[],
) {
  const id = c.id;
  for (const p of candidates) {
    // Quem saiu da seleção por NÃO TER WHATSAPP leva esse motivo, e não "não
    // selecionada pelo operador": quem tirou foi o produto, e a tela não a devolve.
    const selectionReason = motivoSemWhatsapp(p.data) ?? razaoDeAbordarSelecionado(p.selected);
    if (selectionReason) {
      await db.query(
        "update prospecting_candidates set status='skipped',error=$3 where organization_id=$1 and id=$2",
        [org, p.id, selectionReason],
      );
      continue;
    }
    const triagem = await triarCandidato(db, org, id, p);
    if ("motivo" in triagem) {
      await db.query(
        "update prospecting_candidates set status='skipped',error=$3 where organization_id=$1 and id=$2",
        [org, p.id, triagem.motivo],
      );
      continue;
    }
    if (config.funnel_entry === "on_send") {
      // O contato, o negócio e a conversa NASCEM NO ENVIO (`prepararCandidatoNoEnvio`):
      // aqui a empresa só entra na fila.
      await db.query(
        "update prospecting_candidates set status='queued',error=null,updated_at=now() where organization_id=$1 and id=$2",
        [org, p.id],
      );
      continue;
    }
    await criarPegadaDoCandidato(db, admin, org, c, config, p, triagem.contatoDaCampanha);
  }
}
/** O NÚMERO DE UMA CAMPANHA e a TRAVA "uma campanha running por número". */
import { assertCanalLivre, canalDaCampanha } from "./canal-da-campanha";
export { assertCanalLivre, canalDaCampanha };

export async function activateCampaign(
  pool: pg.Pool,
  admin: SupabaseClient,
  org: string,
  id: string,
  input: CampaignConfig,
) {
  return withProspectingLock(pool, org, async (db) => {
    const config = await validateConfig(db, org, semMarcadorDeArquivamento(input));
    const c = (
      await db.query<Campaign>(
        "select * from prospecting_campaigns where organization_id=$1 and id=$2",
        [org, id],
      )
    ).rows[0];
    if (!c) throw new ProspectingError("Campaign not found.", 404);
    // A MESMA recusa da retomada (#4359): rascunho arquivado que inicia fica
    // invisível na lista e enviando. Desarquivar primeiro.
    if (arquivadaEm(c.config))
      throw new ProspectingError("Unarchive the campaign before starting.", 409);
    if (c.status !== "draft" || c.search_status !== "succeeded")
      throw new ProspectingError(
        "Wait for the search to finish; a campaign already started should be resumed.",
        409,
      );
    // A TRAVA É DO NÚMERO, não da organização (#3896). Duas campanhas em
    // números diferentes convivem;
    await assertCanalLivre(db, org, id, config.channel_session_id);
    if (c.config) {
      // Config PARCIAL salva pelo meio (sem `agent_id`) não pode ser comparada:
      const salva = campaignConfigSchema.safeParse(c.config);
      if (salva.success && JSON.stringify(salva.data) !== JSON.stringify(config))
        throw new ProspectingError(
          "The preparation has already started. Resume it with the same campaign settings.",
          409,
        );
    }
    await db.query(
      "update prospecting_campaigns set config=$3,channel_session_id=$4 where organization_id=$1 and id=$2",
      [org, id, config, config.channel_session_id],
    );
    // Activation is the authorized origin. In `on_start` the service boundary of every company
    // is captured here;
    const candidates = (
      await db.query<Candidate>(
        "select * from prospecting_candidates where organization_id=$1 and campaign_id=$2 and status='new' order by created_at,id",
        [org, id],
      )
    ).rows;
    await enfileirarCandidatos(db, admin, org, c, config, candidates);
    try {
      await db.query(
        "update prospecting_campaigns set config=$3,channel_session_id=$4,status='running',next_send_at=now()+interval '1 minute',error=null,channel_down_since=null,updated_at=now() where organization_id=$1 and id=$2",
        [org, id, config, config.channel_session_id],
      );
    } catch (error) {
      // O ÍNDICE ÚNICO PARCIAL é a última linha de defesa: quem chegar aqui sem
      // o bloqueio da organização (processo antigo, escrita fora da rota) bate …
      if ((error as { code?: string }).code === "23505") {
        await assertCanalLivre(db, org, id, config.channel_session_id);
      }
      throw error;
    }
    return { started: true };
  });
}

/**
 * DESMARCAR UMA EMPRESA QUE JÁ ESTÁ NA FILA: ela vira "Não abordado", com o motivo do
 * operador, e o envio (que só pega `queued`) nunca mais a alcança.
 */
export const FILA_DESMARCAR_SQL =
  "update prospecting_candidates set selected=false,status='skipped',error=$4,updated_at=now() where organization_id=$1 and campaign_id=$2 and id=any($3::uuid[]) and status='queued' returning id";

/**
 * MARCAR DE NOVO: só devolve à fila quem o OPERADOR tirou (`selected=false`, `skipped` e o
 * motivo exato dele).
 */
export const FILA_REMARCAR_SQL =
  "update prospecting_candidates set selected=true,status='queued',error=null,updated_at=now() where organization_id=$1 and campaign_id=$2 and id=any($3::uuid[]) and status='skipped' and selected=false and error=$4 and ($5::boolean or conversation_id is not null) returning id";

export async function selecionarNaFila(
  pool: pg.Pool,
  org: string,
  campaignId: string,
  candidateIds: string[],
  selected: boolean,
) {
  return withProspectingLock(pool, org, async (db) => {
    const c = (
      await db.query<{ status: string; config: Record<string, unknown> | null }>(
        "select status, config from prospecting_campaigns where organization_id=$1 and id=$2",
        [org, campaignId],
      )
    ).rows[0];
    if (!c) throw new ProspectingError("Campaign not found.", 404);
    // Pausada: o envio só roda em `running`, então ninguém está no meio de uma abordagem.
    if (c.status !== "paused" || !c.config)
      throw new ProspectingError("Pause the campaign before changing who's in the queue.", 409);
    const soNoEnvio = c.config.funnel_entry === "on_send";
    const { rows } = selected
      ? await db.query<{ id: string }>(FILA_REMARCAR_SQL, [
          org,
          campaignId,
          candidateIds,
          RAZAO_NAO_SELECIONADA,
          soNoEnvio,
        ])
      : await db.query<{ id: string }>(FILA_DESMARCAR_SQL, [
          org,
          campaignId,
          candidateIds,
          RAZAO_NAO_SELECIONADA,
        ]);
    return { selected, changed_ids: rows.map((r) => r.id) };
  });
}

/**
 * EXCLUIR AS DESMARCADAS: apaga a LINHA DA BUSCA de quem o operador tirou, para a lista não
 * crescer com quem ele nunca vai abordar.
 */
export const DESCARTAR_DESMARCADAS_SQL =
  "delete from prospecting_candidates where organization_id=$1 and campaign_id=$2 and selected=false and (status='new' or (status='skipped' and error=$3)) and contact_id is null and lead_id is null and conversation_id is null and suppression_salt is null returning id";

export async function descartarDesmarcadas(pool: pg.Pool, org: string, campaignId: string) {
  return withProspectingLock(pool, org, async (db) => {
    const c = (
      await db.query<{ status: string }>(
        "select status from prospecting_campaigns where organization_id=$1 and id=$2",
        [org, campaignId],
      )
    ).rows[0];
    if (!c) throw new ProspectingError("Campaign not found.", 404);
    if (c.status !== "draft" && c.status !== "paused")
      throw new ProspectingError("Pause the campaign before deleting the unchecked ones.", 409);
    const { rows } = await db.query<{ id: string }>(DESCARTAR_DESMARCADAS_SQL, [
      org,
      campaignId,
      RAZAO_NAO_SELECIONADA,
    ]);
    return { discarded: rows.length };
  });
}

/**
 * O ajuste do ritmo é UM `update`, e as três guardas moram na própria cláusula
 * `where`, não só no `if` que vem antes dela:
 */
export const AJUSTE_DE_RITMO_SQL =
  "update prospecting_campaigns set config = config || jsonb_build_object('daily_limit', $3::int, 'interval_minutes', $4::int), next_send_at = least(next_send_at, now()), updated_at = now() where organization_id = $1 and id = $2 and status = 'paused' and config is not null returning id";

/** Troca o limite por dia e o intervalo de uma campanha PAUSADA. */
export async function adjustPace(pool: pg.Pool, org: string, id: string, pace: CampaignPace) {
  return withProspectingLock(pool, org, async (db) => {
    const c = (
      await db.query<{ status: string; config: Record<string, unknown> | null }>(
        "select status, config from prospecting_campaigns where organization_id=$1 and id=$2",
        [org, id],
      )
    ).rows[0];
    if (!c) throw new ProspectingError("Campaign not found.", 404);
    if (c.status !== "paused" || !c.config)
      throw new ProspectingError("Pause the campaign before adjusting the pace.", 409);
    const changed = await db.query(AJUSTE_DE_RITMO_SQL, [
      org,
      id,
      pace.daily_limit,
      pace.interval_minutes,
    ]);
    // Alguém retomou entre o select e o update: o `where` recusou, e é isso que vale.
    if (!changed.rows.length)
      throw new ProspectingError("Pause the campaign before adjusting the pace.", 409);
    return {
      previous: {
        daily_limit: c.config.daily_limit ?? null,
        interval_minutes: c.config.interval_minutes ?? null,
      },
      next: { daily_limit: pace.daily_limit, interval_minutes: pace.interval_minutes },
    };
  });
}

/**
 * Troca as etiquetas de contato de uma campanha PAUSADA (spec 27). A nova lista vale para os
 * próximos envios:
 */
export const AJUSTE_DE_ETIQUETAS_SQL =
  "update prospecting_campaigns set config = config || jsonb_build_object('contact_tags', $3::jsonb), updated_at = now() where organization_id = $1 and id = $2 and status = 'paused' and config is not null returning id";

/** Devolve a lista anterior (cruda, como `adjustPace` faz com o ritmo) e a nova para a auditoria. */
export async function adjustTags(pool: pg.Pool, org: string, id: string, etiquetas: string[]) {
  return withProspectingLock(pool, org, async (db) => {
    const c = (
      await db.query<{ status: string; config: Record<string, unknown> | null }>(
        "select status, config from prospecting_campaigns where organization_id=$1 and id=$2",
        [org, id],
      )
    ).rows[0];
    if (!c) throw new ProspectingError("Campaign not found.", 404);
    if (c.status !== "paused" || !c.config)
      throw new ProspectingError("Pause the campaign before adjusting the tags.", 409);
    const changed = await db.query(AJUSTE_DE_ETIQUETAS_SQL, [
      org,
      id,
      JSON.stringify(etiquetas),
    ]);
    // Alguém retomou entre o select e o update: o `where` recusou, e é isso que vale.
    if (!changed.rows.length)
      throw new ProspectingError("Pause the campaign before adjusting the tags.", 409);
    return {
      previous: { contact_tags: c.config.contact_tags ?? null },
      next: { contact_tags: etiquetas },
    };
  });
}

/** Troca a INSTRUÇÃO, os CRITÉRIOS e as OFERTAS de uma campanha PAUSADA (#4570). */
export const EDICAO_DO_BRIEFING_SQL =
  "update prospecting_campaigns set config = config || jsonb_build_object('instruction', $3::text, 'qualification', $4::text, 'ofertas', $5::jsonb, 'briefing_editado_em', $6::text), updated_at = now() where organization_id = $1 and id = $2 and status = 'paused' and config is not null returning id";

/** Passo 1: o texto anterior fica com quem já foi abordado. `jsonb_strip_nulls`: chave ausente na config antiga não vira `null` no congelado. */
export const CONGELA_BRIEFING_DOS_ABORDADOS_SQL =
  "update prospecting_candidates set data = data || jsonb_build_object('briefing', jsonb_strip_nulls($3::jsonb)), updated_at = now() where organization_id = $1 and campaign_id = $2 and status in ('sending','sent') and not (data ? 'briefing')";

/** Passo 2: a prévia escrita com o texto velho não sai para quem ainda está na fila. */
export const DESCARTA_PREVIAS_DA_FILA_SQL =
  "update prospecting_candidates set data = data - 'previa', updated_at = now() where organization_id = $1 and campaign_id = $2 and status in ('new','queued') and data ? 'previa'";

export const MENSAGEM_DE_CAMPANHA_PAUSADA_PARA_EDITAR =
  "Pause the campaign before editing the instruction and criteria.";

export async function editBriefing(
  pool: pg.Pool,
  org: string,
  id: string,
  briefing: CampaignBriefing,
) {
  return withProspectingLock(pool, org, async (db) => {
    const c = (
      await db.query<{ status: string; config: Record<string, unknown> | null }>(
        "select status, config from prospecting_campaigns where organization_id=$1 and id=$2",
        [org, id],
      )
    ).rows[0];
    if (!c) throw new ProspectingError("Campaign not found.", 404);
    if (c.status !== "paused" || !c.config)
      throw new ProspectingError(MENSAGEM_DE_CAMPANHA_PAUSADA_PARA_EDITAR, 409);
    const anterior = {
      instruction: c.config.instruction ?? null,
      qualification: c.config.qualification ?? null,
      ofertas: c.config.ofertas ?? null,
    };
    await db.query("begin");
    try {
      const changed = await db.query(EDICAO_DO_BRIEFING_SQL, [
        org,
        id,
        briefing.instruction,
        briefing.qualification,
        JSON.stringify(briefing.ofertas),
        new Date().toISOString(),
      ]);
      // Alguém retomou entre o select e o update: o `where` recusou, e é isso que vale.
      if (!changed.rows.length)
        throw new ProspectingError(MENSAGEM_DE_CAMPANHA_PAUSADA_PARA_EDITAR, 409);
      await db.query(CONGELA_BRIEFING_DOS_ABORDADOS_SQL, [org, id, JSON.stringify(anterior)]);
      await db.query(DESCARTA_PREVIAS_DA_FILA_SQL, [org, id]);
      await db.query("commit");
    } catch (error) {
      await db.query("rollback");
      throw error;
    }
    return {
      previous: anterior,
      next: {
        instruction: briefing.instruction,
        qualification: briefing.qualification,
        ofertas: briefing.ofertas,
      },
    };
  });
}

/** ARQUIVAR UMA CAMPANHA (#4359) — some da lista, NADA é apagado. */
export const ARQUIVAR_CAMPANHA_SQL =
  "update prospecting_campaigns set config = coalesce(config, '{}'::jsonb) || jsonb_build_object('arquivada_em', $3::text), status = case when status='running' then 'paused' else status end, updated_at=now() where organization_id=$1 and id=$2 and coalesce(config->>'arquivada_em','') = '' returning id,status";

/**
 * DESARQUIVAR (#4359): tira o marcador e a campanha volta para a lista — PAUSADA,
 * como estava quando foi arquivada. Retomar é outro clique, de propósito:
 */
// O `nullif` devolve `null` ao rascunho que não tinha configuração:
export const DESARQUIVAR_CAMPANHA_SQL =
  "update prospecting_campaigns set config = nullif(coalesce(config, '{}'::jsonb) - 'arquivada_em', '{}'::jsonb), updated_at=now() where organization_id=$1 and id=$2 and coalesce(config->>'arquivada_em','') <> '' returning id,status";

export interface ResultadoDoArquivamento {
  arquivada: boolean;
  /** A campanha já estava no estado pedido: nada foi escrito. */
  ja_estava: boolean;
  /** Estado DEPOIS do gesto. Arquivar campanha rodando devolve `paused`. */
  status: string;
  arquivada_em: string | null;
}

/** Lê o estado para o caminho idempotente — e é ele que transforma "outra organização" em 404. */
const LER_ARQUIVAMENTO_SQL =
  "select status, config->>'arquivada_em' as arquivada_em from prospecting_campaigns where organization_id=$1 and id=$2";

async function lerArquivamento(
  db: pg.PoolClient,
  org: string,
  id: string,
): Promise<{ status: string; arquivada_em: string | null }> {
  const { rows } = await db.query<{ status: string; arquivada_em: string | null }>(
    LER_ARQUIVAMENTO_SQL,
    [org, id],
  );
  // Sem linha = não é desta organização (o filtro é sempre `organization_id`): 404,
  // nunca "arquivei a campanha de outro cliente".
  if (!rows[0]) throw new ProspectingError("Campaign not found.", 404);
  return rows[0];
}

export async function arquivarCampanha(
  pool: pg.Pool,
  org: string,
  id: string,
): Promise<ResultadoDoArquivamento> {
  return withProspectingLock(pool, org, async (db) => {
    const agora = new Date().toISOString();
    const mudou = await db.query<{ status: string }>(ARQUIVAR_CAMPANHA_SQL, [org, id, agora]);
    if (mudou.rows.length)
      return { arquivada: true, ja_estava: false, status: mudou.rows[0]!.status, arquivada_em: agora };
    const atual = await lerArquivamento(db, org, id);
    return {
      arquivada: true,
      ja_estava: true,
      status: atual.status,
      arquivada_em: atual.arquivada_em,
    };
  });
}

export async function desarquivarCampanha(
  pool: pg.Pool,
  org: string,
  id: string,
): Promise<ResultadoDoArquivamento> {
  return withProspectingLock(pool, org, async (db) => {
    const mudou = await db.query<{ status: string }>(DESARQUIVAR_CAMPANHA_SQL, [org, id]);
    if (mudou.rows.length)
      return {
        arquivada: false,
        ja_estava: false,
        status: mudou.rows[0]!.status,
        arquivada_em: null,
      };
    const atual = await lerArquivamento(db, org, id);
    return {
      arquivada: false,
      ja_estava: true,
      status: atual.status,
      arquivada_em: atual.arquivada_em,
    };
  });
}
