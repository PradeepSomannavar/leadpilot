import type pg from "pg";
import { ZodError } from "zod";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createContactHandler } from "@/app/api/v1/contacts/_handler";
import { createLeadHandler } from "@/app/api/v1/leads/_handler";
import { loadActiveRouter } from "@/lib/agent-engine/agent/router-config";
import { loadPublishedAgentConfig } from "@/lib/agent-engine/agent/agent-config";
import { createLeadSchema } from "@/lib/schemas/leads";
import { logger } from "@/lib/logger";
import { beginServiceAtOrigin } from "@/lib/customer-service/origem";
import { capabilitiesOf } from "@/lib/channels/capabilities";
import type { ChannelProvider } from "@/lib/channels/types";
import { canonicalPhoneBR, phoneLookupVariants } from "@/lib/channels/phone-variants";
import { decryptWebhookSecret, encryptWebhookSecret } from "@/lib/webhooks/secrets";
import {
  campaignConfigSchema,
  normalizeProspect,
  UNSELECTED_REASON,
  selectedOutreachReason,
  type CampaignConfig,
  type CampaignBriefing,
  type CampaignPace,
  type SearchInput,
  type SpreadsheetSearch,
  type Prospect,
} from "./schema";
import { ChannelReconnectingError, ProspectingError } from "./provider";
import { archivedAt, withoutArchiveMarker } from "./arquivamento";
import type {
  ReadWithReasons,
  ExcludedRow,
  ExclusionReason,
  ImportPreview,
} from "./importacao-previa";
import { buildPreview, countReasons, emptySummary } from "./importacao-previa";
import { audit } from "@/lib/audit";
import { pureVerdict } from "./site-classify";
import { candidateLinks } from "./links-do-candidato";
import { applyLinks } from "@/lib/leads/links-de-contato";
import { newContactSegment } from "@/lib/contacts/diagnostico-do-contato";
import { defsDoPadraoDaOrg } from "@/lib/leads/padrao-do-campo";
import { prospectingRequest } from "./pedido-da-prospeccao";
import { noWhatsappReason } from "./whatsapp";
import { organizationLanguage } from "./idioma";
import { isMediaPathInOrganization } from "@/lib/messaging/media/upload-validation";
import {
  optOutWord,
  optOutTextProblemInLanguage,
  MAX_OPT_OUT_TEXT_LENGTH,
} from "./rodape-de-saida";
import {
  organizationProvider,
  providerRequiresOrganizationCredential,
  validateOrganizationCredential,
} from "./provedor";

export interface Campaign {
  id: string;
  organization_id: string;
  name: string;
  search: SearchInput | SpreadsheetSearch;
  config: CampaignConfig | null;
  status: string;
  search_status: string;
  run_id: string | null;
  dataset_id: string | null;
  next_send_at: Date;
  created_at: Date;
  error: string | null;
  channel_session_id: string | null;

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
  let errorInTransaction: Error | undefined;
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
    errorInTransaction = err instanceof Error ? err : new Error(String(err));
    throw err;
  } finally {
    let errorInUnlock: Error | undefined;
    try {
      if (locked)
        await db.query("select pg_advisory_unlock(hashtextextended($1,0))", [`prospecting:${org}`]);
    } catch (unlockErr) {
      errorInUnlock = unlockErr instanceof Error ? unlockErr : new Error(String(unlockErr));
    }
    db.release(errorInTransaction ?? errorInUnlock);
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
  await validateOrganizationCredential(pool, org, key);
  // #2942: `local-http` has NO organization secret — the engine URL
  // comes from the INSTALLATION (`PROSPECTING_LOCAL_HTTP_URL`).
  if (!(await providerRequiresOrganizationCredential(pool, org))) return;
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
    const providerLocal = await organizationProvider(db, org);
    // A credential is required only for providers with an ORGANIZATION secret:
    const key = (await providerRequiresOrganizationCredential(db, org))
      ? await credential(db, admin, org)
      : "";
    const { rows } = await db.query<Campaign>(
      "insert into prospecting_campaigns(organization_id,request_id,name,search) values($1,$2,$3,$4) returning *",
      [org, requestId, search.name, search],
    );
    const campaign = rows[0]!;
    try {
      const run = await providerLocal.startSearch(key, search, {
        idioma: await organizationLanguage(db, org),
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
export async function saveCandidates(
  db: pg.PoolClient,
  org: string,
  campaignId: string,
  prospects: Prospect[],
): Promise<{ inseridos: number; classesPuras: Record<string, number> }> {
  let insertedItems = 0;
  const pureClasses: Record<string, number> = {};
  const nowIso = new Date().toISOString();
  for (const p of prospects) {
    const pure = pureVerdict(p.website, nowIso);
    const data = pure ? { ...p, site: pure } : p;
    const result = await db.query(
      "insert into prospecting_candidates(organization_id,campaign_id,place_id,phone,data) values($1,$2,$3,$4,$5) on conflict do nothing",
      [org, campaignId, p.key, p.phone, data],
    );
    const saved = result.rowCount ?? 0;
    insertedItems += saved;
    if (saved > 0 && pure) {
      pureClasses[pure.classe] = (pureClasses[pure.classe] ?? 0) + 1;
    }
  }
  return { inseridos: insertedItems, classesPuras: pureClasses };
}
export async function synchronizeSearch(db: pg.PoolClient, admin: SupabaseClient, c: Campaign) {
  if (!c.run_id) return;
  if ("origem" in c.search) return;
  const providerLocal2 = await organizationProvider(db, c.organization_id);
  // As in `createSearch`: only providers with an ORGANIZATION secret look up the
  // credential here (#2942, `local-http` reads the installation URL).
  const key = (await providerRequiresOrganizationCredential(db, c.organization_id))
    ? await credential(db, admin, c.organization_id)
    : "";
  const run = await providerLocal2.readSearch(key, c.run_id);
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
  const items = await providerLocal2.readResults(key, dataset, c.search.limit);
  let invalidItems = 0;
  const validItems: Prospect[] = [];
  for (const item of items) {
    const p = normalizeProspect(item);
    if (!p) invalidItems++;
    else validItems.push(p);
  }
  let inserted = 0;
  let pureClassesLocal: Record<string, number> = {};
  await db.query("begin");
  try {
    ({ inseridos: inserted, classesPuras: pureClassesLocal } = await saveCandidates(
      db,
      c.organization_id,
      c.id,
      validItems,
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
        duplicados: items.length - invalidItems - inserted,
        invalidos: invalidItems,
        classes_puras: pureClassesLocal,
      },
      requestId: `prospecting:search:${c.id}`,
    });
  }
}
export type ImportFields = Omit<SpreadsheetSearch, "origem">;

export interface ImportResult {
  campaign: Campaign;
  inseridos: number;
  ja_na_base: number;
  classesPuras: Record<string, number>;
  repetida: boolean;
  fora: ExcludedRow[];
  resumo: Record<ExclusionReason, number>;
  total_linhas: number;
}

type Query = {
  query<R extends pg.QueryResultRow = pg.QueryResultRow>(
    sql: string,
    params?: unknown[],
  ): Promise<pg.QueryResult<R>>;
};

async function phonesThatAreContact(
  db: Query,
  org: string,
  phones: string[],
): Promise<Set<string>> {
  const variants = [...new Set(phones.flatMap((p) => phoneLookupVariants(p)))];
  if (variants.length === 0) return new Set();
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
    [org, variants],
  );
  const knownLocal = new Set(rows.map((r) => r.phone));
  return new Set(phones.filter((p) => phoneLookupVariants(p).some((v) => knownLocal.has(v))));
}

async function phonesSuppressedItems(
  db: Query,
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

export async function spreadsheetPreview(
  db: Query,
  org: string,
  spreadsheet: ReadWithReasons,
): Promise<ImportPreview> {
  const phones = spreadsheet.candidatos.map((c) => c.prospect.phone);
  const [contacts, suppressedItems] = await Promise.all([
    phonesThatAreContact(db, org, phones),
    phonesSuppressedItems(db, org, phones),
  ]);
  return buildPreview(spreadsheet, { contatos: contacts, suprimidos: suppressedItems });
}

export async function importSpreadsheet(
  pool: pg.Pool,
  org: string,
  requestId: string,
  fields: ImportFields,
  spreadsheetLocal: ReadWithReasons,
): Promise<ImportResult> {
  return withProspectingLock(pool, org, async (db) => {
    const prior = await db.query<Campaign & { result_count: number | null; skipped_count: number | null }>(
      "select * from prospecting_campaigns where organization_id=$1 and request_id=$2",
      [org, requestId],
    );
    const existingLocal = prior.rows[0];
    if (existingLocal) {
      return {
        campaign: existingLocal,
        inseridos: existingLocal.result_count ?? 0,
        ja_na_base: existingLocal.skipped_count ?? 0,
        classesPuras: {},
        repetida: true,
        fora: [],
        resumo: emptySummary(),
        total_linhas: (existingLocal.result_count ?? 0) + (existingLocal.skipped_count ?? 0),
      };
    }
    const preview = await spreadsheetPreview(db, org, spreadsheetLocal);
    const search: SpreadsheetSearch = { origem: "importacao", ...fields };
    await db.query("begin");
    try {
      const { rows } = await db.query<Campaign>(
        "insert into prospecting_campaigns(organization_id,request_id,name,search,search_status) values($1,$2,$3,$4,'succeeded') returning *",
        [org, requestId, fields.name, search],
      );
      const campaign = rows[0]!;
      const { inseridos: insertedItemsLocal, classesPuras: pureClassesLocal2 } = await saveCandidates(
        db,
        org,
        campaign.id,
        preview.entram.map((c) => c.prospect),
      );
      const outsideOfBase = preview.total_linhas - insertedItemsLocal;
      await db.query(
        "update prospecting_campaigns set result_count=$3,skipped_count=$4,updated_at=now() where organization_id=$1 and id=$2",
        [org, campaign.id, insertedItemsLocal, outsideOfBase],
      );
      await db.query("commit");
      return {
        campaign,
        inseridos: insertedItemsLocal,
        ja_na_base: outsideOfBase,
        classesPuras: pureClassesLocal2,
        repetida: false,
        fora: preview.fora,
        resumo: countReasons(preview.fora),
        total_linhas: preview.total_linhas,
      };
    } catch (error) {
      await db.query("rollback");
      throw error;
    }
  });
}
function channelReconnecting(status: string): boolean {
  return status === "STARTING" || status === "STOPPED";
}

export const MSG_CHANNEL_RECONNECTING =
  "The outgoing connection is reconnecting. Try again in a moment.";

export const MSG_CHANNEL_DISCONNECTED =
  "The outgoing connection is disconnected and needs to be reconnected before the campaign continues.";

export type PublishedAgentGap = { causa: "ferramenta" | "funil"; frase: string };

export const MOVE_DEAL_TOOL = "crm_move_lead_stage";

export function publishedAgentGaps(
  agent: { tool_ids?: string[] | null; pipeline_ids?: string[] | null },
  pipeline: { id: string; name: string | null },
): PublishedAgentGap[] {
  const absences: PublishedAgentGap[] = [];
  if (!agent.tool_ids?.includes(MOVE_DEAL_TOOL))
    absences.push({
      causa: "ferramenta",
      frase:
        'The published agent can\'t move opportunities between stages. Turn on "Move opportunity between stages" in the agent\'s "Organizes the system" tab.',
    });
  if (!agent.pipeline_ids?.includes(pipeline.id))
    absences.push({
      causa: "funil",
      frase: pipeline.name
        ? `The published agent doesn't have access to the pipeline "${pipeline.name}". Check that pipeline in "Organizes the system" › "Which deals it can work on".`
        : 'The published agent doesn\'t have access to this campaign\'s pipeline. Check that pipeline in "Organizes the system" › "Which deals it can work on".',
    });
  return absences;
}

export const PUBLISHED_VERSION_CLOSING =
  "The campaign uses the agent's published version: the adjustment only applies after publishing.";

export function incompleteAgentMessage(
  absencesLocal: readonly PublishedAgentGap[],
): string {
  return [...absencesLocal.map((f) => f.frase), PUBLISHED_VERSION_CLOSING].join(" ");
}

async function validateTextOfOutputInLanguage(
  db: pg.PoolClient,
  org: string,
  text: string | undefined,
): Promise<void> {
  const own = (text ?? "").trim();
  if (own === "") return;
  const language = await organizationLanguage(db, org);
  const problem = optOutTextProblemInLanguage(own, language);
  if (problem === null) return;
  if (problem === "sem_palavra")
    throw new ProspectingError(
      `The stop option's text must contain "${optOutWord(language)}", the word the person replies with to opt out on this installation.`,
      422,
      "campanha",
    );
  throw new ProspectingError(
    problem === "longo"
      ? `The stop option's text has up to ${MAX_OPT_OUT_TEXT_LENGTH} characters.`
      : "The stop option's text can't have a link.",
    422,
    "campanha",
  );
}

export async function validateConfig(db: pg.PoolClient, org: string, input: CampaignConfig) {
  const config = campaignConfigSchema.parse(input);
  await validateTextOfOutputInLanguage(db, org, config.texto_da_saida);
  const media = config.midia_da_abordagem;
  if (media && !isMediaPathInOrganization(media.storage_path, org))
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
  const pipelineOfCampaign = agent.pipeline_ids?.includes(config.pipeline_id)
    ? null
    : ((
        await db.query<{ name: string }>(
          "select name from crm_pipelines where organization_id=$1 and id=$2",
          [org, config.pipeline_id],
        )
      ).rows[0] ?? null);
  const absencesLocal2 = publishedAgentGaps(agent, {
    id: config.pipeline_id,
    name: pipelineOfCampaign?.name ?? null,
  });
  if (absencesLocal2.length)
    throw new ProspectingError(
      incompleteAgentMessage(absencesLocal2),
      422,
      "campanha",
      "prospecting_agent_incompleto",
      {
        agent_id: config.agent_id,
        pipeline_id: config.pipeline_id,
        faltando: absencesLocal2.map((f) => f.causa),
      },
    );
  const channel = (
    await db.query<{ provider: ChannelProvider; status: string }>(
      "select provider,status from channel_sessions where organization_id=$1 and id=$2 and archived_at is null",
      [org, config.channel_session_id],
    )
  ).rows[0];
  if (!channel)
    throw new ProspectingError(
      "The chosen connection doesn't exist in this organization or was archived. Choose an active connection for this campaign.",
    );
  if (!capabilitiesOf(channel.provider).freeformOutsideWindow)
    throw new ProspectingError(
      "This connection requires an approved template and isn't part of this campaign yet. Choose a connection that allows starting text conversations.",
    );
  if (channelReconnecting(channel.status))
    throw new ChannelReconnectingError(MSG_CHANNEL_RECONNECTING);
  if (channel.status !== "WORKING")
    throw new ProspectingError(MSG_CHANNEL_DISCONNECTED);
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
export async function triageCandidate(
  db: pg.PoolClient,
  org: string,
  campaignId: string,
  p: Candidate,
): Promise<{ motivo: string } | { contatoDaCampanha: string | null }> {
  if (!p.phone) return { motivo: "No valid Brazilian phone number." };
  const withoutWhatsapp = noWhatsappReason(p.data);
  if (withoutWhatsapp) return { motivo: withoutWhatsapp };
  let known = await db.query(
    "select id from contacts where organization_id=$1 and phone_number=any($2::text[])",
    [org, phoneLookupVariants(p.phone)],
  );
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
  if (contactId && known.rows.some((r: { id: string }) => r.id !== contactId))
    return { motivo: "Contact already exists in the CRM; conversation kept." };
  return { contatoDaCampanha: contactId };
}

export async function tagWithCampaignTags(
  admin: SupabaseClient,
  org: string,
  campaignId: string,
  contactLocal: string,
  tagsLocal: readonly string[],
): Promise<void> {
  try {
    const { data, error } = await admin.rpc("fn_contato_adicionar_etiquetas", {
      p_org: org,
      p_contato: contactLocal,
      p_etiquetas: [...tagsLocal],
    });
    if (error) throw new Error(error.message);
    const returnValue = (data ?? {}) as { tags?: unknown; adicionadas?: unknown };
    const addedItems = Array.isArray(returnValue.adicionadas) ? returnValue.adicionadas.map(String) : [];
    if (!addedItems.length) return;
    const tags = Array.isArray(returnValue.tags) ? returnValue.tags.map(String) : [];
    const { error: errorOfEvent } = await admin.rpc("emit_event", {
      p_event_type: "contact.tag_added",
      p_entity_kind: "contact",
      p_entity_id: contactLocal,
      p_payload: { added_tags: addedItems, tags, service_origin: null },
      p_metadata: { caused_by_rule: null, campaign_id: campaignId },
      p_organization_id: org,
    });
    if (errorOfEvent) throw new Error(errorOfEvent.message);
  } catch (errorLocal) {
    logger.warn("etiquetas da campanha não gravadas no contato — a abordagem segue", {
      organization_id: org,
      campaign_id: campaignId,
      contact_id: contactLocal,
      erro: errorLocal instanceof Error ? errorLocal.message : String(errorLocal),
    });
  }
}

async function fieldsOfContactNew(
  admin: SupabaseClient,
  org: string,
  p: Candidate,
): Promise<Record<string, unknown> | undefined> {
  try {
    const keysOfOrganization = p.data.category?.trim()
      ? (await defsDoPadraoDaOrg(admin, org, "contato")).map((def) => def.key)
      : [];
    const fieldsLocal = {
      ...applyLinks({}, candidateLinks(p.data)),
      ...newContactSegment(p.data.category, keysOfOrganization),
    };
    return Object.keys(fieldsLocal).length > 0 ? fieldsLocal : undefined;
  } catch (error) {
    logger.warn("[prospecting] mapeador de links falhou; o contato nasce sem links", {
      candidate_id: p.id,
      error: error instanceof Error ? error.message : String(error),
    });
    return undefined;
  }
}

export async function createCandidateFootprint(
  db: pg.PoolClient,
  admin: SupabaseClient,
  org: string,
  c: Pick<Campaign, "id" | "name">,
  config: CampaignConfig,
  p: Candidate,
  contactOfCampaign: string | null,
): Promise<Candidate> {
  if (!p.phone) throw new ProspectingError("No valid Brazilian phone number.", 422, "candidato");
  const ctx = {
    organization_id: org,
    actor: { type: "webhook_source" as const, id: c.id },
    requestId: prospectingRequest(c.id),
  };
  const dealBase = createLeadSchema.parse({
    pipeline_id: config.pipeline_id,
    stage_id: config.stage_id,
    title: p.data.name,
    owner_agent_id: config.agent_id,
    source: "prospecting",
    tags: [...(config.contact_tags ?? [])],
    description: `Campaign: ${c.name}
Qualification: ${config.qualification}`.slice(0, 2000),
  });
  let contactId = contactOfCampaign ?? p.contact_id;
  if (!contactId) {
    const linksOfNew = await fieldsOfContactNew(admin, org, p);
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
        ...(linksOfNew ? { custom_fields: linksOfNew } : {}),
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
  if (config.contact_tags?.length)
    await tagWithCampaignTags(admin, org, c.id, contactId, config.contact_tags);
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
      ...dealBase,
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

export async function prepareCandidateAtSend(
  db: pg.PoolClient,
  admin: SupabaseClient,
  c: Pick<Campaign, "id" | "name" | "organization_id">,
  config: CampaignConfig,
  p: Candidate,
): Promise<Candidate | null> {
  const org = c.organization_id;
  const triage = await triageCandidate(db, org, c.id, p);
  if ("motivo" in triage) {
    await db.query(
      "update prospecting_candidates set status='skipped',error=$3,updated_at=now() where organization_id=$1 and id=$2 and status='queued'",
      [org, p.id, triage.motivo],
    );
    return null;
  }
  try {
    return await createCandidateFootprint(db, admin, org, c, config, p, triage.contatoDaCampanha);
  } catch (error) {
    if (error instanceof ZodError) {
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
    const detail = error instanceof Error ? error.message.slice(0, 300) : "";
    await db.query(
      "update prospecting_candidates set status='failed',error=$3,updated_at=now() where organization_id=$1 and id=$2 and status='queued'",
      [org, p.id, `Couldn't put this company in the pipeline.${detail ? ` ${detail}` : ""}`],
    );
    return null;
  }
}
export async function enqueueCandidates(
  db: pg.PoolClient,
  admin: SupabaseClient,
  org: string,
  c: Pick<Campaign, "id" | "name">,
  config: CampaignConfig,
  candidates: Candidate[],
) {
  const id = c.id;
  for (const p of candidates) {
    const selectionReason = noWhatsappReason(p.data) ?? selectedOutreachReason(p.selected);
    if (selectionReason) {
      await db.query(
        "update prospecting_candidates set status='skipped',error=$3 where organization_id=$1 and id=$2",
        [org, p.id, selectionReason],
      );
      continue;
    }
    const triageLocal = await triageCandidate(db, org, id, p);
    if ("motivo" in triageLocal) {
      await db.query(
        "update prospecting_candidates set status='skipped',error=$3 where organization_id=$1 and id=$2",
        [org, p.id, triageLocal.motivo],
      );
      continue;
    }
    if (config.funnel_entry === "on_send") {
      await db.query(
        "update prospecting_candidates set status='queued',error=null,updated_at=now() where organization_id=$1 and id=$2",
        [org, p.id],
      );
      continue;
    }
    await createCandidateFootprint(db, admin, org, c, config, p, triageLocal.contatoDaCampanha);
  }
}
import { assertChannelAvailable, campaignChannel } from "./canal-da-campanha";
export { assertChannelAvailable, campaignChannel };

export async function activateCampaign(
  pool: pg.Pool,
  admin: SupabaseClient,
  org: string,
  id: string,
  input: CampaignConfig,
) {
  return withProspectingLock(pool, org, async (db) => {
    const config = await validateConfig(db, org, withoutArchiveMarker(input));
    const c = (
      await db.query<Campaign>(
        "select * from prospecting_campaigns where organization_id=$1 and id=$2",
        [org, id],
      )
    ).rows[0];
    if (!c) throw new ProspectingError("Campaign not found.", 404);
    if (archivedAt(c.config))
      throw new ProspectingError("Unarchive the campaign before starting.", 409);
    if (c.status !== "draft" || c.search_status !== "succeeded")
      throw new ProspectingError(
        "Wait for the search to finish; a campaign already started should be resumed.",
        409,
      );
    await assertChannelAvailable(db, org, id, config.channel_session_id);
    if (c.config) {
      const saves = campaignConfigSchema.safeParse(c.config);
      if (saves.success && JSON.stringify(saves.data) !== JSON.stringify(config))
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
    await enqueueCandidates(db, admin, org, c, config, candidates);
    try {
      await db.query(
        "update prospecting_campaigns set config=$3,channel_session_id=$4,status='running',next_send_at=now()+interval '1 minute',error=null,channel_down_since=null,updated_at=now() where organization_id=$1 and id=$2",
        [org, id, config, config.channel_session_id],
      );
    } catch (error) {
      if ((error as { code?: string }).code === "23505") {
        await assertChannelAvailable(db, org, id, config.channel_session_id);
      }
      throw error;
    }
    return { started: true };
  });
}

export const QUEUE_DESELECT_SQL =
  "update prospecting_candidates set selected=false,status='skipped',error=$4,updated_at=now() where organization_id=$1 and campaign_id=$2 and id=any($3::uuid[]) and status='queued' returning id";

export const QUEUE_RESELECT_SQL =
  "update prospecting_candidates set selected=true,status='queued',error=null,updated_at=now() where organization_id=$1 and campaign_id=$2 and id=any($3::uuid[]) and status='skipped' and selected=false and error=$4 and ($5::boolean or conversation_id is not null) returning id";

export async function selectInQueue(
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
    if (c.status !== "paused" || !c.config)
      throw new ProspectingError("Pause the campaign before changing who's in the queue.", 409);
    const onlyInSending = c.config.funnel_entry === "on_send";
    const { rows } = selected
      ? await db.query<{ id: string }>(QUEUE_RESELECT_SQL, [
          org,
          campaignId,
          candidateIds,
          UNSELECTED_REASON,
          onlyInSending,
        ])
      : await db.query<{ id: string }>(QUEUE_DESELECT_SQL, [
          org,
          campaignId,
          candidateIds,
          UNSELECTED_REASON,
        ]);
    return { selected, changed_ids: rows.map((r) => r.id) };
  });
}

export const DISCARD_DESELECTED_SQL =
  "delete from prospecting_candidates where organization_id=$1 and campaign_id=$2 and selected=false and (status='new' or (status='skipped' and error=$3)) and contact_id is null and lead_id is null and conversation_id is null and suppression_salt is null returning id";

export async function discardDeselected(pool: pg.Pool, org: string, campaignId: string) {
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
    const { rows } = await db.query<{ id: string }>(DISCARD_DESELECTED_SQL, [
      org,
      campaignId,
      UNSELECTED_REASON,
    ]);
    return { discarded: rows.length };
  });
}

export const ADJUST_PACE_SQL =
  "update prospecting_campaigns set config = config || jsonb_build_object('daily_limit', $3::int, 'interval_minutes', $4::int), next_send_at = least(next_send_at, now()), updated_at = now() where organization_id = $1 and id = $2 and status = 'paused' and config is not null returning id";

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
    const changed = await db.query(ADJUST_PACE_SQL, [
      org,
      id,
      pace.daily_limit,
      pace.interval_minutes,
    ]);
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

export const ADJUST_TAGS_SQL =
  "update prospecting_campaigns set config = config || jsonb_build_object('contact_tags', $3::jsonb), updated_at = now() where organization_id = $1 and id = $2 and status = 'paused' and config is not null returning id";

export async function adjustTags(pool: pg.Pool, org: string, id: string, tagsLocal2: string[]) {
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
    const changed = await db.query(ADJUST_TAGS_SQL, [
      org,
      id,
      JSON.stringify(tagsLocal2),
    ]);
    if (!changed.rows.length)
      throw new ProspectingError("Pause the campaign before adjusting the tags.", 409);
    return {
      previous: { contact_tags: c.config.contact_tags ?? null },
      next: { contact_tags: tagsLocal2 },
    };
  });
}

export const EDIT_BRIEFING_SQL =
  "update prospecting_campaigns set config = config || jsonb_build_object('instruction', $3::text, 'qualification', $4::text, 'ofertas', $5::jsonb, 'briefing_editado_em', $6::text), updated_at = now() where organization_id = $1 and id = $2 and status = 'paused' and config is not null returning id";

export const FREEZE_CONTACTED_BRIEFING_SQL =
  "update prospecting_candidates set data = data || jsonb_build_object('briefing', jsonb_strip_nulls($3::jsonb)), updated_at = now() where organization_id = $1 and campaign_id = $2 and status in ('sending','sent') and not (data ? 'briefing')";

export const DROP_QUEUED_PREVIEWS_SQL =
  "update prospecting_candidates set data = data - 'previa', updated_at = now() where organization_id = $1 and campaign_id = $2 and status in ('new','queued') and data ? 'previa'";

export const CAMPAIGN_PAUSED_FOR_EDIT_MESSAGE =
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
      throw new ProspectingError(CAMPAIGN_PAUSED_FOR_EDIT_MESSAGE, 409);
    const previousLocal = {
      instruction: c.config.instruction ?? null,
      qualification: c.config.qualification ?? null,
      ofertas: c.config.ofertas ?? null,
    };
    await db.query("begin");
    try {
      const changed = await db.query(EDIT_BRIEFING_SQL, [
        org,
        id,
        briefing.instruction,
        briefing.qualification,
        JSON.stringify(briefing.ofertas),
        new Date().toISOString(),
      ]);
      if (!changed.rows.length)
        throw new ProspectingError(CAMPAIGN_PAUSED_FOR_EDIT_MESSAGE, 409);
      await db.query(FREEZE_CONTACTED_BRIEFING_SQL, [org, id, JSON.stringify(previousLocal)]);
      await db.query(DROP_QUEUED_PREVIEWS_SQL, [org, id]);
      await db.query("commit");
    } catch (error) {
      await db.query("rollback");
      throw error;
    }
    return {
      previous: previousLocal,
      next: {
        instruction: briefing.instruction,
        qualification: briefing.qualification,
        ofertas: briefing.ofertas,
      },
    };
  });
}

export const ARCHIVE_CAMPAIGN_SQL =
  "update prospecting_campaigns set config = coalesce(config, '{}'::jsonb) || jsonb_build_object('arquivada_em', $3::text), status = case when status='running' then 'paused' else status end, updated_at=now() where organization_id=$1 and id=$2 and coalesce(config->>'arquivada_em','') = '' returning id,status";

export const UNARCHIVE_CAMPAIGN_SQL =
  "update prospecting_campaigns set config = nullif(coalesce(config, '{}'::jsonb) - 'arquivada_em', '{}'::jsonb), updated_at=now() where organization_id=$1 and id=$2 and coalesce(config->>'arquivada_em','') <> '' returning id,status";

export interface ArchivingResult {
  arquivada: boolean;
  ja_estava: boolean;
  status: string;
  arquivada_em: string | null;
}

const READ_ARCHIVAL_SQL =
  "select status, config->>'arquivada_em' as arquivada_em from prospecting_campaigns where organization_id=$1 and id=$2";

async function readArchival(
  db: pg.PoolClient,
  org: string,
  id: string,
): Promise<{ status: string; arquivada_em: string | null }> {
  const { rows } = await db.query<{ status: string; arquivada_em: string | null }>(
    READ_ARCHIVAL_SQL,
    [org, id],
  );
  if (!rows[0]) throw new ProspectingError("Campaign not found.", 404);
  return rows[0];
}

export async function archiveCampaign(
  pool: pg.Pool,
  org: string,
  id: string,
): Promise<ArchivingResult> {
  return withProspectingLock(pool, org, async (db) => {
    const now = new Date().toISOString();
    const changedLocal = await db.query<{ status: string }>(ARCHIVE_CAMPAIGN_SQL, [org, id, now]);
    if (changedLocal.rows.length)
      return { arquivada: true, ja_estava: false, status: changedLocal.rows[0]!.status, arquivada_em: now };
    const current = await readArchival(db, org, id);
    return {
      arquivada: true,
      ja_estava: true,
      status: current.status,
      arquivada_em: current.arquivada_em,
    };
  });
}

export async function unarchiveCampaign(
  pool: pg.Pool,
  org: string,
  id: string,
): Promise<ArchivingResult> {
  return withProspectingLock(pool, org, async (db) => {
    const changedLocal2 = await db.query<{ status: string }>(UNARCHIVE_CAMPAIGN_SQL, [org, id]);
    if (changedLocal2.rows.length)
      return {
        arquivada: false,
        ja_estava: false,
        status: changedLocal2.rows[0]!.status,
        arquivada_em: null,
      };
    const currentLocal = await readArchival(db, org, id);
    return {
      arquivada: false,
      ja_estava: true,
      status: currentLocal.status,
      arquivada_em: currentLocal.arquivada_em,
    };
  });
}
