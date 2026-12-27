import { checkDealFields, type CustomField, type RejectedField } from "@/lib/ai/decision/deal-field";
import { readJevConfig } from "@/lib/ai/decision/config";
import { effectiveTaskState, FIELD_CHECK_TASK } from "@/lib/ai/decision/tasks";
import type { PointDependencies } from "@/lib/ai/decision/point";
import { pipelineSettings } from "@/lib/leads/fields-exigidos";
import {
  pipelinePatternDefs,
  rejectionMessage,
  patternRejections,
  type DefinitionWithPattern,
  type MotivoDoPadrao,
  type RecusaDePadrao,
} from "@/lib/leads/field-padrao";
import { testWithTimeout } from "@/lib/leads/padrao-of-field-in-server";
import { scrubMessage } from "@/lib/sentry/scrub";

import type { McpContext } from "./types";

export function isAiAgentOrigin(ctx: Pick<McpContext, "role" | "contatoDoTurno">): boolean {
  return ctx.role === "ai_operator" && ctx.contatoDoTurno !== undefined;
}

interface MessageOfShift {
  direction: string;
  body: string | null;
  media_derived_text: string | null;
  created_at: string;
}

const MESSAGES_READ = 50;

export async function pendingTurnMessages(
  ctx: McpContext,
): Promise<{ conversationId: string | null; mensagens: string[] }> {
  const contact = ctx.contatoDoTurno;
  if (!contact) return { conversationId: null, mensagens: [] };
  try {
    const { data: conversation, error } = await ctx.supabase
      .from("conversations")
      .select("id")
      .eq("organization_id", ctx.organizationId)
      .eq("contact_id", contact)
      .order("updated_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error || !conversation) return { conversationId: null, mensagens: [] };
    const conversationId = (conversation as { id: string }).id;
    const { data, error: msgErr } = await ctx.supabase
      .from("messages")
      .select("direction, body, media_derived_text, created_at")
      .eq("organization_id", ctx.organizationId)
      .eq("conversation_id", conversationId)
      .order("created_at", { ascending: false })
      .limit(MESSAGES_READ);
    if (msgErr) return { conversationId, mensagens: [] };
    const rows = (data ?? []) as MessageOfShift[];
    let i = 0;
    while (i < rows.length && rows[i]?.direction === "outbound") i += 1;
    const pending: string[] = [];
    for (; i < rows.length; i += 1) {
      const m = rows[i];
      if (m === undefined || m.direction === "outbound") break;
      const body = (m.body?.trim() ? m.body : m.media_derived_text) ?? "";
      if (body.trim() !== "") pending.unshift(body);
    }
    return { conversationId, mensagens: pending.map((m) => scrubMessage(m, { perfisDePais: false })) };
  } catch {
    return { conversationId: null, mensagens: [] };
  }
}

export type FieldCheckTarget = { leadId: string } | { pipelineId: string };

interface PipelineOfConference {
  rotulos: Map<string, string>;
  defs: DefinitionWithPattern[];
}

async function pipelineOfConference(ctx: McpContext, target: FieldCheckTarget): Promise<PipelineOfConference> {
  try {
    let settings: unknown;
    if ("pipelineId" in target) {
      const { data, error } = await ctx.supabase
        .from("crm_pipelines")
        .select("settings")
        .eq("organization_id", ctx.organizationId)
        .eq("id", target.pipelineId)
        .maybeSingle();
      if (error || !data) return { rotulos: new Map(), defs: [] };
      settings = (data as { settings?: unknown }).settings;
    } else {
      const { data, error } = await ctx.supabase
        .from("crm_leads")
        .select("pipeline_id")
        .eq("organization_id", ctx.organizationId)
        .eq("id", target.leadId)
        .maybeSingle();
      if (error || !data) return { rotulos: new Map(), defs: [] };
      settings = await pipelineSettings(ctx.supabase, (data as { pipeline_id?: string | null }).pipeline_id);
    }
    const defs = pipelinePatternDefs(settings);
    return {
      rotulos: new Map(defs.map((c) => [c.key, c.label ?? c.key])),
      defs,
    };
  } catch {
    return { rotulos: new Map(), defs: [] };
  }
}

export interface FieldCheck {
  custom_fields?: Record<string, unknown>;
  recusados: TurnRejection[];
  estado: string;
  error_code?: string;
}

const WITHOUT_CONFERENCE = (state: string): FieldCheck => ({ recusados: [], estado: state });

export interface TurnDefaultRejection {
  campo: string;
  motivo: MotivoDoPadrao;
  mensagem: string;
}

export type TurnRejection = RejectedField | TurnDefaultRejection;

function defaultErrorMessage(refusal: RecusaDePadrao): string {
  const order =
    refusal.motivo === "padrao_invalido"
      ? "The field's PATTERN is invalid in the pipeline settings: it can't be checked or saved. Don't try to fill it in — tell the person and carry on with the other fields."
      : "The value doesn't match the field's PATTERN. Don't save it like this: ask the person again, quoting the instruction above, and only save what they answer.";
  return `Campo «${refusal.rotulo}»: ${rejectionMessage(refusal)} — ${order}`;
}

function remainingWithout(fields: Record<string, unknown>, rejected: readonly RecusaDePadrao[]) {
  const outside = new Set(rejected.map((r) => r.campo));
  return Object.fromEntries(Object.entries(fields).filter(([key]) => !outside.has(key)));
}

function toShift(refusal: RecusaDePadrao): TurnDefaultRejection {
  return { campo: refusal.campo, motivo: refusal.motivo, mensagem: defaultErrorMessage(refusal) };
}

export async function checkCustomFields(
  ctx: McpContext,
  target: FieldCheckTarget,
  fields: Record<string, unknown> | undefined,
  deps: PointDependencies = {},
): Promise<FieldCheck> {
  if (fields === undefined || Object.keys(fields).length === 0) return WITHOUT_CONFERENCE("nao_conferida");
  if (!isAiAgentOrigin(ctx)) return WITHOUT_CONFERENCE("nao_conferida");

  let config;
  try {
    const { data } = await ctx.supabase
      .from("organizations")
      .select("settings")
      .eq("id", ctx.organizationId)
      .maybeSingle();
    config = readJevConfig((data as { settings?: unknown } | null)?.settings ?? null);
  } catch {
    config = readJevConfig(null);
  }

  const pipeline = await pipelineOfConference(ctx, target);
  const defaultRejections = patternRejections(pipeline.defs, fields, testWithTimeout);
  const remaining = remainingWithout(fields, defaultRejections);
  if (defaultRejections.length > 0 && Object.keys(remaining).length === 0) {
    return { custom_fields: {}, recusados: defaultRejections.map(toShift), estado: "fora_do_padrao" };
  }

  if (effectiveTaskState(config, FIELD_CHECK_TASK) === "desligada") {
    return defaultRejections.length > 0
      ? {
          custom_fields: remaining,
          recusados: defaultRejections.map(toShift),
          estado: "desligada",
        }
      : WITHOUT_CONFERENCE("desligada");
  }

  const { conversationId, mensagens: messages } = await pendingTurnMessages(ctx);
  const list: CustomField[] = Object.entries(remaining).map(([key, value]) => ({
    chave: key,
    nome: pipeline.rotulos.get(key) ?? key,
    valor: value,
  }));

  const r = await checkDealFields(
    ctx.supabase,
    {
      organizationId: ctx.organizationId,
      conversationId,
      contactId: ctx.contatoDoTurno ?? null,
      agentId: (ctx.actor as { agent_id?: string | null }).agent_id ?? null,
      campos: list,
      mensagens: messages,
      config,
    },
    deps,
  );

  const writable = new Set(r.gravaveis);
  const finals = Object.fromEntries(Object.entries(remaining).filter(([key]) => writable.has(key)));
  return {
    custom_fields: finals,
    recusados: [...defaultRejections.map(toShift), ...r.recusados],
    estado: r.estado,
    ...(r.error_code === undefined ? {} : { error_code: r.error_code }),
  };
}
