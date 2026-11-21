/** PLANO DE TAREFAS — a sequência reutilizável aplicada a um negócio (#1752). */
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

/** Um passo, já normalizado: `ordem` SEMPRE preenchida com a posição final. */
export interface PassoDePlano {
  ordem: number;
  titulo: string;
  descricao: string | null;
  /** Dias entre a APLICAÇÃO e o prazo da tarefa — relativo, nunca data solta. */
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

/** A forma que `organizations.settings.task_plans` precisa ter. */
const passoSchema = z.object({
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
  passos: z.array(passoSchema).min(1).max(LIMITES_DO_PLANO.passos),
});

/**
 * A LISTA na forma em que a rota de settings (`settings/task-plans`) aceita
 * gravar — um `planoSchema` por item, o MESMO que a leitura do motor aplica.
 */
export const planosSchema = z.array(planoSchema).max(LIMITES_DO_PLANO.planos);

/**
 * Lê `organizations.settings` e devolve SÓ os planos válidos, na ordem em que
 * a lista os declara (o `ordem` de cada passo decide a sequência interna).
 */
export function lePlanosDoSettings(settings: unknown): PlanoDeTarefas[] {
  const raiz =
    settings && typeof settings === "object" && !Array.isArray(settings)
      ? (settings as { task_plans?: unknown })
      : null;
  const bruto = raiz?.task_plans;
  if (!Array.isArray(bruto)) return [];

  return bruto.flatMap((item) => {
    const plano = planoSchema.safeParse(item);
    if (!plano.success) return [];

    // A ordem declarada vale; passo sem `ordem` fica na posição em que está.
    const ordenados = plano.data.passos
      .map((passo, indice) => ({ passo, chave: passo.ordem ?? indice + 1 }))
      .sort((a, b) => a.chave - b.chave)
      .map(({ passo }) => passo);

    return [
      {
        id: plano.data.id,
        nome: plano.data.nome,
        descricao: plano.data.descricao ?? null,
        passos: ordenados.map((passo, indice) => ({
          ordem: indice + 1,
          titulo: passo.titulo,
          descricao: passo.descricao ?? null,
          vence_em_dias: passo.vence_em_dias,
          prioridade: passo.prioridade,
          atribuir_a: passo.atribuir_a,
        })),
      },
    ];
  });
}

export type CodigoDaAplicacao =
  /** O `plano_id` não está em `settings.task_plans` (nunca existe). */
  | "plano_nao_encontrado"
  /** Aplicar plano é aplicar a UM negócio: sem `leadId`, não há timeline nem dono. */
  | "sem_alvo"
  /** Os códigos de `criarTarefaInterna`, repassados intactos. */
  | "sem_dono"
  | "titulo_vazio"
  /** Falha de infra (leitura, INSERT ou a própria marca da aplicação). */
  | "falha";

export type ResultadoDaAplicacao =
  | { ok: true; ja_aplicado: boolean; tarefa_ids: string[] }
  | { ok: false; codigo: CodigoDaAplicacao; erro?: string };

export interface PedidoDeAplicacao {
  organizationId: string;
  /** O negócio onde a sequência vira tarefas. Obrigatório — ver `sem_alvo`. */
  leadId: string | null;
  /** `task_plans[].id`. */
  planoId: string;
  /** De onde veio: `automation:regra-1`, `tela:lead`, … — entra na marca. */
  origem: string;
  requestId?: string;
  /** Relógio fixo para o teste; o prazo de cada passo é contado daqui. */
  agora?: Date;
}

/**
 * Aplica o plano ao negócio: as tarefas NA ORDEM declarada, cada prazo
 * contado a partir de `agora`, e a marca da aplicação no fim.
 */
export async function aplicarPlanoDeTarefas(
  db: Db,
  pedido: PedidoDeAplicacao,
): Promise<ResultadoDaAplicacao> {
  const { organizationId, leadId, planoId, origem, requestId, agora } = pedido;
  if (!leadId) return { ok: false, codigo: "sem_alvo" };

  let organizacao: { settings?: unknown } | null;
  try {
    organizacao = await db.queryOne<{ settings?: unknown }>(
      `select settings
         from organizations
        where id = $1
        limit 1`,
      [organizationId],
    );
  } catch (err) {
    return { ok: false, codigo: "falha", erro: mensagemDoErro(err) };
  }

  const plano = lePlanosDoSettings((organizacao as { settings?: unknown } | null)?.settings).find(
    (p) => p.id === planoId,
  );
  if (!plano) return { ok: false, codigo: "plano_nao_encontrado" };

  const marca = await jaFoiAplicado(db, organizationId, leadId, planoId);
  if (marca.erro) return { ok: false, codigo: "falha", erro: marca.erro };
  if (marca.ja) return { ok: true, ja_aplicado: true, tarefa_ids: [] };

  // ═══ O plano INTEIRO contra o negócio ANTES do primeiro INSERT ═══
  const negocio = await lerNegocioDoPlano(db, organizationId, leadId);
  if (negocio.erro) return { ok: false, codigo: "falha", erro: negocio.erro };
  const lead = negocio.lead;
  if (!lead) return { ok: false, codigo: "sem_alvo" };

  const contactId = lead.contact_id ?? null;
  const contato = contactId
    ? await lerContatoDoPlano(db, organizationId, contactId)
    : null;

  for (const passo of plano.passos) {
    const recusa = recusaDeConfiguracao(passo.atribuir_a, passo.titulo, { lead, contact: contato });
    if (recusa) return { ok: false, codigo: recusa };
  }

  const tarefa_ids: string[] = [];
  for (const passo of plano.passos) {
    const resultado = await criarTarefaInterna(db, {
      organizationId,
      titulo: passo.titulo,
      descricao: passo.descricao,
      venceEmDias: passo.vence_em_dias,
      atribuirA: passo.atribuir_a,
      prioridade: passo.prioridade,
      leadId,
      origem,
      ...(requestId ? { requestId } : {}),
      ...(agora ? { agora } : {}),
    });
    if (!resultado.ok) return { ok: false, codigo: resultado.codigo, erro: resultado.erro };
    tarefa_ids.push(resultado.tarefa_id);
  }

  const gravada = await insereAtividadeDoLead(db, {
    organizationId,
    leadId,
    type: "task_plan_applied",
    sourceModule: "tarefas",
    sourceId: null,
    actor: { type: "webhook_source", id: origem },
    reason: `Plan «${plano.nome}» applied (${plano.passos.length} tasks)`,
    payload: {
      plano_id: plano.id,
      plano_nome: plano.nome,
      passos: plano.passos.length,
      tarefa_ids,
    },
  });
  // A marca É a idempotência: sem ela, a próxima aplicação duplica o que já
  // existe.
  if (!gravada.ok) return { ok: false, codigo: "falha", erro: gravada.error };

  return { ok: true, ja_aplicado: false, tarefa_ids };
}

/** Já existe a marca deste plano neste negócio? */
async function jaFoiAplicado(
  db: Db,
  organizationId: string,
  leadId: string,
  planoId: string,
): Promise<{ ja: boolean; erro?: string }> {
  let linhas: Array<{ payload?: { plano_id?: unknown } }>;
  try {
    linhas = await db.query<{ payload?: { plano_id?: unknown } }>(
      `select payload
         from crm_lead_activities
        where organization_id = $1
          and lead_id = $2
          and type = $3
        limit 200`,
      [organizationId, leadId, "task_plan_applied"],
    );
  } catch (err) {
    return { ja: false, erro: mensagemDoErro(err) };
  }

  const ja = linhas.some((linha) => linha.payload?.plano_id === planoId);
  return { ja };
}

/** Mensagem crua do driver — o `erro` que o operador vê no `detail` da ação. */
function mensagemDoErro(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/** O negócio do plano, na organização do pedido. */
async function lerNegocioDoPlano(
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
    return { lead: null, erro: mensagemDoErro(err) };
  }
}

/**
 * O contato do negócio. Erro é tolerado (vira `null`), como era com o
 * `.maybeSingle()` — o contato só serve para interpolar `{{contact.name}}`, e …
 */
async function lerContatoDoPlano(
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
