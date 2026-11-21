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
const RETRY_DELAYS_MS = [1_000, 5_000]; // total 3 tentativas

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

/**
 * uuid v5 (RFC 9562 §5.5): SHA-1 de namespace + nome, com os bits de versão e
 * de variante.
 */
export function uuidV5(nome: string, namespace: string): string {
  const bytes = createHash("sha1")
    .update(Buffer.from(namespace.replace(/-/g, ""), "hex"))
    .update(nome, "utf8")
    .digest()
    .subarray(0, 16);
  bytes.writeUInt8((bytes.readUInt8(6) & 0x0f) | 0x50, 6);
  bytes.writeUInt8((bytes.readUInt8(8) & 0x3f) | 0x80, 8);
  const hex = bytes.toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** Uma ação como está gravada em `rule.actions`. */
export type AcaoDaRegra = { type: string; config?: Record<string, unknown> };

/** Fora da impressão da lista: trocar o segredo não muda qual entrega é qual. */
const CHAVES_DE_SEGREDO = new Set(["secret", "secret_enc"]);

/**
 * Impressão digital da lista de ações: tipo e config de cada uma, sem os
 * segredos, com as chaves da config em ordem.
 */
function impressaoDasAcoes(acoes: ReadonlyArray<AcaoDaRegra>): string {
  return JSON.stringify(
    acoes.map((acao) => [
      acao.type,
      Object.entries(acao.config ?? {})
        .filter(([chave]) => !CHAVES_DE_SEGREDO.has(chave))
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
    ]),
  );
}

/**
 * O id da entrega: um por (evento, regra, posição da ação em `rule.actions`,
 * lista de ações da regra).
 */
export function idDaEntrega(
  eventId: string,
  ruleId: string,
  indiceDaAcao: number,
  acoesDaRegra: ReadonlyArray<AcaoDaRegra>,
): string {
  return uuidV5(`${eventId}:${ruleId}:${indiceDaAcao}:${impressaoDasAcoes(acoesDaRegra)}`, NAMESPACE_DA_ENTREGA);
}

/** `t=<ts>,v1=<hex HMAC-SHA256(segredo, "<ts>.<entrega>.<corpo>")>`. */
export function assinaturaComCarimbo(segredo: string, carimbo: number, entrega: string, corpo: string): string {
  const v1 = createHmac("sha256", segredo).update(`${carimbo}.${entrega}.${corpo}`).digest("hex");
  return `t=${carimbo},v1=${v1}`;
}

/**
 * A forma que este arquivo grava em `actions_result[]` — o schema central da
 * leitura do jsonb, para o Reenviar não interpretar a coluna "de olho".
 */
const resultadoGravado = z.object({
  type: z.string(),
  detail: z
    .object({
      delivery_id: z.string().optional(),
      attempt: z.number().int().optional(),
      attempts: z.number().int().optional(),
    })
    .optional(),
});

/**
 * Maior número de tentativa já registrado para uma entrega, somando todos os
 * runs recebidos (o original e os Reenviar anteriores).
 */
export function tentativasRegistradas(runs: ReadonlyArray<{ actions_result?: unknown }>, entrega: string): number {
  let maior = 0;
  for (const run of runs) {
    if (!Array.isArray(run.actions_result)) continue;
    for (const bruto of run.actions_result) {
      const lido = resultadoGravado.safeParse(bruto);
      if (!lido.success || lido.data.type !== "call_webhook" || !lido.data.detail) continue;
      const { delivery_id: deQualEntrega, attempt, attempts } = lido.data.detail;
      if (deQualEntrega !== undefined && deQualEntrega !== entrega) continue;
      maior = Math.max(maior, attempt ?? attempts ?? 0);
    }
  }
  return maior;
}

/**
 * `happened_at` é a hora do FATO (`event_log.created_at`): o receptor passa a
 * saber quando a coisa aconteceu, e o valor é o mesmo no Reenviar.
 */
function horaDoFato(criadoEm: string | undefined): string {
  const ms = criadoEm ? Date.parse(criadoEm) : Number.NaN;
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
  // O motivo de ganho (issue #1536) — o critério de aceite é ele aparecer no
  // envelope de webhook junto do resto do lead;
  "won_reason",
  // #1528 — o ENCAMENTO sai junto do lead: `lost_reason` (o motivo da perda) e
  // `closed_at` (quando fechou) são o que a integração de comissão e de …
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

/** Os quatro IDs internos que o payload de `lead.assigned` traz (#1528). */
const IDENTIDADES_DE_ATRIBUICAO = new Set([
  "from_user_id",
  "to_user_id",
  "from_agent_id",
  "to_agent_id",
]);

/** O payload do evento, sem as identidades internas da troca de responsável. */
function payloadPublico(
  eventType: string,
  payload: Record<string, unknown>,
): Record<string, unknown> {
  if (eventType !== "lead.assigned") return payload;
  return Object.fromEntries(
    Object.entries(payload).filter(([chave]) => !IDENTIDADES_DE_ATRIBUICAO.has(chave)),
  );
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

/**
 * O endereço escrito e o link da reunião do compromisso (#1612), lidos da
 * linha ATUAL (`context.appointment`, que o motor carrega filtrada por …
 */
function localDoCompromisso(appointment: unknown): Record<string, unknown> | undefined {
  if (!appointment || typeof appointment !== "object") return undefined;
  const linha = appointment as Record<string, unknown>;
  const texto = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v : null);
  // Mesma régua de quem mostra o link (consulta.ts, a tool MCP, o agente): só
  // o link PRONTO sai — um Meet cancelado ou falho não vai para fora.
  const meetingUrl = linha.meeting_state === "ready" ? texto(linha.meeting_url) : null;
  return {
    local: { tipo: texto(linha.location_kind), descricao: texto(linha.location_details) },
    ...(meetingUrl ? { meeting_url: meetingUrl } : {}),
  };
}

/** O RESPONSÁVEL no corpo, e só por opt-in (#1612, mesma régua de #1528). */
async function responsavelPublico(
  ctx: ActionCtx,
  config: Record<string, unknown>,
): Promise<Record<string, unknown> | undefined> {
  if (config.include_owner !== true) return undefined;
  const compromisso = ctx.context.appointment as Record<string, unknown> | undefined;
  if (compromisso) {
    const ownerId =
      typeof compromisso.owner_user_id === "string" ? compromisso.owner_user_id : null;
    if (!ownerId) return undefined;
    return { id: ownerId, ...(await nomeDeUsuario(ctx, ownerId)) };
  }
  return responsavelDoNegocio(ctx);
}

/** O nome do usuário, melhor esforço — nunca é motivo para a entrega falhar. */
async function nomeDeUsuario(
  ctx: ActionCtx,
  ownerId: string,
): Promise<{ name: string } | Record<string, never>> {
  const nome = (await nomesDosAtendentesCom(ctx.admin, ctx.organizationId, [ownerId])).get(ownerId);
  return typeof nome === "string" && nome ? { name: nome } : {};
}

/** O responsável do NEGÓCIO no corpo (#1528), sob o MESMO opt-in do compromisso. */
async function responsavelDoNegocio(
  ctx: ActionCtx,
): Promise<Record<string, unknown> | undefined> {
  const lead = ctx.context.lead as Record<string, unknown> | undefined;
  if (!lead) return undefined;
  const userId = typeof lead.owner_user_id === "string" ? lead.owner_user_id : null;
  const agentId = typeof lead.owner_agent_id === "string" ? lead.owner_agent_id : null;
  if (!userId && !agentId) return undefined;
  const kind = lead.owner_kind === "ai" || (!userId && agentId ? true : false) ? "ai" : "user";
  if (userId) return { kind, id: userId, ...(await nomeDeUsuario(ctx, userId)) };
  let nome: string | null = null;
  try {
    const { data } = await ctx.admin
      .from("ai_agents")
      .select("name")
      .eq("id", agentId as string)
      .eq("organization_id", ctx.organizationId)
      .maybeSingle();
    const nomeLido = (data as { name?: unknown } | null)?.name;
    nome = typeof nomeLido === "string" && nomeLido ? nomeLido : null;
  } catch {
    nome = null;
  }
  return nome ? { kind, id: agentId, name: nome } : { kind, id: agentId };
}

export async function executeCallWebhook(
  ctx: ActionCtx,
  config: Record<string, unknown>,
  opts: {
    skipUrlCheck?: boolean;
    retryDelaysMs?: number[];
    /**
     * Número da primeira tentativa desta execução. O motor começa em 1; o
     * Reenviar passa o seguinte ao maior já registrado para a mesma entrega.
     */
    primeiraTentativa?: number;
  } = {},
): Promise<ActionResultDetail> {
  const url = typeof config.url === "string" ? config.url : null;
  if (!url) return { type: "call_webhook", status: "failed", error: "missing_url" };
  if (!opts.skipUrlCheck) {
    try {
      assertSafeOutboundUrl(url);
      // Guard textual não resolve nome: um hostname público apontando para
      // 169.254.169.254 (metadata da nuvem) ou para os serviços internos da rede do …
      await assertDestinoResolvidoSeguro(new URL(url).hostname);
    } catch (err) {
      return { type: "call_webhook", status: "failed", error: (err as Error).message };
    }
  }

  const leadPublic = projectPublicFields(ctx.context.lead, LEAD_PUBLIC_FIELDS);
  const contactPublic = projectPublicFields(ctx.context.contact, CONTACT_PUBLIC_FIELDS);
  const ownerPublic = await responsavelPublico(ctx, config);
  const compromissoPublic = localDoCompromisso(ctx.context.appointment);
  const entrega = idDaEntrega(ctx.event.id, ctx.ruleId, ctx.actionIndex ?? 0, ctx.ruleActions ?? []);
  const body = JSON.stringify({
    event: ctx.event.event_type,
    occurred_at: new Date().toISOString(),
    happened_at: horaDoFato(ctx.event.created_at),
    delivery_id: entrega,
    data: {
      ...payloadPublico(ctx.event.event_type, ctx.event.payload ?? {}),
      ...(leadPublic ? { lead: leadPublic } : {}),
      ...(contactPublic ? { contact: contactPublic } : {}),
      ...(compromissoPublic ?? {}),
      // Só com `include_owner: true` (#1612) — ver `responsavelPublico`.
      ...(ownerPublic ? { owner: ownerPublic } : {}),
    },
  });
  // Fixos dentro da execução: o corpo e o id da entrega não mudam entre as
  // tentativas. Tentativa, carimbo e assinatura com carimbo mudam — ver o laço.
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    [CABECALHOS.evento]: ctx.event.event_type,
    [CABECALHOS.entrega]: entrega,
  };
  // secret_enc (cifrado at-rest, migration 0041) tem precedência; config.secret
  // plaintext fica só como legado pré-retrofit.
  let secret: string | null = typeof config.secret === "string" && config.secret ? config.secret : null;
  if (typeof config.secret_enc === "string" && config.secret_enc) {
    secret = await decryptWebhookSecret(ctx.admin, config.secret_enc);
  }
  if (secret) {
    headers[CABECALHOS.assinaturaLegada] = createHmac("sha256", secret).update(body).digest("hex");
  }

  const retryDelaysMs = opts.retryDelaysMs ?? RETRY_DELAYS_MS;
  const primeiraTentativa = opts.primeiraTentativa ?? 1;
  const tentativasNestaExecucao = retryDelaysMs.length + 1;
  let lastError = "";
  let lastStatus: number | null = null;
  let tentativa = primeiraTentativa;
  for (let i = 0; i < tentativasNestaExecucao; i++) {
    tentativa = primeiraTentativa + i;
    // Carimbo por TENTATIVA: uma retentativa 5 s depois leva a própria hora, e
    // a janela do receptor mede a idade desta requisição, não a da primeira.
    const carimbo = Math.floor(Date.now() / 1000);
    const headersDaTentativa: Record<string, string> = {
      ...headers,
      [CABECALHOS.tentativa]: String(tentativa),
      [CABECALHOS.carimbo]: String(carimbo),
    };
    if (secret) {
      headersDaTentativa[CABECALHOS.assinaturaComCarimbo] = assinaturaComCarimbo(secret, carimbo, entrega, body);
    }
    try {
      // redirect: "manual" — nunca seguir 3xx automaticamente. fetch por padrão
      // segue redirect, e uma URL de tenant que passou no guard anti-SSRF pode …
      const res = await fetch(url, {
        method: "POST",
        headers: headersDaTentativa,
        body,
        redirect: "manual",
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      lastStatus = res.status;
      if (res.ok) {
        return {
          type: "call_webhook",
          status: "success",
          detail: { response_status: res.status, attempt: tentativa, delivery_id: entrega },
        };
      }
      lastError = res.status >= 300 && res.status < 400 ? "redirect_not_followed" : `http_${res.status}`;
    } catch (err) {
      lastError = mensagemDeErro(err);
    }
    const delay = retryDelaysMs[i];
    if (delay !== undefined) await sleep(delay);
  }
  // `attempts` (quantas nesta execução) fica como sempre foi; `attempt` é o
  // número absoluto da última — é o que o próximo Reenviar lê para continuar.
  return {
    type: "call_webhook",
    status: "failed",
    error: lastError,
    detail: {
      response_status: lastStatus,
      attempts: tentativasNestaExecucao,
      attempt: tentativa,
      delivery_id: entrega,
    },
  };
}

registerAction({
  type: "call_webhook",
  execute: (ctx, config) => executeCallWebhook(ctx, config),
});
