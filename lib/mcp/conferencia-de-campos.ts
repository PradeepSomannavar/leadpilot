/** A PORTA DA CONFERÊNCIA (#2234) — onde `crm_update_lead` e `crm_create_lead` decidem se conferem. */
import { conferirCamposDoNegocio, type CampoPersonalizado, type CampoRecusado } from "@/lib/ai/decisao/campo-do-negocio";
import { lerConfigDoJev } from "@/lib/ai/decisao/config";
import { estadoEfetivoDaTarefa, TAREFA_DA_CONFERENCIA_DE_CAMPO } from "@/lib/ai/decisao/tarefas";
import type { DependenciasDoPonto } from "@/lib/ai/decisao/ponto";
import { settingsDoFunil } from "@/lib/leads/campos-exigidos";
import {
  defsDoPadraoDoFunil,
  mensagemDaRecusa,
  recusasDePadrao,
  type DefComPadrao,
  type MotivoDoPadrao,
  type RecusaDePadrao,
} from "@/lib/leads/padrao-do-campo";
import { testaComPrazo } from "@/lib/leads/padrao-do-campo-no-servidor";
import { scrubMessage } from "@/lib/sentry/scrub";

import type { McpContext } from "./types";

/**
 * A origem é o AGENTE DE IA? Os dois juntos: o papel do turno (tela e token de
 * terceiro nunca são `ai_operator` sem serem o agente) e o contato do turno …
 */
export function origemEhAgenteDeIa(ctx: Pick<McpContext, "role" | "contatoDoTurno">): boolean {
  return ctx.role === "ai_operator" && ctx.contatoDoTurno !== undefined;
}

interface MessageOfShift {
  direction: string;
  body: string | null;
  media_derived_text: string | null;
  created_at: string;
}

/** Quantas mensagens recentes a leitura alcança — o turno cabe nelas com folga. */
const MESSAGES_READ = 50;

/** As mensagens do cliente deste turno, passadas pelo `scrubMessage`: */
export async function mensagensPendentesDoTurno(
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
    // Sem os perfis de país (#2418): a pergunta ao Jev leva o valor CRU, e um
    // `[CEP]` aqui faria a conferência recusar o CEP que o cliente digitou.
    return { conversationId, mensagens: pending.map((m) => scrubMessage(m, { perfisDePais: false })) };
  } catch {
    return { conversationId: null, mensagens: [] };
  }
}

/**
 * De onde sai o funil: o negócio que já existe (`crm_update_lead`) ou o funil
 * em que ele vai nascer (`crm_create_lead`, #2297 — ainda não há linha em …
 */
export type AlvoDaConferencia = { leadId: string } | { pipelineId: string };

/**
 * O funil da conferência: rótulos (a #2234) e DEFINIÇÕES (o `padrao` da #2730),
 * das duas leituras de sempre — negócio (`crm_update_lead`) ou funil de …
 */
interface PipelineOfConference {
  rotulos: Map<string, string>;
  defs: DefComPadrao[];
}

async function pipelineOfConference(ctx: McpContext, target: AlvoDaConferencia): Promise<PipelineOfConference> {
  try {
    let settings: unknown;
    if ("pipelineId" in target) {
      // O id vem do ARGUMENTO do modelo, não de uma linha da organização:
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
      settings = await settingsDoFunil(ctx.supabase, (data as { pipeline_id?: string | null }).pipeline_id);
    }
    const defs = defsDoPadraoDoFunil(settings);
    return {
      rotulos: new Map(defs.map((c) => [c.key, c.label ?? c.key])),
      defs,
    };
  } catch {
    return { rotulos: new Map(), defs: [] };
  }
}

export interface ConferenciaDeCampos {
  /** `undefined` quando não havia `custom_fields` — o resto da escrita não muda. */
  custom_fields?: Record<string, unknown>;
  /** A de CONFERÊNCIA (#2234) e a de PADRÃO (#2730) — mesma forma, dois motivos. */
  recusados: RecusaDoTurno[];
  /** Por que não houve conferência, ou o estado em que ela rodou. */
  estado: string;
  /** `jev_*` quando o degrau 2 falhou (fail-open: o valor foi gravado mesmo assim). */
  error_code?: string;
}

const WITHOUT_CONFERENCE = (state: string): ConferenciaDeCampos => ({ recusados: [], estado: state });

/**
 * Uma recusa do turno (#2730): a MESMA forma da `CampoRecusado` para quem
 * consome (`campo` + `mensagem` vai para o prompt em `tools/leads.ts`), com o …
 */
export interface RecusaDePadraoNoTurno {
  campo: string;
  motivo: MotivoDoPadrao;
  /** A frase que o MODELO recebe — nunca o texto do cliente. */
  mensagem: string;
}

export type RecusaDoTurno = CampoRecusado | RecusaDePadraoNoTurno;

/**
 * A frase do ERRO DE ENSINO de um campo fora do padrão: a do CAMPO (o que o
 * dono escreveu) mais a ordem que o modelo precisa — PERGUNTAR DE NOVO em vez …
 */
function defaultErrorMessage(refusal: RecusaDePadrao): string {
  const order =
    refusal.motivo === "padrao_invalido"
      ? "The field's PATTERN is invalid in the pipeline settings: it can't be checked or saved. Don't try to fill it in — tell the person and carry on with the other fields."
      : "The value doesn't match the field's PATTERN. Don't save it like this: ask the person again, quoting the instruction above, and only save what they answer.";
  // O rótulo entra NA FRASE porque o modelo lê vários campos por vez: sem o
  // nome do campo, duas recusas seguidas viram duas instruções soltas.
  return `Campo «${refusal.rotulo}»: ${mensagemDaRecusa(refusal)} — ${order}`;
}

/** As chaves que sobram depois das recusas de padrão, na ordem original. */
function remainingWithout(fields: Record<string, unknown>, rejected: readonly RecusaDePadrao[]) {
  const outside = new Set(rejected.map((r) => r.campo));
  return Object.fromEntries(Object.entries(fields).filter(([key]) => !outside.has(key)));
}

/** A recusa de padrão na forma do turno: `campo` + `mensagem`, já traduzida. */
function toShift(refusal: RecusaDePadrao): RecusaDePadraoNoTurno {
  return { campo: refusal.campo, motivo: refusal.motivo, mensagem: defaultErrorMessage(refusal) };
}

/**
 * Confere os `custom_fields` da chamada, se a origem for o agente de IA.
 * Nunca lança: falha aberto, com o campo gravado como hoje.
 */
export async function conferirCamposPersonalizados(
  ctx: McpContext,
  target: AlvoDaConferencia,
  fields: Record<string, unknown> | undefined,
  deps: DependenciasDoPonto = {},
): Promise<ConferenciaDeCampos> {
  if (fields === undefined || Object.keys(fields).length === 0) return WITHOUT_CONFERENCE("nao_conferida");
  if (!origemEhAgenteDeIa(ctx)) return WITHOUT_CONFERENCE("nao_conferida");

  let config;
  try {
    const { data } = await ctx.supabase
      .from("organizations")
      .select("settings")
      .eq("id", ctx.organizationId)
      .maybeSingle();
    config = lerConfigDoJev((data as { settings?: unknown } | null)?.settings ?? null);
  } catch {
    config = lerConfigDoJev(null);
  }

  // ── DEGRAU 0 (#2730): o padrão, com ou sem conferência ───────────────────
  const pipeline = await pipelineOfConference(ctx, target);
  const defaultRejections = recusasDePadrao(pipeline.defs, fields, testaComPrazo);
  const remaining = remainingWithout(fields, defaultRejections);
  if (defaultRejections.length > 0 && Object.keys(remaining).length === 0) {
    // Nada sobrou para perguntar: nem conversa, nem Jev. O motivo de gravar
    // zero é o FORMATO, e ele é do próprio produto.
    return { custom_fields: {}, recusados: defaultRejections.map(toShift), estado: "fora_do_padrao" };
  }

  if (estadoEfetivoDaTarefa(config, TAREFA_DA_CONFERENCIA_DE_CAMPO) === "desligada") {
    return defaultRejections.length > 0
      ? {
          custom_fields: remaining,
          recusados: defaultRejections.map(toShift),
          estado: "desligada",
        }
      : WITHOUT_CONFERENCE("desligada");
  }

  const { conversationId, mensagens: messages } = await mensagensPendentesDoTurno(ctx);
  const list: CampoPersonalizado[] = Object.entries(remaining).map(([key, value]) => ({
    chave: key,
    nome: pipeline.rotulos.get(key) ?? key,
    valor: value,
  }));

  const r = await conferirCamposDoNegocio(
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
