/** FOTO SÓ PASSA PELA VISÃO QUANDO ALGUÉM DA EMPRESA VAI LER A DESCRIÇÃO. */
import type pg from "pg";

import { channelSalesEnabled } from "@/lib/conversions/venda-pelo-canal";
import { aiDispatchModeSchema } from "@/lib/schemas/settings";

/**
 * A chave em `messages.metadata`. ⚠️ O nome está no predicado do índice parcial
 * `idx_messages_derivacao_adiada` (migration 9106): renomear exige migration.
 */
export const DEFERRED_KEY = "derivacao_adiada";

/**
 * A âncora do pedido de leitura em `messages.metadata`: o dreno conta a espera
 * da mídia reaberta a partir dela.
 */
export const REQUESTED_AT_KEY = "derivacao_pedida_em";

/**
 * Chaves de `messages.metadata` que só o servidor escreve, e em que o dreno, o
 * cron e os workers confiam.
 */
export const DERIVATION_KEYS = [DEFERRED_KEY, REQUESTED_AT_KEY, "media_derived_motivo"] as const;

/** Cópia do `metadata` do cliente sem as chaves que o servidor decide. */
export function withoutDerivationKeys(metadata: Record<string, unknown> | undefined): Record<string, unknown> {
  const clean = { ...(metadata ?? {}) };
  for (const key of DERIVATION_KEYS) delete clean[key];
  return clean;
}

/**
 * A âncora só vira data (`::timestamptz`) quando o texto casa este ISO-8601 — o
 * formato que `jsonb_build_object(…, now())` grava, em qualquer fuso — e a data …
 */
export const ISO_8601_ANCHOR =
  "^(?:20[0-9]{2}-(?:(?:0[13578]|1[02])-(?:0[1-9]|[12][0-9]|3[01])|(?:0[469]|11)-(?:0[1-9]|[12][0-9]|30)" +
  "|02-(?:0[1-9]|1[0-9]|2[0-8]))|20(?:[02468][048]|[13579][26])-02-29)" +
  "T(?:[01][0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9](?:\\.[0-9]{1,6})?(?:Z|[+-](?:0[0-9]|1[0-4]):[0-5][0-9])$";

/** Diagnóstico em `metadata.media_derived_motivo`; nenhum código lê este texto. */
export const NO_READER_REASON =
  "photo stored without a description: no AI or integration of this company reads the description right now; it's made when someone appears who reads it";

/** Fotos reabertas por empresa (cron) ou por conversa (dreno) numa rodada. */
export const REOPEN_BATCH_SIZE = 100;

/** Idade máxima da foto que o CRON reabre com o knob em `defer`. */
export const CRON_WINDOW_DAYS = 7;

/**
 * `MEDIA_VISION_WITHOUT_READER`: o padrão é `defer` (a trava ligada). Só
 * `always`, a válvula do operador, a desliga e descreve toda foto.
 */
export function isDeferWithoutReaderEnabled(value: string): boolean {
  return value.trim().toLowerCase() !== "always";
}

/**
 * Cada arquivo que contém `media_derived_text`, e o componente do predicado de
 * `haLeitorDaDescricao` que cobre a leitura dele.
 */
export const DESCRIPTION_READERS: Record<string, string> = {
  "lib/agent-engine/agent/contexto-do-atendimento.ts": "agent that sees images",
  "lib/agent-engine/agent/conversa-do-caso/leitura.ts": "agent that sees images | case open with no agent live",
  "lib/agent-engine/agent/inbound-turn.ts": "agent that sees images",
  "lib/agent-engine/agent/palavra-chave-do-gatilho.ts": "agent that sees images",
  "lib/agent-engine/agent/resolve-turn-agent.ts": "agent that sees images",
  "lib/agent-engine/edge/crm/get-lead-context.ts": "agent that sees images | enrollment without an agent",
  "lib/agent-engine/edge/crm/send-message.ts": "agent that sees images (only cites the column)",
  "lib/ai/voice/texto-falavel.ts": "agent that sees images (only cites the column)",
  "workers/ai-sentiment-worker.pedidos.ts": "agent that sees images",
  "lib/followup/atendimento.ts": "agent that sees images | enrollment without an agent",
  "lib/mcp/conferencia-de-campos.ts": "agent that sees images | live token",
  "lib/mcp/media-derived-read.ts": "live token (only with the messages:derived:read scope)",
  "lib/mcp/tools/propostas.ts": "agent that sees images | live token",
  "app/api/v1/messages/_handler.ts": "live token | human: audio only",
  "lib/conversions/valor-da-conversa.ts": "ad connection | sale through the channel",
  "components/inbox/media/MediaRenderer.tsx": "human: audio only",
  "lib/lgpd/export-collector.ts": "minimização",
  "lib/lgpd/pdf-renderer.tsx": "minimização",
  "app/api/v1/lgpd/requests/[id]/preview/route.ts": "minimização",
  "lib/lgpd/cascata.ts": "only zeroes",
  "lib/conversations/exporta-pdf.ts": "out: owner's decision",
  "workers/media-derive-worker.ts": "escritor",
  "lib/messaging/media/escada-de-transcricao.ts": "writer (audio)",
  "lib/api/handlers/types.ts": "tipo",
  "lib/types/messaging.ts": "tipo",
  "lib/messaging/media/leitura-adiada.ts": "this map",
  // A máscara do texto retido (#4500): lê a coluna só para saber se HÁ texto a
  // esconder e devolve `null` no lugar.
  "lib/messaging/texto-retido.ts": "only masks",
};

/** A empresa tem quem QUEIRA a descrição de uma foto? */
export async function hasDescriptionReader(
  db: Pick<pg.Pool, "query">,
  organizationId: string,
): Promise<boolean> {
  const { rows } = await db.query<{ settings: unknown; tem_leitor: boolean }>(
    `select o.settings, (
       exists(select 1 from ai_agents a
               where a.organization_id = o.id and a.archived_at is null
                 and coalesce((select v.image_vision_enabled from ai_agent_versions v
                                where v.organization_id = a.organization_id and v.agent_id = a.id
                                  and (v.id = a.published_version_id
                                       or (a.published_version_id is null and v.status = 'draft'))
                                order by v.version_number desc limit 1), true))
       or exists(select 1 from agent_cases c where c.organization_id = o.id
                   and c.status in ('awaiting_human','awaiting_lead')
                   and not exists(select 1 from ai_agents a
                                   where a.organization_id = c.organization_id and a.id = c.agent_id
                                     and a.archived_at is null and a.paused_at is null
                                     and a.published_version_id is not null))
       or exists(select 1 from api_tokens t where t.organization_id = o.id and t.revoked_at is null
                   and (t.expires_at is null or t.expires_at > now()))
       or exists(select 1 from ad_platform_connections x where x.organization_id = o.id)
       or exists(select 1 from followup_enrollments e where e.organization_id = o.id
                   and e.status in ('active','waiting_reply') and e.agent_id is null)
     ) as tem_leitor
     from organizations o where o.id = $1`,
    [organizationId],
  );
  const row = rows[0];
  if (row === undefined) return true;
  const settings = (row.settings ?? {}) as { ai_dispatch_mode?: unknown };
  return (
    row.tem_leitor ||
    aiDispatchModeSchema.parse(settings.ai_dispatch_mode) === "external" ||
    channelSalesEnabled(row.settings)
  );
}

/**
 * Reabre fotos adiadas (as mais novas primeiro) e pede a descrição pelo MESMO
 * evento do persist (`media.derive_requested`), num comando só.
 */
export async function reopenDeferredRead(
  db: Pick<pg.Pool, "query">,
  organizationId: string,
  target: { conversationId?: string; limite: number; maxIdadeDias?: number },
): Promise<number> {
  const { rows } = await db.query(
    `with alvo as (
       select id from messages
        where organization_id = $1 and metadata ? 'derivacao_adiada' and media_storage_path is not null
          and ($2::uuid is null or conversation_id = $2::uuid)
          and ($4::int is null or created_at > now() - make_interval(days => $4::int))
        order by created_at desc
        limit $3
     ), reabertas as (
       update messages m
          set media_derived_status = null,
              metadata = (m.metadata - 'derivacao_adiada' - 'media_derived_motivo')
                         || jsonb_build_object('derivacao_pedida_em', now())
         from alvo
        where m.id = alvo.id and m.organization_id = $1 and m.metadata ? 'derivacao_adiada'
       returning m.id
     )
     select public.emit_event('media.derive_requested', 'message', r.id,
                              jsonb_build_object('message_id', r.id),
                              jsonb_build_object('source', 'leitura_adiada'), $1)
       from reabertas r`,
    [organizationId, target.conversationId ?? null, target.limite, target.maxIdadeDias ?? null],
  );
  return rows.length;
}

/**
 * Empresas OPERANTES com foto adiada reabrível — a varredura do cron, servida
 * pelo índice parcial (vazio na maioria das instalações).
 */
export async function organizationsWithDeferredReads(db: Pick<pg.Pool, "query">): Promise<string[]> {
  const { rows } = await db.query<{ id: string }>(
    `select d.id from (
       select distinct organization_id as id from messages
        where metadata ? 'derivacao_adiada' and media_storage_path is not null
     ) d
     where public.fn_org_operante(d.id)`,
  );
  return rows.map((r) => r.id);
}
