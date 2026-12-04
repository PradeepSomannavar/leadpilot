
import type pg from "pg";

import {
  flowGraphSchema,
  type DestinoDaResposta,
  type EndFinish,
  type FlowGraph,
  type FlowNode,
} from "./graph-schema";
import { classificarInbound, type CampoPendenteParaCaptura } from "./captura-do-fluxo";
import { armarProximaRevisaoPeloFluxo } from "@/lib/revisao-por-km/pelo-fluxo";
import { logger } from "@/lib/logger";
import {
  fixarNegocioDoRoteiro,
  lerCandidatosAoNegocio,
  lerNegocioFixado,
  resolverVinculoDoNegocio,
  type VinculoDoNegocio,
} from "./negocio-do-roteiro";

export type PassoDeAtendimento =
  | { kind: "collect"; node: Extract<FlowNode, { type: "collect" }> }
  | { kind: "skill"; node: Extract<FlowNode, { type: "skill" }> };

export interface ChecklistDeAtendimento {
  passos: PassoDeAtendimento[];
  fim: Extract<FlowNode, { type: "end" }>;
}

export type ResultadoDoChecklist =
  | { ok: true; checklist: ChecklistDeAtendimento }
  | { ok: false; erro: string };

const MAX_STEPS = 100;
const MAX_ATTEMPTS_DEFAULT = 3;


export function mapearChecklist(graph: FlowGraph): ResultadoDoChecklist {
  const triggers = graph.nodes.filter((n) => n.type === "trigger");
  if (triggers.length !== 1) {
    return { ok: false, erro: "the flow needs exactly one start node" };
  }

  const byId = new Map(graph.nodes.map((n) => [n.id, n]));
  const outputs = new Map<string, typeof graph.edges>();
  for (const e of graph.edges) {
    const list = outputs.get(e.source) ?? [];
    list.push(e);
    outputs.set(e.source, list);
  }

  const steps: PassoDeAtendimento[] = [];
  const visited = new Set<string>();
  let current: FlowNode | undefined = triggers[0];

  while (current !== undefined) {
    if (visited.has(current.id)) return { ok: false, erro: "the flow has a cycle" };
    visited.add(current.id);
    if (visited.size > MAX_STEPS) return { ok: false, erro: "the flow is too long" };

    if (current.type === "collect") {
      steps.push({ kind: "collect", node: current });
    } else if (current.type === "skill") {
      steps.push({ kind: "skill", node: current });
    } else if (current.type === "end") {
      return { ok: true, checklist: { passos: steps, fim: current } };
    } else if (current.type !== "trigger") {
      return {
        ok: false,
        erro: `the node "${current.label}" (${current.type}) isn't part of the support script — use questions, skills and the end`,
      };
    }

    const edgesLocal = outputs.get(current.id) ?? [];
    if (edgesLocal.length === 0) return { ok: false, erro: `the node "${current.label}" has no exit` };
    if (edgesLocal.length > 1) {
      return { ok: false, erro: "branching isn't supported in the support flow in this version" };
    }
    const edge = edgesLocal[0]!;
    if (edge.condition.type !== "always") {
      return { ok: false, erro: "in the support script, steps are linked directly (without a condition)" };
    }
    current = byId.get(edge.target);
  }

  return { ok: false, erro: "the flow doesn't end at an End node" };
}

export interface SituacaoDoChecklist {

  pendentes: Array<Extract<FlowNode, { type: "collect" }>>;

  obrigatoriosPendentes: Array<Extract<FlowNode, { type: "collect" }>>;

  esgotadas: Array<Extract<FlowNode, { type: "collect" }>>;

  skills: string[];

  completo: boolean;
}

export function situacaoDoChecklist(
  checklist: ChecklistDeAtendimento,
  values: ReadonlySet<string>,
  opts: { tentativas?: Record<string, number>; maxTentativas?: number } = {},
): SituacaoDoChecklist {
  const attempts = opts.tentativas ?? {};
  const maxAttempts = opts.maxTentativas ?? MAX_ATTEMPTS_DEFAULT;
  const pending: SituacaoDoChecklist["pendentes"] = [];
  const requiredPending: SituacaoDoChecklist["obrigatoriosPendentes"] = [];
  const exhausted: SituacaoDoChecklist["esgotadas"] = [];
  const skills: string[] = [];

  for (const step of checklist.passos) {
    if (step.kind === "skill") {
      skills.push(step.node.config.skill_name);
      continue;
    }
    const key = step.node.config.key;
    if (values.has(key)) continue;
    if ((attempts[key] ?? 0) >= maxAttempts) {
      exhausted.push(step.node);
      continue;
    }
    pending.push(step.node);
    if (step.node.config.required) requiredPending.push(step.node);
  }

  return {
    pendentes: pending,
    obrigatoriosPendentes: requiredPending,
    esgotadas: exhausted,
    skills,


    completo: pending.length === 0,
  };
}

export function campoPorChave(
  checklist: ChecklistDeAtendimento,
  key: string,
): Extract<FlowNode, { type: "collect" }> | null {
  for (const stepLocal of checklist.passos) {
    if (stepLocal.kind === "collect" && stepLocal.node.config.key === key) return stepLocal.node;
  }
  return null;
}

function normalizeText(s: string): string {
  return s
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim();
}

export interface FluxoComGatilhos {
  id: string;
  nome: string;
  gatilhos: string[];
}


export function melhorFluxoPorGatilho(
  flows: readonly FluxoComGatilhos[],
  texto: string,
): FluxoComGatilhos | null {
  const targetLocal = normalizeText(texto);
  if (targetLocal === "") return null;
  let best: FluxoComGatilhos | null = null;
  let bestHits = 0;
  for (const f of flows) {
    const hits = f.gatilhos.filter((g) => {
      const ng = normalizeText(g);
      return ng !== "" && targetLocal.includes(ng);
    }).length;
    if (hits > bestHits) {
      best = f;
      bestHits = hits;
    }
  }
  return best;
}




export const EVENTOS_DO_ROTEIRO = [
  "roteiro_iniciado",
  "roteiro_mensagem",
  "roteiro_resposta",
  "roteiro_fora_do_fluxo",
  "roteiro_tentativa",
  "roteiro_pergunta_feita",
  "roteiro_concluido",
  "roteiro_encadeou",


  "roteiro_cancelado",

  "roteiro_expirado",


  "roteiro_negocio",
] as const;
export type EventoDoRoteiro = (typeof EVENTOS_DO_ROTEIRO)[number];


export interface PayloadDoEvento {
  campo?: string;
  origem?:
    | "validador"
    | "captura"
    | "modelo"
    | "motor"
    | "gatilho"
    | "roteador"
    | "encadeamento"
    | "automacao"
    // `etapa` (#2630): o roteiro começou porque o card do contato estava numa
    // etapa de `settings.etapas_do_funil`, e não porque alguém escreveu.
    | "etapa";
  correcao?: boolean;
  esgotadas?: string[];
  proximo_fluxo?: string;
  proximo_enrollment_id?: string;
  motivo?: string;
}


function rowsOfDeal(deal: VinculoDoNegocio | undefined): string[] {
  if (deal === undefined) return [];
  if (deal.tipo === "fixado") {
    const nome = deal.titulo === null ? "of this run" : `"${deal.titulo}"`;
    return [
      `The answers to the deal questions go to the ${nome} card — the link for this run. Don't save them to another deal or ask the customer to confirm which one it is.`,
    ];
  }
  if (deal.tipo === "ambiguo") {
    const titles = deal.candidatos
      .map((c) => (c.titulo === null || c.titulo.trim() === "" ? "untitled" : c.titulo))
      .join(", ");
    return [
      `This contact has ${deal.candidatos.length} open deals (${titles}) and this run isn't linked to one yet: don't ask or record the deal answers — a person from the team chooses the deal on the contact's profile.`,
    ];
  }
  return [
    "This contact has no open deal: the deal questions have nowhere to be saved. Don't save this data on the contact's profile and don't make up a deal — the question stays pending until one is opened.",
  ];
}


export function renderBlocoDeAtendimento(
  state: EstadoDeAtendimento,
  completion?: EndFinish,
): string {


  const context =
    state.notaAnterior !== undefined && state.notaAnterior.length > 0
      ? `Context from the previous conversation: ${state.notaAnterior}

`
      : "";

  if (state.situacao.pendentes.length === 0) {
    const note =
      completion?.tipo === "skill"
        ? `The script is complete. Now pull the skill ${completion.skill_name}.`
        : "The script is complete — carry on the conversation normally.";
    return `${context}## Support script — ${state.nomeDoFluxo}
${note}`;
  }

  const rowsLocal = state.situacao.pendentes.map((n) => {
    const cfg = n.config;
    const requiredLocal1 = cfg.required ? "obrigatória" : "opcional";
    const optionsLocal =
      cfg.type === "select" && (cfg.options?.length ?? 0) > 0
        ? ` Options: ${cfg.options!.join(", ")}.`
        : "";
    const suggested = cfg.question ? ` Suggested question: "${cfg.question}".` : "";
    return `- ${cfg.label} (${requiredLocal1}).${optionsLocal}${suggested}`;
  });

  return [
    `${context}## Active support script — ${state.nomeDoFluxo}`,
    "This script was triggered and needs to be completed. Serve the customer FIRST; fit in at most ONE question per reply, when there's an opening.",
    "The system records what the customer answers on its own. Don't ask again what they already said and don't ask them to confirm.",
    `An unanswered question can be repeated at most ${state.maxTentativas} time(s); after that, stop asking it.`,
    ...rowsOfDeal(state.negocio),
    "Pending questions, in order:",
    ...rowsLocal,
  ].join("\n");
}

// Banco


export type BancoDoRoteiro = Pick<pg.Pool, "query">;

export interface EnrollmentDeAtendimento {
  id: string;
  pointer_id: string;
  version_id: string;
  contact_id: string;
  current_node_id: string;
  status: string;
}

export interface EstadoDeAtendimento {
  enrollment: EnrollmentDeAtendimento;
  nomeDoFluxo: string;
  checklist: ChecklistDeAtendimento;

  valores: Record<string, string>;

  negocio?: VinculoDoNegocio;
  tentativas: Record<string, number>;
  /**
   * Chaves das perguntas que JÁ FORAM FEITAS ao cliente nesta execução (evento
   * `roteiro_pergunta_feita`).
   */
  perguntasFeitas: ReadonlySet<string>;
  maxTentativas: number;
  situacao: SituacaoDoChecklist;

  notaAnterior?: string;
}


function asText(v: unknown): string | null {
  if (typeof v === "string") return v.trim() === "" ? null : v.trim();
  if (typeof v === "number" && Number.isFinite(v)) return String(v);
  if (typeof v === "boolean") return v ? "true" : "false";
  return null;
}


function asObject(v: unknown): Record<string, unknown> {
  return v !== null && typeof v === "object" && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : {};
}


export type { DestinoDaResposta };


export function destinoDaResposta(
  config: Extract<FlowNode, { type: "collect" }>["config"],
): DestinoDaResposta {
  return config.destino === "negocio" ? "negocio" : "contato";
}


function hasQuestionInDeal(checklist: ChecklistDeAtendimento): boolean {
  return checklist.passos.some(
    (p) => p.kind === "collect" && destinoDaResposta(p.node.config) === "negocio",
  );
}


export function valoresDoChecklist(
  checklist: ChecklistDeAtendimento,
  customFields: unknown,
  customFieldsOfDeal: unknown = {},
): Record<string, string> {
  const cf = asObject(customFields);
  const cfDeal = asObject(customFieldsOfDeal);
  const valuesLocal: Record<string, string> = {};
  for (const stepLocal2 of checklist.passos) {
    if (stepLocal2.kind !== "collect") continue;
    const sourceLocal = destinoDaResposta(stepLocal2.node.config) === "negocio" ? cfDeal : cf;
    const texto = asText(sourceLocal[stepLocal2.node.config.key]);
    if (texto !== null) valuesLocal[stepLocal2.node.config.key] = texto;
  }
  return valuesLocal;
}

async function readFieldsOfContact(
  db: BancoDoRoteiro,
  organizationId: string,
  contactId: string,
): Promise<unknown> {
  const { rows } = await db.query<{ custom_fields: unknown }>(
    `select custom_fields from contacts where organization_id = $1 and id = $2`,
    [organizationId, contactId],
  );
  return rows[0]?.custom_fields ?? {};
}


async function readFieldsOfDeal(
  db: BancoDoRoteiro,
  args: { organizationId: string; leadId: string },
): Promise<unknown> {
  const { rows } = await db.query<{ custom_fields: unknown }>(
    `select custom_fields
       from crm_leads
      where organization_id = $1 and id = $2 and status = 'open'`,
    [args.organizationId, args.leadId],
  );
  return rows[0]?.custom_fields ?? {};
}


async function resolveDealFromExecution(
  db: BancoDoRoteiro,
  args: { organizationId: string; contactId: string; enrollmentId: string },
): Promise<VinculoDoNegocio> {
  const candidates = await lerCandidatosAoNegocio(db, args);
  const pinned = await lerNegocioFixado(db, {
    organizationId: args.organizationId,
    enrollmentId: args.enrollmentId,
  });
  if (pinned !== null) {
    return {
      tipo: "fixado",
      leadId: pinned,
      titulo: candidates.find((c) => c.id === pinned)?.titulo ?? null,
    };
  }
  const resolvido = resolverVinculoDoNegocio(candidates);
  if (resolvido.tipo !== "fixado") return resolvido;
  const winner = await fixarNegocioDoRoteiro(db, {
    organizationId: args.organizationId,
    enrollmentId: args.enrollmentId,
    leadId: resolvido.leadId,
  });
  return {
    tipo: "fixado",
    leadId: winner,
    titulo: candidates.find((c) => c.id === winner)?.titulo ?? null,
  };
}


export async function carregarEstadoDeAtendimento(
  db: BancoDoRoteiro,
  args: { organizationId: string; contactId: string },
): Promise<EstadoDeAtendimento | null> {
  const { rows } = await db.query<{
    id: string;
    pointer_id: string;
    version_id: string;
    contact_id: string;
    current_node_id: string;
    status: string;
    nome: string;
    graph: unknown;
  }>(
    `select e.id, e.pointer_id, e.version_id, e.contact_id, e.current_node_id, e.status,
            p.name as nome, v.graph
       from followup_enrollments e
       join followup_flow_pointers p on p.id = e.pointer_id and p.organization_id = e.organization_id
       join followup_flow_versions v on v.id = e.version_id and v.organization_id = e.organization_id
      where e.organization_id = $1
        and e.contact_id = $2
        and e.status = 'coletando'
        and p.surface = 'atendimento'
        -- Roteiro DESATIVADO para de guiar na hora (achado da auditoria do
        -- autor): o enrollment fica parado e volta se o roteiro voltar a 'active'.
        and p.status = 'active'
      limit 1`,
    [args.organizationId, args.contactId],
  );
  const row = rows[0];
  if (!row) return null;

  const parsed = flowGraphSchema.safeParse(row.graph);
  if (!parsed.success) return null;
  const checklist = mapearChecklist(parsed.data);
  if (!checklist.ok) return null;

  const fieldsOfContact = await readFieldsOfContact(db, args.organizationId, args.contactId);


  let dealLocal: VinculoDoNegocio | undefined;
  let fieldsOfDeal: unknown = {};
  if (hasQuestionInDeal(checklist.checklist)) {
    dealLocal = await resolveDealFromExecution(db, {
      organizationId: args.organizationId,
      contactId: args.contactId,
      enrollmentId: row.id,
    });
    if (dealLocal.tipo === "fixado") {
      fieldsOfDeal = await readFieldsOfDeal(db, {
        organizationId: args.organizationId,
        leadId: dealLocal.leadId,
      });
    }
  }
  const valuesLocal2 = valoresDoChecklist(checklist.checklist, fieldsOfContact, fieldsOfDeal);

  const { rows: count } = await db.query<{ tipo: string; campo: string | null; n: number }>(
    `select event_type as tipo, payload->>'campo' as campo, count(*)::int as n
       from followup_enrollment_events
      where organization_id = $1 and enrollment_id = $2
        and event_type in ('roteiro_tentativa', 'roteiro_pergunta_feita')
      group by 1, 2`,
    [args.organizationId, row.id],
  );
  const attemptsLocal: Record<string, number> = {};
  const questionsAsked = new Set<string>();
  for (const c of count) {
    if (!c.campo) continue;
    if (c.tipo === "roteiro_pergunta_feita") questionsAsked.add(c.campo);
    else attemptsLocal[c.campo] = c.n;
  }

  const maxAttemptsLocal = parsed.data.settings?.max_tentativas_pergunta ?? MAX_ATTEMPTS_DEFAULT;
  const notePrevious = await summaryOfScriptPrevious(db, {
    organizationId: args.organizationId,
    contactId: args.contactId,
    enrollmentAtual: row.id,
  });

  return {
    enrollment: {
      id: row.id,
      pointer_id: row.pointer_id,
      version_id: row.version_id,
      contact_id: row.contact_id,
      current_node_id: row.current_node_id,
      status: row.status,
    },
    nomeDoFluxo: row.nome,
    checklist: checklist.checklist,
    valores: valuesLocal2,
    ...(dealLocal !== undefined ? { negocio: dealLocal } : {}),
    tentativas: attemptsLocal,
    perguntasFeitas: questionsAsked,
    maxTentativas: maxAttemptsLocal,
    situacao: situacaoDoChecklist(checklist.checklist, new Set(Object.keys(valuesLocal2)), {
      tentativas: attemptsLocal,
      maxTentativas: maxAttemptsLocal,
    }),
    ...(notePrevious !== null ? { notaAnterior: notePrevious } : {}),
  };
}


async function summaryOfScriptPrevious(
  db: BancoDoRoteiro,
  args: { organizationId: string; contactId: string; enrollmentAtual: string },
): Promise<string | null> {
  const { rows } = await db.query<{ nome: string; graph: unknown }>(
    `select p.name as nome, v.graph
       from followup_enrollments e
       join followup_flow_pointers p on p.id = e.pointer_id and p.organization_id = e.organization_id
       join followup_flow_versions v on v.id = e.version_id and v.organization_id = e.organization_id
      where e.organization_id = $1
        and e.contact_id = $2
        and e.id <> $3
        and e.status = 'completed'
        and p.surface = 'atendimento'
      order by e.completed_at desc nulls last
      limit 1`,
    [args.organizationId, args.contactId, args.enrollmentAtual],
  );
  const row = rows[0];
  if (!row) return null;
  const parsed = flowGraphSchema.safeParse(row.graph);
  if (!parsed.success) return null;
  const checklist = mapearChecklist(parsed.data);
  if (!checklist.ok) return null;
  const valuesLocal3 = valoresDoChecklist(
    checklist.checklist,
    await readFieldsOfContact(db, args.organizationId, args.contactId),
  );
  return montarResumoDoRoteiro({ nomeDoFluxo: row.nome, checklist: checklist.checklist, valores: valuesLocal3 });
}


export async function gravarRespostaNoContato(
  db: BancoDoRoteiro,
  args: { organizationId: string; contactId: string; campo: string; valor: string },
): Promise<boolean> {
  const r = await db.query(
    `update contacts
        set custom_fields = coalesce(custom_fields, '{}'::jsonb) || jsonb_build_object($3::text, $4::text),
            updated_at = now()
      where organization_id = $1 and id = $2 and not coalesce(is_anonymized, false)`,
    [args.organizationId, args.contactId, args.campo, args.valor],
  );
  return (r.rowCount ?? 0) > 0;
}

/**
 * Grava a resposta NO CARD DO VÍNCULO (`crm_leads.custom_fields`) — o que o card
 * da tela, os campos obrigatórios da etapa do funil e as automações por data do …
 */
export async function gravarRespostaNoNegocio(
  db: BancoDoRoteiro,
  args: { organizationId: string; contactId: string; leadId: string; campo: string; valor: string },
): Promise<boolean> {
  const r = await db.query(
    `update crm_leads
        set custom_fields = coalesce(custom_fields, '{}'::jsonb) || jsonb_build_object($3::text, $4::text),
            updated_at = now()
      where organization_id = $1
        and contact_id = $2
        and id = $5
        and status = 'open'
        and exists (select 1 from contacts c
                     where c.organization_id = $1 and c.id = $2
                       and not coalesce(c.is_anonymized, false))`,
    [args.organizationId, args.contactId, args.campo, args.valor, args.leadId],
  );
  const recorded = (r.rowCount ?? 0) > 0;
  if (!recorded) return false;

  // A resposta a "quantos km?" pelo WhatsApp cai aqui. Com o km no card
  // e a data de retirada ao lado, a conta do passo 2 (ritmo → marco de 10 mil → …
  try {
    const arming = await armarProximaRevisaoPeloFluxo(db, {
      organizationId: args.organizationId,
      leadId: args.leadId,
      campoGravado: args.campo,
    });
    if (arming.status === "falhou") {
      logger.warn("[followup.atendimento] revisão por km não foi armada", {
        organization_id: args.organizationId,
        lead_id: args.leadId,
        motivo: arming.motivo,
        detalhe: arming.detalhe,
      });
    }
  } catch (erro) {
    logger.warn("[followup.atendimento] revisão por km falhou", {
      organization_id: args.organizationId,
      lead_id: args.leadId,
      error: erro instanceof Error ? erro.message : String(erro),
    });
  }

  return true;
}


async function recordReply(
  db: BancoDoRoteiro,
  args: {
    organizationId: string;
    contactId: string;
    campo: string;
    valor: string;
    destino: DestinoDaResposta;
    negocio: VinculoDoNegocio | undefined;
  },
): Promise<boolean> {
  if (args.destino !== "negocio") return gravarRespostaNoContato(db, args);
  if (args.negocio?.tipo !== "fixado") return false;
  return gravarRespostaNoNegocio(db, { ...args, leadId: args.negocio.leadId });
}

/**
 * Registra um evento na trilha. Devolve se a linha entrou — com
 * `idempotencyKey`, uma chave repetida não entra (índice único …
 */
export async function registrarEventoDoRoteiro(
  db: BancoDoRoteiro,
  args: {
    organizationId: string;
    enrollmentId: string;
    tipo: EventoDoRoteiro;
    nodeId?: string | null;
    payload?: PayloadDoEvento;
    idempotencyKey?: string;
  },
): Promise<boolean> {
  const r = await db.query(
    `insert into followup_enrollment_events
        (organization_id, enrollment_id, node_id, event_type, payload, idempotency_key)
     values ($1, $2, $3, $4, $5::jsonb, $6)
     on conflict do nothing`,
    [
      args.organizationId,
      args.enrollmentId,
      args.nodeId ?? null,
      args.tipo,
      JSON.stringify(args.payload ?? {}),
      args.idempotencyKey ?? null,
    ],
  );
  return (r.rowCount ?? 0) > 0;
}


export async function reivindicarMensagemDoRoteiro(
  db: BancoDoRoteiro,
  args: { organizationId: string; enrollmentId: string; messageId: string },
): Promise<boolean> {
  return registrarEventoDoRoteiro(db, {
    organizationId: args.organizationId,
    enrollmentId: args.enrollmentId,
    tipo: "roteiro_mensagem",
    idempotencyKey: `roteiro_msg:${args.messageId}`,
  });
}


export interface MensagemDoLote {
  id: string;
  texto: string | null;
}


export async function lerLoteParaORoteiro(
  db: BancoDoRoteiro,
  args: { organizationId: string; conversationId: string; messageId: string },
): Promise<MensagemDoLote[]> {
  const { rows } = await db.query<{ id: string; body: string | null; media_derived_text: string | null }>(
    `select m.id, m.body, m.media_derived_text
       from messages m
       join messages p on p.id = $3 and p.organization_id = $1 and p.conversation_id = $2
      where m.organization_id = $1
        and m.conversation_id = $2
        and m.direction = 'inbound'
        and coalesce(m.sent_at, m.created_at) >= coalesce(p.sent_at, p.created_at)
      order by coalesce(m.sent_at, m.created_at), m.id
      limit 20`,
    [args.organizationId, args.conversationId, args.messageId],
  );
  return rows.map((row) => {
    const parts = [row.body, row.media_derived_text]
      .map((p) => (p ?? "").trim())
      .filter((p) => p !== "");
    return { id: row.id, texto: parts.length === 0 ? null : parts.join("\n") };
  });
}


export async function registrarTentativaDoTurno(
  db: BancoDoRoteiro,
  args: { organizationId: string; estado: EstadoDeAtendimento; messageId?: string | null },
): Promise<{ estado: EstadoDeAtendimento; concluiu: boolean }> {
  const { estado: stateLocal } = args;
  const primeira = stateLocal.situacao.pendentes[0];
  if (!primeira) return { estado: stateLocal, concluiu: stateLocal.situacao.completo };

  await registrarEventoDoRoteiro(db, {
    organizationId: args.organizationId,
    enrollmentId: stateLocal.enrollment.id,
    tipo: "roteiro_tentativa",
    nodeId: primeira.id,
    payload: { campo: primeira.config.key },
  });

  const attemptsLocal2 = {
    ...stateLocal.tentativas,
    [primeira.config.key]: (stateLocal.tentativas[primeira.config.key] ?? 0) + 1,
  };
  const updated = recomputeSituation(stateLocal, new Set(Object.keys(stateLocal.valores)), attemptsLocal2);
  if (!updated.situacao.completo) return { estado: updated, concluiu: false };
  await finalizarFluxoDeAtendimento(db, {
    organizationId: args.organizationId,
    estado: updated,
    messageId: args.messageId ?? null,
  });
  return { estado: updated, concluiu: true };
}


function recomputeSituation(
  stateLocal2: EstadoDeAtendimento,
  valuesLocal4: ReadonlySet<string>,
  attemptsLocal3: Record<string, number> = stateLocal2.tentativas,
): EstadoDeAtendimento {
  return {
    ...stateLocal2,
    tentativas: attemptsLocal3,
    situacao: situacaoDoChecklist(stateLocal2.checklist, valuesLocal4, {
      tentativas: attemptsLocal3,
      maxTentativas: stateLocal2.maxTentativas,
    }),
  };
}


function asFieldForCapture(
  no: Extract<FlowNode, { type: "collect" }>,
): CampoPendenteParaCaptura {
  return {
    key: no.config.key,
    label: no.config.label,
    type: no.config.type,
    ...(no.config.options !== undefined ? { options: no.config.options } : {}),
    ...(no.config.question !== undefined ? { question: no.config.question } : {}),
  };
}

export interface ResultadoDoInbound {
  estado: EstadoDeAtendimento;

  concluiu: boolean;

  finalizacao?: EndFinish;
}


export async function processarInboundDoFluxo(
  db: BancoDoRoteiro,
  args: {
    organizationId: string;
    estado: EstadoDeAtendimento;
    texto: string | null;
    messageId?: string | null;
    validacoes?: ReadonlyArray<{ campo: string; valor: string }> | undefined;
  },
): Promise<ResultadoDoInbound> {
  const { estado: stateLocal3 } = args;
  const contactId = stateLocal3.enrollment.contact_id;

  if (args.messageId !== undefined && args.messageId !== null) {
    const firstTime = await reivindicarMensagemDoRoteiro(db, {
      organizationId: args.organizationId,
      enrollmentId: stateLocal3.enrollment.id,
      messageId: args.messageId,
    });
    if (!firstTime) return { estado: stateLocal3, concluiu: false };
  }



  if (args.validacoes !== undefined && args.validacoes.length > 0) {
    const valuesNew: Record<string, string> = { ...stateLocal3.valores };
    let applied = false;
    for (const v of args.validacoes) {
      const node = campoPorChave(stateLocal3.checklist, v.campo);
      if (node === null) continue;
      const isPending = stateLocal3.situacao.pendentes.some((n) => n.config.key === v.campo);
      const isCorrection =
        !isPending && node.config.permite_correcao && stateLocal3.valores[v.campo] !== undefined;


      const isExhausted =
        !isPending && stateLocal3.situacao.esgotadas.some((n) => n.config.key === v.campo);
      if (!isPending && !isCorrection && !isExhausted) continue;

      if (v.valor === "" || v.valor === (valuesNew[v.campo] ?? "")) continue;
      const recordedLocal = await recordReply(db, {
        organizationId: args.organizationId,
        contactId,
        campo: v.campo,
        valor: v.valor,
        destino: destinoDaResposta(node.config),
        negocio: stateLocal3.negocio,
      });
      if (!recordedLocal) continue;
      await registrarEventoDoRoteiro(db, {
        organizationId: args.organizationId,
        enrollmentId: stateLocal3.enrollment.id,
        tipo: "roteiro_resposta",
        nodeId: node.id,
        payload: { campo: v.campo, origem: "validador", ...(isCorrection ? { correcao: true } : {}) },
      });
      valuesNew[v.campo] = v.valor;
      applied = true;
    }
    if (!applied) return { estado: stateLocal3, concluiu: false };
    return completeIfComplete(db, args, recomputeSituation({ ...stateLocal3, valores: valuesNew }, new Set(Object.keys(valuesNew))));
  }

  const first = stateLocal3.situacao.pendentes[0];


  if (first === undefined) {
    return stateLocal3.situacao.completo ? completeIfComplete(db, args, stateLocal3) : { estado: stateLocal3, concluiu: false };
  }

  const read = classificarInbound(asFieldForCapture(first), args.texto);


  if (!stateLocal3.perguntasFeitas.has(first.config.key)) {
    if (read.resultado !== "respondeu" || first.config.type === "boolean") {
      return { estado: stateLocal3, concluiu: false };
    }
  }

  if (read.resultado === "desviou") {
    await registrarEventoDoRoteiro(db, {
      organizationId: args.organizationId,
      enrollmentId: stateLocal3.enrollment.id,
      tipo: "roteiro_fora_do_fluxo",
      nodeId: first.id,
      payload: { campo: first.config.key },
    });
    return { estado: stateLocal3, concluiu: false };
  }

  if (read.resultado === "respondeu") {
    const recordedLocal2 = await recordReply(db, {
      organizationId: args.organizationId,
      contactId,
      campo: first.config.key,
      valor: read.captura.valor,
      destino: destinoDaResposta(first.config),
      negocio: stateLocal3.negocio,
    });
    if (!recordedLocal2) return { estado: stateLocal3, concluiu: false };
    await registrarEventoDoRoteiro(db, {
      organizationId: args.organizationId,
      enrollmentId: stateLocal3.enrollment.id,
      tipo: "roteiro_resposta",
      nodeId: first.id,
      payload: { campo: first.config.key, origem: "captura" },
    });
    const valuesLocal5 = { ...stateLocal3.valores, [first.config.key]: read.captura.valor };
    return completeIfComplete(db, args, recomputeSituation({ ...stateLocal3, valores: valuesLocal5 }, new Set(Object.keys(valuesLocal5))));
  }



  const r = await registrarTentativaDoTurno(db, {
    organizationId: args.organizationId,
    estado: stateLocal3,
    messageId: args.messageId ?? null,
  });
  return r.concluiu
    ? { estado: r.estado, concluiu: true, ...completionOf(r.estado) }
    : { estado: r.estado, concluiu: false };
}

function completionOf(stateLocal4: EstadoDeAtendimento): { finalizacao?: EndFinish } {
  const fim = stateLocal4.checklist.fim.config.ao_finalizar;
  return fim !== undefined ? { finalizacao: fim } : {};
}

async function completeIfComplete(
  db: BancoDoRoteiro,
  args: { organizationId: string; messageId?: string | null },
  stateLocal5: EstadoDeAtendimento,
): Promise<ResultadoDoInbound> {
  if (!stateLocal5.situacao.completo) return { estado: stateLocal5, concluiu: false };
  const { finalizacao: completionLocal } = await finalizarFluxoDeAtendimento(db, {
    organizationId: args.organizationId,
    estado: stateLocal5,
    messageId: args.messageId ?? null,
  });
  return { estado: stateLocal5, concluiu: true, ...(completionLocal !== undefined ? { finalizacao: completionLocal } : {}) };
}


export function montarResumoDoRoteiro(stateLocal6: {
  nomeDoFluxo: string;
  checklist: ChecklistDeAtendimento;
  valores: Record<string, string>;
}): string {
  const rowsLocal2 = stateLocal6.checklist.passos
    .filter((p): p is Extract<PassoDeAtendimento, { kind: "collect" }> => p.kind === "collect")
    .map((p) => `${p.node.config.label}: ${stateLocal6.valores[p.node.config.key] ?? "(not answered)"}`);
  return `Roteiro "${stateLocal6.nomeDoFluxo}" — ${rowsLocal2.join("; ")}`.slice(0, 2000);
}


export async function finalizarFluxoDeAtendimento(
  db: BancoDoRoteiro,
  args: { organizationId: string; estado: EstadoDeAtendimento; messageId?: string | null },
): Promise<{ finalizacao?: EndFinish; proximoEnrollmentId: string | null }> {
  const { estado: stateLocal7 } = args;
  const fim = stateLocal7.checklist.fim.config.ao_finalizar;
  const exhaustedLocal = stateLocal7.situacao.esgotadas.map((n) => n.config.key);

  const r = await db.query(
    `update followup_enrollments
        set status = 'completed',
            outcome = $3,
            completed_at = now(),
            updated_at = now()
      where organization_id = $1 and id = $2 and status = 'coletando'`,
    [args.organizationId, stateLocal7.enrollment.id, exhaustedLocal.length > 0 ? "exhausted" : "converted"],
  );

  if ((r.rowCount ?? 0) === 0) {
    return { ...(fim !== undefined ? { finalizacao: fim } : {}), proximoEnrollmentId: null };
  }
  await registrarEventoDoRoteiro(db, {
    organizationId: args.organizationId,
    enrollmentId: stateLocal7.enrollment.id,
    tipo: "roteiro_concluido",
    nodeId: stateLocal7.checklist.fim.id,
    payload: exhaustedLocal.length > 0 ? { esgotadas: exhaustedLocal } : {},
  });

  let nextEnrollmentId: string | null = null;


  if (fim?.tipo === "proximo_fluxo" && fim.fluxo !== stateLocal7.enrollment.pointer_id) {
    nextEnrollmentId = await iniciarFluxoDeAtendimento(db, {
      organizationId: args.organizationId,
      contactId: stateLocal7.enrollment.contact_id,
      flowPointerId: fim.fluxo,
      origem: "encadeamento",
    });
    if (nextEnrollmentId !== null) {
      await registrarEventoDoRoteiro(db, {
        organizationId: args.organizationId,
        enrollmentId: stateLocal7.enrollment.id,
        tipo: "roteiro_encadeou",
        nodeId: stateLocal7.checklist.fim.id,
        payload: { proximo_fluxo: fim.fluxo, proximo_enrollment_id: nextEnrollmentId },
      });
    }
  }

  return { ...(fim !== undefined ? { finalizacao: fim } : {}), proximoEnrollmentId: nextEnrollmentId };
}


export function podeComecarParaOContato(
  settings: FlowGraph["settings"],
  alreadyCompleted: boolean,
): boolean {
  return !alreadyCompleted || settings?.pode_recomecar === true;
}


const alreadyCompletedSql = (parameterOfContact: string) => `exists (
         select 1 from followup_enrollments e
          where e.organization_id = p.organization_id
            and e.pointer_id = p.id
            and e.contact_id = ${parameterOfContact}
            and e.status = 'completed'
       ) as ja_concluiu`;


const lastBirthSql = (parameterOfContactLocal: string) => `(select max(e.started_at)
           from followup_enrollments e
          where e.organization_id = p.organization_id
            and e.pointer_id = p.id
            and e.contact_id = ${parameterOfContactLocal}) as ultimo_nascimento`;


interface ActiveScript {
  id: string;
  nome: string;
  graph: FlowGraph;

  jaConcluiu: boolean;

  ultimoNascimento: string | Date | null;
}


function inputAlreadySpent(ativo: ActiveScript, entrada: string | Date): boolean {
  // ponytail: o node-pg devolve `timestamptz` como Date; `Date.parse(Date)` passa
  // pelo toString() e perde o milissegundo (entrada e nascimento no mesmo segundo …
  const ms = (v: string | Date) => new Date(v).getTime();
  return ativo.ultimoNascimento !== null && ms(ativo.ultimoNascimento) > ms(entrada);
}


async function scriptsActiveOfCustomerService(
  db: BancoDoRoteiro,
  args: { organizationId: string; contactId: string },
): Promise<ActiveScript[]> {
  const { rows } = await db.query<{
    id: string;
    nome: string;
    graph: unknown;
    ja_concluiu: boolean;
    ultimo_nascimento: string | Date | null;
  }>(
    `select p.id, p.name as nome, v.graph,
       ${alreadyCompletedSql("$2")},
       ${lastBirthSql("$2")}
       from followup_flow_pointers p
       join followup_flow_versions v on v.id = p.active_version_id and v.organization_id = p.organization_id
      where p.organization_id = $1
        and p.surface = 'atendimento'
        and p.status = 'active'`,
    [args.organizationId, args.contactId],
  );
  const active: ActiveScript[] = [];
  for (const row of rows) {
    const parsed = flowGraphSchema.safeParse(row.graph);
    if (!parsed.success) continue;


    if (!podeComecarParaOContato(parsed.data.settings, row.ja_concluiu === true)) continue;
    active.push({
      id: row.id,
      nome: row.nome,
      graph: parsed.data,
      jaConcluiu: row.ja_concluiu === true,
      ultimoNascimento: row.ultimo_nascimento,
    });
  }
  return active;
}


function bestByTrigger(activeLocal: readonly ActiveScript[], texto: string | null): ActiveScript | null {
  if (!texto) return null;
  const flowsLocal: FluxoComGatilhos[] = [];
  for (const ativo of activeLocal) {
    const triggersLocal = ativo.graph.settings?.gatilhos ?? [];
    if (triggersLocal.length > 0) flowsLocal.push({ id: ativo.id, nome: ativo.nome, gatilhos: triggersLocal });
  }
  const bestLocal = melhorFluxoPorGatilho(flowsLocal, texto);
  return bestLocal === null ? null : (activeLocal.find((ativo) => ativo.id === bestLocal.id) ?? null);
}


function bestByStage(
  activeLocal2: readonly ActiveScript[],
  stage: string,
  entrada: string | Date,
): ActiveScript | null {
  const candidatesLocal = activeLocal2
    .filter((ativo) => (ativo.graph.settings?.etapas_do_funil ?? []).includes(stage))
    .filter((ativo) => !inputAlreadySpent(ativo, entrada))
    .sort((a, b) => a.nome.localeCompare(b.nome));
  return candidatesLocal[0] ?? null;
}

/**
 * O card do contato — a ETAPA em que ele está e a ENTRADA nela (`crm_leads`). O
 * card FECHADO (ganho ou perdido) não conta:
 */
async function readStageOfCard(
  db: BancoDoRoteiro,
  args: { organizationId: string; contactId: string },
): Promise<{ etapa: string | null; entrada: string | Date | null }> {
  const { rows } = await db.query<{
    stage_id: string | null;
    stage_changed_at: string | Date | null;
    created_at: string | Date | null;
  }>(
    `select stage_id, stage_changed_at, created_at
       from crm_leads
      where organization_id = $1 and contact_id = $2 and status = 'open'
      order by updated_at desc
         limit 1`,
    [args.organizationId, args.contactId],
  );
  const stageLocal = rows[0]?.stage_id ?? null;


  const entrada = rows[0]?.stage_changed_at ?? rows[0]?.created_at ?? null;
  return { etapa: stageLocal, entrada };
}


export async function escolherFluxoPeloGatilho(
  db: BancoDoRoteiro,
  args: { organizationId: string; contactId: string; texto: string | null },
): Promise<{ id: string; nome: string } | null> {
  if (!args.texto) return null;
  const selected = bestByTrigger(await scriptsActiveOfCustomerService(db, args), args.texto);
  return selected === null ? null : { id: selected.id, nome: selected.nome };
}


export async function escolherFluxoPelaEtapa(
  db: BancoDoRoteiro,
  args: { organizationId: string; contactId: string },
): Promise<{ id: string; nome: string } | null> {
  const { etapa: stageLocal2, entrada } = await readStageOfCard(db, args);


  if (stageLocal2 === null || entrada === null) return null;
  const selectedLocal = bestByStage(await scriptsActiveOfCustomerService(db, args), stageLocal2, entrada);
  return selectedLocal === null ? null : { id: selectedLocal.id, nome: selectedLocal.nome };
}


export async function escolherFluxoDoTurno(
  db: BancoDoRoteiro,
  args: { organizationId: string; contactId: string; texto: string | null },
): Promise<{ id: string; nome: string; origem: "gatilho" | "etapa" } | null> {
  let activeLocal3: ActiveScript[] | null = null;
  if (args.texto) {
    activeLocal3 = await scriptsActiveOfCustomerService(db, args);
    const byTrigger = bestByTrigger(activeLocal3, args.texto);
    if (byTrigger !== null) {
      return { id: byTrigger.id, nome: byTrigger.nome, origem: "gatilho" };
    }
  }
  const { etapa: stageLocal3, entrada } = await readStageOfCard(db, args);
  if (stageLocal3 === null || entrada === null) return null;


  activeLocal3 ??= await scriptsActiveOfCustomerService(db, args);
  const byStage = bestByStage(activeLocal3, stageLocal3, entrada);
  return byStage === null ? null : { id: byStage.id, nome: byStage.nome, origem: "etapa" };
}


export async function iniciarFluxoDeAtendimento(
  db: BancoDoRoteiro,
  args: {
    organizationId: string;
    contactId: string;
    flowPointerId: string;
    conversationId?: string | null;


    origem: "gatilho" | "roteador" | "encadeamento" | "automacao" | "etapa";
  },
): Promise<string | null> {
  const { rows } = await db.query<{
    active_version_id: string | null;
    graph: unknown;
    ja_concluiu: boolean;
  }>(
    `select p.active_version_id, v.graph,
       ${alreadyCompletedSql("$3")}
       from followup_flow_pointers p
       join followup_flow_versions v on v.id = p.active_version_id and v.organization_id = p.organization_id
      where p.organization_id = $1
        and p.id = $2
        and p.status = 'active'
        and p.surface = 'atendimento'`,
    [args.organizationId, args.flowPointerId, args.contactId],
  );
  const row = rows[0];
  if (!row || row.active_version_id === null) return null;

  const parsed = flowGraphSchema.safeParse(row.graph);
  if (!parsed.success) return null;
  if (!podeComecarParaOContato(parsed.data.settings, row.ja_concluiu === true)) return null;
  const checklist = mapearChecklist(parsed.data);
  if (!checklist.ok) return null;
  const start = parsed.data.nodes.find((n) => n.type === "trigger")?.id;
  if (start === undefined) return null;

  let enrollmentId: string | null;
  try {
    // `next_eval_at` NULO de propósito: 'coletando' é conduzido pelo turno e
    // não tem relógio (0394). Omitir a coluna daria o default `now()`.
    const { rows: created } = await db.query<{ id: string }>(
      `insert into followup_enrollments
          (organization_id, pointer_id, version_id, contact_id, conversation_id, current_node_id, status, next_eval_at)
       values ($1, $2, $3, $4, $5, $6, 'coletando', null)
       returning id`,
      [
        args.organizationId,
        args.flowPointerId,
        row.active_version_id,
        args.contactId,
        args.conversationId ?? null,
        start,
      ],
    );
    enrollmentId = created[0]?.id ?? null;
  } catch (err) {
    if ((err as { code?: string }).code === "23505") return null;
    throw err;
  }
  if (enrollmentId !== null) {


    if (hasQuestionInDeal(checklist.checklist)) {
      try {
        await resolveDealFromExecution(db, {
          organizationId: args.organizationId,
          contactId: args.contactId,
          enrollmentId,
        });
      } catch {
        // Sem log aqui de propósito: o chamador registra a falha do turno, e a
        // marcação é idempotente na leitura seguinte.
      }
    }
    await registrarEventoDoRoteiro(db, {
      organizationId: args.organizationId,
      enrollmentId,
      tipo: "roteiro_iniciado",
      nodeId: start,
      payload: { origem: args.origem },
    });
  }
  return enrollmentId;
}


export async function encerrarRoteirosVencidos(
  db: { rpc(fn: string, args: Record<string, unknown>): PromiseLike<{ data: unknown; error: { message: string } | null }> },
  limit = 200,
): Promise<number> {
  const { data, error } = await db.rpc("fn_encerrar_roteiros_vencidos", { p_limite: limit });
  if (error) throw new Error(error.message);
  return typeof data === "number" ? data : 0;
}
