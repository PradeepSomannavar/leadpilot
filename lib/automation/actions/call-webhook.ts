
/**
 * Ação `call_webhook` — POST outbound com envelope
 * {event, occurred_at, happened_at, delivery_id, data}, assinatura HMAC-sha256 opcional …
 */
import { createHash, createHmac } from "node:crypto";
import { z } from "zod";
import { registerAction } from "@/lib/automation/actions";
import type { ActionCtx, ActionResultDetail } from "@/lib/automation/types";
import { assertDestinoResolvidoSeguro } from "@/lib/automation/outbound-ip";
import { assertSafeOutboundUrl } from "@/lib/automation/outbound-url";
import { mensagemDeErro } from "@/lib/automation/actions/erro-legivel";
import { decryptWebhookSecret } from "@/lib/webhooks/secrets";
import { nomesDosAtendentesCom } from "@/lib/users/nome-do-atendente";

const TIMEOUT_MS = 10_000;
const RETRY_DELAYS_MS = [1_000, 5_000];


/**
 * Nomes dos cabeçalhos num lugar só: o receptor casa cada um por igualdade.
 * Os de #1529 nascem com nome neutro (X-Webhook-*):
 */
const CABECALHOS = {
  evento: "X-Deskcomm-Event",
  entrega: "X-Webhook-Delivery",
  tentativa: "X-Webhook-Attempt",
  carimbo: "X-Webhook-Timestamp",
  assinaturaComCarimbo: "X-Webhook-Signature",
  assinaturaLegada: "X-Deskcomm-Signature",
} as const;


/**
 * Namespace do uuid v5 da entrega. NUNCA TROCAR: ele entra no id de toda
 * entrega, e trocá-lo muda o id das entregas futuras de um evento que já saiu …
 */
const NAMESPACE_DA_ENTREGA = "ce410f0a-ca5e-4a06-89a0-bfe57222d74f";


export function uuidV5(name: string, namespace: string): string {
  const bytes = createHash("sha1")
    .update(Buffer.from(namespace.replace(/-/g, ""), "hex"))
    .update(name, "utf8")
    .digest()
    .subarray(0, 16);
  bytes.writeUInt8((bytes.readUInt8(6) & 0x0f) | 0x50, 6);
  bytes.writeUInt8((bytes.readUInt8(8) & 0x3f) | 0x80, 8);
  const hex = bytes.toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}


export type AcaoDaRegra = { type: string; config?: Record<string, unknown> };


/** Fora da impressão da lista: trocar o segredo não muda qual entrega é qual. */
const KEYS_OF_SECRET = new Set(["secret", "secret_enc"]);


/**
 * Impressão digital da lista de ações: tipo e config de cada uma, sem os
 * segredos, com as chaves da config em ordem.
 */
function impressionOfActions(actions: ReadonlyArray<AcaoDaRegra>): string {
  return JSON.stringify(
    actions.map((action) => [
      action.type,
      Object.entries(action.config ?? {})
        .filter(([keyLocal]) => !KEYS_OF_SECRET.has(keyLocal))
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
    ]),
  );
}


export function idDaEntrega(
  eventId: string,
  ruleId: string,
  indexOfAction: number,
  actionsOfRule: ReadonlyArray<AcaoDaRegra>,
): string {
  return uuidV5(`${eventId}:${ruleId}:${indexOfAction}:${impressionOfActions(actionsOfRule)}`, NAMESPACE_DA_ENTREGA);
}


/** `t=<ts>,v1=<hex HMAC-SHA256(segredo, "<ts>.<entrega>.<corpo>")>`. */
export function assinaturaComCarimbo(secretLocal: string, timestamp: number, delivery: string, bodyLocal: string): string {
  const v1 = createHmac("sha256", secretLocal).update(`${timestamp}.${delivery}.${bodyLocal}`).digest("hex");
  return `t=${timestamp},v1=${v1}`;
}


const storedResult = z.object({
  type: z.string(),
  detail: z
    .object({
      delivery_id: z.string().optional(),
      attempt: z.number().int().optional(),
      attempts: z.number().int().optional(),
    })
    .optional(),
});


export function tentativasRegistradas(runs: ReadonlyArray<{ actions_result?: unknown }>, delivery: string): number {
  let largest = 0;
  for (const run of runs) {
    if (!Array.isArray(run.actions_result)) continue;
    for (const raw of run.actions_result) {
      const read = storedResult.safeParse(raw);
      if (!read.success || read.data.type !== "call_webhook" || !read.data.detail) continue;
      const { delivery_id: ofWhichDelivery, attempt, attempts } = read.data.detail;
      if (ofWhichDelivery !== undefined && ofWhichDelivery !== delivery) continue;
      largest = Math.max(largest, attempt ?? attempts ?? 0);
    }
  }
  return largest;
}


function timeOfFact(createdAt: string | undefined): string {
  const ms = createdAt ? Date.parse(createdAt) : Number.NaN;
  return new Date(Number.isFinite(ms) ? ms : Date.now()).toISOString();
}



// Projeções públicas do envelope — NUNCA repassar a row inteira do DB (vaza
// organization_id, cpf_*, consent, source_metadata, owner_user_id etc.
const LEAD_PUBLIC_FIELDS = [
  "id",
  "title",
  "status",
  "pipeline_id",
  "stage_id",
  "value_cents",
  "currency",
  "tags",
  "custom_fields",


  "won_reason",


  "lost_reason",
  "closed_at",
  "source",
  "created_at",
] as const;

const CONTACT_PUBLIC_FIELDS = [
  "id",
  "name",
  "display_name",
  "email",
  "phone_number",
  "tags",
  "created_at",
] as const;

function projectPublicFields(
  row: unknown,
  fields: readonly string[],
): Record<string, unknown> | undefined {
  if (!row || typeof row !== "object") return undefined;
  const source = row as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const key of fields) {
    if (key in source) out[key] = source[key];
  }
  return out;
}


const IDENTITIES_OF_ASSIGNMENT = new Set([
  "from_user_id",
  "to_user_id",
  "from_agent_id",
  "to_agent_id",
]);


function payloadPublic(
  eventType: string,
  payload: Record<string, unknown>,
): Record<string, unknown> {
  if (eventType !== "lead.assigned") return payload;
  return Object.fromEntries(
    Object.entries(payload).filter(([keyLocal]) => !IDENTITIES_OF_ASSIGNMENT.has(keyLocal)),
  );
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}


function appointmentLocation(appointment: unknown): Record<string, unknown> | undefined {
  if (!appointment || typeof appointment !== "object") return undefined;
  const rowLocal = appointment as Record<string, unknown>;
  const text = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v : null);


  const meetingUrl = rowLocal.meeting_state === "ready" ? text(rowLocal.meeting_url) : null;
  return {
    local: { tipo: text(rowLocal.location_kind), descricao: text(rowLocal.location_details) },
    ...(meetingUrl ? { meeting_url: meetingUrl } : {}),
  };
}


async function publicAssignee(
  ctx: ActionCtx,
  config: Record<string, unknown>,
): Promise<Record<string, unknown> | undefined> {
  if (config.include_owner !== true) return undefined;
  const appointmentLocal = ctx.context.appointment as Record<string, unknown> | undefined;
  if (appointmentLocal) {
    const ownerId =
      typeof appointmentLocal.owner_user_id === "string" ? appointmentLocal.owner_user_id : null;
    if (!ownerId) return undefined;
    return { id: ownerId, ...(await nameOfUser(ctx, ownerId)) };
  }
  return dealAssignee(ctx);
}


async function nameOfUser(
  ctx: ActionCtx,
  ownerId: string,
): Promise<{ name: string } | Record<string, never>> {
  const name = (await nomesDosAtendentesCom(ctx.admin, ctx.organizationId, [ownerId])).get(ownerId);
  return typeof name === "string" && name ? { name: name } : {};
}


async function dealAssignee(
  ctx: ActionCtx,
): Promise<Record<string, unknown> | undefined> {
  const lead = ctx.context.lead as Record<string, unknown> | undefined;
  if (!lead) return undefined;
  const userId = typeof lead.owner_user_id === "string" ? lead.owner_user_id : null;
  const agentId = typeof lead.owner_agent_id === "string" ? lead.owner_agent_id : null;
  if (!userId && !agentId) return undefined;
  const kind = lead.owner_kind === "ai" || (!userId && agentId ? true : false) ? "ai" : "user";
  if (userId) return { kind, id: userId, ...(await nameOfUser(ctx, userId)) };
  let name: string | null = null;
  try {
    const { data } = await ctx.admin
      .from("ai_agents")
      .select("name")
      .eq("id", agentId as string)
      .eq("organization_id", ctx.organizationId)
      .maybeSingle();
    const nameRead = (data as { name?: unknown } | null)?.name;
    name = typeof nameRead === "string" && nameRead ? nameRead : null;
  } catch {
    name = null;
  }
  return name ? { kind, id: agentId, name: name } : { kind, id: agentId };
}

export async function executeCallWebhook(
  ctx: ActionCtx,
  config: Record<string, unknown>,
  opts: {
    skipUrlCheck?: boolean;
    retryDelaysMs?: number[];

    primeiraTentativa?: number;
  } = {},
): Promise<ActionResultDetail> {
  const url = typeof config.url === "string" ? config.url : null;
  if (!url) return { type: "call_webhook", status: "failed", error: "missing_url" };
  if (!opts.skipUrlCheck) {
    try {
      assertSafeOutboundUrl(url);


      await assertDestinoResolvidoSeguro(new URL(url).hostname);
    } catch (err) {
      return { type: "call_webhook", status: "failed", error: (err as Error).message };
    }
  }

  const leadPublic = projectPublicFields(ctx.context.lead, LEAD_PUBLIC_FIELDS);
  const contactPublic = projectPublicFields(ctx.context.contact, CONTACT_PUBLIC_FIELDS);
  const ownerPublic = await publicAssignee(ctx, config);
  const appointmentPublic = appointmentLocation(ctx.context.appointment);
  const entrega = idDaEntrega(ctx.event.id, ctx.ruleId, ctx.actionIndex ?? 0, ctx.ruleActions ?? []);
  const body = JSON.stringify({
    event: ctx.event.event_type,
    occurred_at: new Date().toISOString(),
    happened_at: timeOfFact(ctx.event.created_at),
    delivery_id: entrega,
    data: {
      ...payloadPublic(ctx.event.event_type, ctx.event.payload ?? {}),
      ...(leadPublic ? { lead: leadPublic } : {}),
      ...(contactPublic ? { contact: contactPublic } : {}),
      ...(appointmentPublic ?? {}),

      ...(ownerPublic ? { owner: ownerPublic } : {}),
    },
  });


  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    [CABECALHOS.evento]: ctx.event.event_type,
    [CABECALHOS.entrega]: entrega,
  };


  let secret: string | null = typeof config.secret === "string" && config.secret ? config.secret : null;
  if (typeof config.secret_enc === "string" && config.secret_enc) {
    secret = await decryptWebhookSecret(ctx.admin, config.secret_enc);
  }
  if (secret) {
    headers[CABECALHOS.assinaturaLegada] = createHmac("sha256", secret).update(body).digest("hex");
  }

  const retryDelaysMs = opts.retryDelaysMs ?? RETRY_DELAYS_MS;
  const firstAttempt = opts.primeiraTentativa ?? 1;
  const attemptsThisExecution = retryDelaysMs.length + 1;
  let lastError = "";
  let lastStatus: number | null = null;
  let attemptLocal = firstAttempt;
  for (let i = 0; i < attemptsThisExecution; i++) {
    attemptLocal = firstAttempt + i;


    const timestamp = Math.floor(Date.now() / 1000);
    const headersOfAttempt: Record<string, string> = {
      ...headers,
      [CABECALHOS.tentativa]: String(attemptLocal),
      [CABECALHOS.carimbo]: String(timestamp),
    };
    if (secret) {
      headersOfAttempt[CABECALHOS.assinaturaComCarimbo] = assinaturaComCarimbo(secret, timestamp, entrega, body);
    }
    try {


      // redirect: "manual" — nunca seguir 3xx automaticamente. fetch por padrão
      // segue redirect, e uma URL de tenant que passou no guard anti-SSRF pode …
      const res = await fetch(url, {
        method: "POST",
        headers: headersOfAttempt,
        body,
        redirect: "manual",
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      lastStatus = res.status;
      if (res.ok) {
        return {
          type: "call_webhook",
          status: "success",
          detail: { response_status: res.status, attempt: attemptLocal, delivery_id: entrega },
        };
      }
      lastError = res.status >= 300 && res.status < 400 ? "redirect_not_followed" : `http_${res.status}`;
    } catch (err) {
      lastError = mensagemDeErro(err);
    }
    const delay = retryDelaysMs[i];
    if (delay !== undefined) await sleep(delay);
  }


  return {
    type: "call_webhook",
    status: "failed",
    error: lastError,
    detail: {
      response_status: lastStatus,
      attempts: attemptsThisExecution,
      attempt: attemptLocal,
      delivery_id: entrega,
    },
  };
}

registerAction({
  type: "call_webhook",
  execute: (ctx, config) => executeCallWebhook(ctx, config),
});
