import { z } from "zod";

import type { Db } from "@/lib/db";
import {
  criarTarefaInterna,
  recusaDeConfiguracao,
  type AtribuicaoDaTarefa,
  type ContatoDoPedido,
  type LeadDoPedido,
} from "@/lib/tarefas/criar-tarefa";
import { insereAtividadeDoLead } from "@/lib/tarefas/atividade";
import { LIMITES_DO_PLANO } from "@/lib/tarefas/limites-do-plano";
import { PRIORIDADES_DA_TAREFA, type PrioridadeDaTarefa } from "@/lib/tarefas/tipos";

export interface PassoDePlano {
  ordem: number;
  titulo: string;
  descricao: string | null;
  vence_em_dias: number;
  prioridade: PrioridadeDaTarefa;
  atribuir_a: AtribuicaoDaTarefa;
}

export interface PlanoDeTarefas {
  id: string;
  nome: string;
  descricao: string | null;
  passos: PassoDePlano[];
}

const stepSchema = z.object({
  ordem: z.number().int().min(1).max(500).optional(),
  titulo: z.string().trim().min(1).max(LIMITES_DO_PLANO.tituloDoPasso),
  descricao: z.string().max(LIMITES_DO_PLANO.descricaoDoPasso).nullish(),
  vence_em_dias: z.number().int().min(0).max(LIMITES_DO_PLANO.venceEmDias),
  prioridade: z.enum(PRIORIDADES_DA_TAREFA).default("medium"),
  atribuir_a: z
    .union([z.literal("dono_do_lead"), z.object({ usuario_id: z.string().uuid() })])
    .default("dono_do_lead"),
});

export const planoSchema = z.object({
  id: z.string().trim().min(1).max(64),
  nome: z.string().trim().min(1).max(LIMITES_DO_PLANO.nome),
  descricao: z.string().max(LIMITES_DO_PLANO.descricao).nullish(),
  passos: z.array(stepSchema).min(1).max(LIMITES_DO_PLANO.passos),
});

export const planosSchema = z.array(planoSchema).max(LIMITES_DO_PLANO.planos);

export function lePlanosDoSettings(settings: unknown): PlanoDeTarefas[] {
  const root =
    settings && typeof settings === "object" && !Array.isArray(settings)
      ? (settings as { task_plans?: unknown })
      : null;
  const raw = root?.task_plans;
  if (!Array.isArray(raw)) return [];

  return raw.flatMap((item) => {
    const plan = planoSchema.safeParse(item);
    if (!plan.success) return [];

    const sorted = plan.data.passos
      .map((step, index) => ({ passo: step, chave: step.ordem ?? index + 1 }))
      .sort((a, b) => a.chave - b.chave)
      .map(({ passo: stepLocal }) => stepLocal);

    return [
      {
        id: plan.data.id,
        nome: plan.data.nome,
        descricao: plan.data.descricao ?? null,
        passos: sorted.map((stepLocal2, indexLocal) => ({
          ordem: indexLocal + 1,
          titulo: stepLocal2.titulo,
          descricao: stepLocal2.descricao ?? null,
          vence_em_dias: stepLocal2.vence_em_dias,
          prioridade: stepLocal2.prioridade,
          atribuir_a: stepLocal2.atribuir_a,
        })),
      },
    ];
  });
}

export type CodigoDaAplicacao =
  | "plano_nao_encontrado"
  | "sem_alvo"
  | "sem_dono"
  | "titulo_vazio"
  | "falha";

export type ResultadoDaAplicacao =
  | { ok: true; ja_aplicado: boolean; tarefa_ids: string[] }
  | { ok: false; codigo: CodigoDaAplicacao; erro?: string };

export interface PedidoDeAplicacao {
  organizationId: string;
  leadId: string | null;
  /** `task_plans[].id`. */
  planoId: string;
  origem: string;
  requestId?: string;
  agora?: Date;
}

export async function aplicarPlanoDeTarefas(
  db: Db,
  request: PedidoDeAplicacao,
): Promise<ResultadoDaAplicacao> {
  const { organizationId, leadId, planoId: planId, origem: source, requestId, agora: now } = request;
  if (!leadId) return { ok: false, codigo: "sem_alvo" };

  let organization: { settings?: unknown } | null;
  try {
    organization = await db.queryOne<{ settings?: unknown }>(
      `select settings
         from organizations
        where id = $1
        limit 1`,
      [organizationId],
    );
  } catch (err) {
    return { ok: false, codigo: "falha", erro: messageOfError(err) };
  }

  const planLocal = lePlanosDoSettings((organization as { settings?: unknown } | null)?.settings).find(
    (p) => p.id === planId,
  );
  if (!planLocal) return { ok: false, codigo: "plano_nao_encontrado" };

  const brand = await alreadyWasApplied(db, organizationId, leadId, planId);
  if (brand.erro) return { ok: false, codigo: "falha", erro: brand.erro };
  if (brand.ja) return { ok: true, ja_aplicado: true, tarefa_ids: [] };

  const deal = await readDealOfPlan(db, organizationId, leadId);
  if (deal.erro) return { ok: false, codigo: "falha", erro: deal.erro };
  const lead = deal.lead;
  if (!lead) return { ok: false, codigo: "sem_alvo" };

  const contactId = lead.contact_id ?? null;
  const contactLocal = contactId
    ? await readContactOfPlan(db, organizationId, contactId)
    : null;

  for (const stepLocal3 of planLocal.passos) {
    const rejection = recusaDeConfiguracao(stepLocal3.atribuir_a, stepLocal3.titulo, { lead, contact: contactLocal });
    if (rejection) return { ok: false, codigo: rejection };
  }

  const taskIds: string[] = [];
  for (const stepLocal4 of planLocal.passos) {
    const result = await criarTarefaInterna(db, {
      organizationId,
      titulo: stepLocal4.titulo,
      descricao: stepLocal4.descricao,
      venceEmDias: stepLocal4.vence_em_dias,
      atribuirA: stepLocal4.atribuir_a,
      prioridade: stepLocal4.prioridade,
      leadId,
      origem: source,
      ...(requestId ? { requestId } : {}),
      ...(now ? { agora: now } : {}),
    });
    if (!result.ok) return { ok: false, codigo: result.codigo, erro: result.erro };
    taskIds.push(result.tarefa_id);
  }

  const stored = await insereAtividadeDoLead(db, {
    organizationId,
    leadId,
    type: "task_plan_applied",
    sourceModule: "tarefas",
    sourceId: null,
    actor: { type: "webhook_source", id: source },
    reason: `Plan «${planLocal.nome}» applied (${planLocal.passos.length} tasks)`,
    payload: {
      plano_id: planLocal.id,
      plano_nome: planLocal.nome,
      passos: planLocal.passos.length,
      tarefa_ids: taskIds,
    },
  });
  if (!stored.ok) return { ok: false, codigo: "falha", erro: stored.error };

  return { ok: true, ja_aplicado: false, tarefa_ids: taskIds };
}

async function alreadyWasApplied(
  db: Db,
  organizationId: string,
  leadId: string,
  planIdLocal: string,
): Promise<{ ja: boolean; erro?: string }> {
  let rows: Array<{ payload?: { plano_id?: unknown } }>;
  try {
    rows = await db.query<{ payload?: { plano_id?: unknown } }>(
      `select payload
         from crm_lead_activities
        where organization_id = $1
          and lead_id = $2
          and type = $3
        limit 200`,
      [organizationId, leadId, "task_plan_applied"],
    );
  } catch (err) {
    return { ja: false, erro: messageOfError(err) };
  }

  const already = rows.some((row) => row.payload?.plano_id === planIdLocal);
  return { ja: already };
}

function messageOfError(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

async function readDealOfPlan(
  db: Db,
  organizationId: string,
  leadId: string,
): Promise<{ lead: LeadDoPedido | null; erro?: string }> {
  try {
    const lead = await db.queryOne<LeadDoPedido>(
      `select id, title, contact_id, owner_user_id
         from crm_leads
        where id = $1
          and organization_id = $2
        limit 1`,
      [leadId, organizationId],
    );
    return { lead };
  } catch (err) {
    return { lead: null, erro: messageOfError(err) };
  }
}

async function readContactOfPlan(
  db: Db,
  organizationId: string,
  contactId: string,
): Promise<ContatoDoPedido | null> {
  try {
    return await db.queryOne<ContatoDoPedido>(
      `select id, name, display_name
         from contacts
        where id = $1
          and organization_id = $2
        limit 1`,
      [contactId, organizationId],
    );
  } catch {
    return null;
  }
}
