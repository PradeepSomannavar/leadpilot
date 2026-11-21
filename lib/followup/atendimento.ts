/** Fluxo de ATENDIMENTO (surface `atendimento`) — checklist linear em tempo real. */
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

const MAX_PASSOS = 100;
const MAX_TENTATIVAS_PADRAO = 3;

/**
 * Lê a sequência de perguntas/skills do grafo, do gatilho até o Fim, seguindo
 * arestas `always`.
 */
export function mapearChecklist(graph: FlowGraph): ResultadoDoChecklist {
  const gatilhos = graph.nodes.filter((n) => n.type === "trigger");
  if (gatilhos.length !== 1) {
    return { ok: false, erro: "the flow needs exactly one start node" };
  }

  const porId = new Map(graph.nodes.map((n) => [n.id, n]));
  const saidas = new Map<string, typeof graph.edges>();
  for (const e of graph.edges) {
    const lista = saidas.get(e.source) ?? [];
    lista.push(e);
    saidas.set(e.source, lista);
  }

  const passos: PassoDeAtendimento[] = [];
  const visitados = new Set<string>();
  let atual: FlowNode | undefined = gatilhos[0];

  while (atual !== undefined) {
    if (visitados.has(atual.id)) return { ok: false, erro: "the flow has a cycle" };
    visitados.add(atual.id);
    if (visitados.size > MAX_PASSOS) return { ok: false, erro: "the flow is too long" };

    if (atual.type === "collect") {
      passos.push({ kind: "collect", node: atual });
    } else if (atual.type === "skill") {
      passos.push({ kind: "skill", node: atual });
    } else if (atual.type === "end") {
      return { ok: true, checklist: { passos, fim: atual } };
    } else if (atual.type !== "trigger") {
      return {
        ok: false,
        erro: `the node "${atual.label}" (${atual.type}) isn't part of the support script — use questions, skills and the end`,
      };
    }

    const arestas = saidas.get(atual.id) ?? [];
    if (arestas.length === 0) return { ok: false, erro: `the node "${atual.label}" has no exit` };
    if (arestas.length > 1) {
      return { ok: false, erro: "branching isn't supported in the support flow in this version" };
    }
    const aresta = arestas[0]!;
    if (aresta.condition.type !== "always") {
      return { ok: false, erro: "in the support script, steps are linked directly (without a condition)" };
    }
    atual = porId.get(aresta.target);
  }

  return { ok: false, erro: "the flow doesn't end at an End node" };
}

export interface SituacaoDoChecklist {
  /** Perguntas sem valor e ainda com tentativas disponíveis — o que perguntar. */
  pendentes: Array<Extract<FlowNode, { type: "collect" }>>;
  /** Só as obrigatórias nessa condição — o que impede a conclusão. */
  obrigatoriosPendentes: Array<Extract<FlowNode, { type: "collect" }>>;
  /** Perguntas encerradas por não resposta (atingiram o teto de tentativas). */
  esgotadas: Array<Extract<FlowNode, { type: "collect" }>>;
  /** Nomes das skills que o fluxo puxa em paralelo. */
  skills: string[];
  /** true = não falta nenhum obrigatório (preenchido ou esgotado). */
  completo: boolean;
}

export function situacaoDoChecklist(
  checklist: ChecklistDeAtendimento,
  valores: ReadonlySet<string>,
  opts: { tentativas?: Record<string, number>; maxTentativas?: number } = {},
): SituacaoDoChecklist {
  const tentativas = opts.tentativas ?? {};
  const maxTentativas = opts.maxTentativas ?? MAX_TENTATIVAS_PADRAO;
  const pendentes: SituacaoDoChecklist["pendentes"] = [];
  const obrigatoriosPendentes: SituacaoDoChecklist["obrigatoriosPendentes"] = [];
  const esgotadas: SituacaoDoChecklist["esgotadas"] = [];
  const skills: string[] = [];

  for (const passo of checklist.passos) {
    if (passo.kind === "skill") {
      skills.push(passo.node.config.skill_name);
      continue;
    }
    const key = passo.node.config.key;
    if (valores.has(key)) continue;
    if ((tentativas[key] ?? 0) >= maxTentativas) {
      esgotadas.push(passo.node);
      continue;
    }
    pendentes.push(passo.node);
    if (passo.node.config.required) obrigatoriosPendentes.push(passo.node);
  }

  return {
    pendentes,
    obrigatoriosPendentes,
    esgotadas,
    skills,
    // O fluxo percorre TODOS os passos, inclusive os opcionais: `completo` só
    // quando não há mais nada a perguntar.
    completo: pendentes.length === 0,
  };
}
/** O nó `collect` de uma chave, ou `null` se a chave não pertence ao fluxo. */
export function campoPorChave(
  checklist: ChecklistDeAtendimento,
  key: string,
): Extract<FlowNode, { type: "collect" }> | null {
  for (const passo of checklist.passos) {
    if (passo.kind === "collect" && passo.node.config.key === key) return passo.node;
  }
  return null;
}

function normalizarTexto(s: string): string {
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

/**
 * Qual fluxo LIGA por palavra-gatilho (entrada pelo motor, sem modelo). Ganha o
 * que tiver MAIS gatilhos presentes na mensagem;
 */
export function melhorFluxoPorGatilho(
  fluxos: readonly FluxoComGatilhos[],
  texto: string,
): FluxoComGatilhos | null {
  const alvo = normalizarTexto(texto);
  if (alvo === "") return null;
  let melhor: FluxoComGatilhos | null = null;
  let melhorHits = 0;
  for (const f of fluxos) {
    const hits = f.gatilhos.filter((g) => {
      const ng = normalizarTexto(g);
      return ng !== "" && alvo.includes(ng);
    }).length;
    if (hits > melhorHits) {
      melhor = f;
      melhorHits = hits;
    }
  }
  return melhor;
}

// Onde cada coisa mora (port do #1130 — plano 2026-09-23, D1–D4)

/** Os tipos de evento do roteiro em `followup_enrollment_events.event_type`. */
export const EVENTOS_DO_ROTEIRO = [
  "roteiro_iniciado",
  "roteiro_mensagem",
  "roteiro_resposta",
  "roteiro_fora_do_fluxo",
  "roteiro_tentativa",
  "roteiro_pergunta_feita",
  "roteiro_concluido",
  "roteiro_encadeou",
  // Emitido só pelo banco hoje: a fusão por nono dígito encerra o roteiro vivo
  // excedente (baseline, bloco da 0198). O PR 2 o usa no handoff e na expiração.
  "roteiro_cancelado",
  // Emitido pelo banco (`fn_encerrar_roteiros_vencidos`, 0397): o prazo venceu.
  "roteiro_expirado",
  // O VÍNCULO da execução com um card do negócio (#3363), gravado uma vez no
  // início:
  "roteiro_negocio",
] as const;
export type EventoDoRoteiro = (typeof EVENTOS_DO_ROTEIRO)[number];

/**
 * O que um evento do roteiro pode carregar. Não há campo para o VALOR de
 * propósito:
 */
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

/**
 * O que a IA precisa saber sobre o NEGÓCIO desta execução (#3363), quando
 * alguma pergunta do roteiro grava no card.
 */
function linhasDoNegocio(negocio: VinculoDoNegocio | undefined): string[] {
  if (negocio === undefined) return [];
  if (negocio.tipo === "fixado") {
    const nome = negocio.titulo === null ? "of this run" : `"${negocio.titulo}"`;
    return [
      `The answers to the deal questions go to the ${nome} card — the link for this run. Don't save them to another deal or ask the customer to confirm which one it is.`,
    ];
  }
  if (negocio.tipo === "ambiguo") {
    const titulos = negocio.candidatos
      .map((c) => (c.titulo === null || c.titulo.trim() === "" ? "untitled" : c.titulo))
      .join(", ");
    return [
      `This contact has ${negocio.candidatos.length} open deals (${titulos}) and this run isn't linked to one yet: don't ask or record the deal answers — a person from the team chooses the deal on the contact's profile.`,
    ];
  }
  return [
    "This contact has no open deal: the deal questions have nowhere to be saved. Don't save this data on the contact's profile and don't make up a deal — the question stays pending until one is opened.",
  ];
}

/**
 * Bloco injetado no contexto do turno. Só existe quando o roteiro está em
 * andamento (enrollment 'coletando') — sem roteiro, nada disto vai à IA.
 */
export function renderBlocoDeAtendimento(
  estado: EstadoDeAtendimento,
  finalizacao?: EndFinish,
): string {
  // O "passa-bastão" do roteiro ANTERIOR (quando este foi encadeado): o que já
  // foi respondido não se repergunta, e o próximo passo da venda começa daqui.
  const contexto =
    estado.notaAnterior !== undefined && estado.notaAnterior.length > 0
      ? `Context from the previous conversation: ${estado.notaAnterior}

`
      : "";

  if (estado.situacao.pendentes.length === 0) {
    const nota =
      finalizacao?.tipo === "skill"
        ? `The script is complete. Now pull the skill ${finalizacao.skill_name}.`
        : "The script is complete — carry on the conversation normally.";
    return `${contexto}## Support script — ${estado.nomeDoFluxo}
${nota}`;
  }

  const linhas = estado.situacao.pendentes.map((n) => {
    const cfg = n.config;
    const obrig = cfg.required ? "obrigatória" : "opcional";
    const opcoes =
      cfg.type === "select" && (cfg.options?.length ?? 0) > 0
        ? ` Options: ${cfg.options!.join(", ")}.`
        : "";
    const sugerida = cfg.question ? ` Suggested question: "${cfg.question}".` : "";
    return `- ${cfg.label} (${obrig}).${opcoes}${sugerida}`;
  });

  return [
    `${contexto}## Active support script — ${estado.nomeDoFluxo}`,
    "This script was triggered and needs to be completed. Serve the customer FIRST; fit in at most ONE question per reply, when there's an opening.",
    "The system records what the customer answers on its own. Don't ask again what they already said and don't ask them to confirm.",
    `An unanswered question can be repeated at most ${estado.maxTentativas} time(s); after that, stop asking it.`,
    ...linhasDoNegocio(estado.negocio),
    "Pending questions, in order:",
    ...linhas,
  ].join("\n");
}

// Banco

/** O mínimo do `pg.Pool` que o roteiro usa — o teste injeta um dublê. */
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
  /**
   * Valor atual de cada chave do checklist — lido na FONTE da própria pergunta:
   * `contacts.custom_fields` para `destino:
   */
  valores: Record<string, string>;
  /**
   * O NEGÓCIO desta execução (#3363) — só existe quando alguma pergunta grava
   * no card.
   */
  negocio?: VinculoDoNegocio;
  tentativas: Record<string, number>;
  /**
   * Chaves das perguntas que JÁ FORAM FEITAS ao cliente nesta execução (evento
   * `roteiro_pergunta_feita`).
   */
  perguntasFeitas: ReadonlySet<string>;
  maxTentativas: number;
  situacao: SituacaoDoChecklist;
  /**
   * Resumo do roteiro ANTERIOR do mesmo contato, montado dos campos (D4). É o
   * passa-bastão do encadeamento: o próximo passo não repergunta nem recomeça.
   */
  notaAnterior?: string;
}

/** O valor de um campo personalizado como texto — ou `null` se não há o que ler. */
function comoTexto(v: unknown): string | null {
  if (typeof v === "string") return v.trim() === "" ? null : v.trim();
  if (typeof v === "number" && Number.isFinite(v)) return String(v);
  if (typeof v === "boolean") return v ? "true" : "false";
  return null;
}

/** Um `custom_fields` que veio torto (null, array, string) vira objeto vazio. */
function comoObjeto(v: unknown): Record<string, unknown> {
  return v !== null && typeof v === "object" && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : {};
}

/** PARA ONDE A RESPOSTA DESTA PERGUNTA VAI (#3363). */
export type { DestinoDaResposta };

/** A ausência da chave é `contato` — o comportamento de antes, sem exceção. */
export function destinoDaResposta(
  config: Extract<FlowNode, { type: "collect" }>["config"],
): DestinoDaResposta {
  return config.destino === "negocio" ? "negocio" : "contato";
}

/** Alguma pergunta desta lista grava no NEGÓCIO? Só aí o card é lido (custo). */
function temPerguntaNoNegocio(checklist: ChecklistDeAtendimento): boolean {
  return checklist.passos.some(
    (p) => p.kind === "collect" && destinoDaResposta(p.node.config) === "negocio",
  );
}

/**
 * Os valores das chaves do checklist. Cada pergunta lê na SUA fonte: `contato`
 * no primeiro `custom_fields`, `negocio` no segundo (o do card).
 */
export function valoresDoChecklist(
  checklist: ChecklistDeAtendimento,
  customFields: unknown,
  customFieldsDoNegocio: unknown = {},
): Record<string, string> {
  const cf = comoObjeto(customFields);
  const cfNegocio = comoObjeto(customFieldsDoNegocio);
  const valores: Record<string, string> = {};
  for (const passo of checklist.passos) {
    if (passo.kind !== "collect") continue;
    const fonte = destinoDaResposta(passo.node.config) === "negocio" ? cfNegocio : cf;
    const texto = comoTexto(fonte[passo.node.config.key]);
    if (texto !== null) valores[passo.node.config.key] = texto;
  }
  return valores;
}

async function lerCamposDoContato(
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

/** O CARD DO VÍNCULO — `custom_fields` do negócio que a execução fixou (#3363). */
async function lerCamposDoNegocio(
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

/** Resolve — e FIXA — o negócio DESTA execução (#3363). */
async function resolverNegocioDaExecucao(
  db: BancoDoRoteiro,
  args: { organizationId: string; contactId: string; enrollmentId: string },
): Promise<VinculoDoNegocio> {
  const candidatos = await lerCandidatosAoNegocio(db, args);
  const fixado = await lerNegocioFixado(db, {
    organizationId: args.organizationId,
    enrollmentId: args.enrollmentId,
  });
  if (fixado !== null) {
    return {
      tipo: "fixado",
      leadId: fixado,
      titulo: candidatos.find((c) => c.id === fixado)?.titulo ?? null,
    };
  }
  const resolvido = resolverVinculoDoNegocio(candidatos);
  if (resolvido.tipo !== "fixado") return resolvido;
  const vencedor = await fixarNegocioDoRoteiro(db, {
    organizationId: args.organizationId,
    enrollmentId: args.enrollmentId,
    leadId: resolvido.leadId,
  });
  return {
    tipo: "fixado",
    leadId: vencedor,
    titulo: candidatos.find((c) => c.id === vencedor)?.titulo ?? null,
  };
}

/**
 * Roteiro EM ANDAMENTO de um contato (enrollment 'coletando' de um pointer
 * `atendimento` ativo). `null` quando não há roteiro ou o grafo é irrecuperável.
 */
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

  const camposDoContato = await lerCamposDoContato(db, args.organizationId, args.contactId);
  // O NEGÓCIO só é resolvido quando alguma pergunta grava nele (#3363): um
  // roteiro inteiro `contato` — hoje, todo — não paga consulta nenhuma.
  let negocio: VinculoDoNegocio | undefined;
  let camposDoNegocio: unknown = {};
  if (temPerguntaNoNegocio(checklist.checklist)) {
    negocio = await resolverNegocioDaExecucao(db, {
      organizationId: args.organizationId,
      contactId: args.contactId,
      enrollmentId: row.id,
    });
    if (negocio.tipo === "fixado") {
      camposDoNegocio = await lerCamposDoNegocio(db, {
        organizationId: args.organizationId,
        leadId: negocio.leadId,
      });
    }
  }
  const valores = valoresDoChecklist(checklist.checklist, camposDoContato, camposDoNegocio);

  const { rows: contagem } = await db.query<{ tipo: string; campo: string | null; n: number }>(
    `select event_type as tipo, payload->>'campo' as campo, count(*)::int as n
       from followup_enrollment_events
      where organization_id = $1 and enrollment_id = $2
        and event_type in ('roteiro_tentativa', 'roteiro_pergunta_feita')
      group by 1, 2`,
    [args.organizationId, row.id],
  );
  const tentativas: Record<string, number> = {};
  const perguntasFeitas = new Set<string>();
  for (const c of contagem) {
    if (!c.campo) continue;
    if (c.tipo === "roteiro_pergunta_feita") perguntasFeitas.add(c.campo);
    else tentativas[c.campo] = c.n;
  }

  const maxTentativas = parsed.data.settings?.max_tentativas_pergunta ?? MAX_TENTATIVAS_PADRAO;
  const notaAnterior = await resumoDoRoteiroAnterior(db, {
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
    valores,
    ...(negocio !== undefined ? { negocio } : {}),
    tentativas,
    perguntasFeitas,
    maxTentativas,
    situacao: situacaoDoChecklist(checklist.checklist, new Set(Object.keys(valores)), {
      tentativas,
      maxTentativas,
    }),
    ...(notaAnterior !== null ? { notaAnterior } : {}),
  };
}

/** Resumo, montado dos campos, do último roteiro CONCLUÍDO do contato. */
async function resumoDoRoteiroAnterior(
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
  const valores = valoresDoChecklist(
    checklist.checklist,
    await lerCamposDoContato(db, args.organizationId, args.contactId),
  );
  return montarResumoDoRoteiro({ nomeDoFluxo: row.nome, checklist: checklist.checklist, valores });
}

/** Grava a resposta NORMALIZADA no campo personalizado do contato. */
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
  const gravou = (r.rowCount ?? 0) > 0;
  if (!gravou) return false;

  // A resposta a "quantos km?" pelo WhatsApp cai aqui. Com o km no card
  // e a data de retirada ao lado, a conta do passo 2 (ritmo → marco de 10 mil → …
  try {
    const armacao = await armarProximaRevisaoPeloFluxo(db, {
      organizationId: args.organizationId,
      leadId: args.leadId,
      campoGravado: args.campo,
    });
    if (armacao.status === "falhou") {
      logger.warn("[followup.atendimento] revisão por km não foi armada", {
        organization_id: args.organizationId,
        lead_id: args.leadId,
        motivo: armacao.motivo,
        detalhe: armacao.detalhe,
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

/**
 * A gravação no destino que a PERGUNTA declara (#3363). `contato` é a chamada
 * de sempre, byte a byte;
 */
async function gravarResposta(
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

/**
 * Reivindica a mensagem para este roteiro (`roteiro_msg:<id>` no índice único
 * de eventos).
 */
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

/** Uma mensagem do cliente como o roteiro a lê; `texto: null` = mídia sem leitura. */
export interface MensagemDoLote {
  id: string;
  texto: string | null;
}

/**
 * O LOTE que este turno responde, como o ROTEIRO o lê: a mensagem pinada no
 * job e as que chegaram depois dela na mesma conversa (o drain junta uma rajada …
 */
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
    const partes = [row.body, row.media_derived_text]
      .map((p) => (p ?? "").trim())
      .filter((p) => p !== "");
    return { id: row.id, texto: partes.length === 0 ? null : partes.join("\n") };
  });
}

/**
 * Marca o turno: soma uma tentativa na PRÓXIMA pergunta pendente e, se com isso
 * ela esgotou, recalcula a situação e conclui quando não sobra pendente.
 */
export async function registrarTentativaDoTurno(
  db: BancoDoRoteiro,
  args: { organizationId: string; estado: EstadoDeAtendimento; messageId?: string | null },
): Promise<{ estado: EstadoDeAtendimento; concluiu: boolean }> {
  const { estado } = args;
  const primeira = estado.situacao.pendentes[0];
  if (!primeira) return { estado, concluiu: estado.situacao.completo };

  await registrarEventoDoRoteiro(db, {
    organizationId: args.organizationId,
    enrollmentId: estado.enrollment.id,
    tipo: "roteiro_tentativa",
    nodeId: primeira.id,
    payload: { campo: primeira.config.key },
  });

  const tentativas = {
    ...estado.tentativas,
    [primeira.config.key]: (estado.tentativas[primeira.config.key] ?? 0) + 1,
  };
  const atualizado = recomputarSituacao(estado, new Set(Object.keys(estado.valores)), tentativas);
  if (!atualizado.situacao.completo) return { estado: atualizado, concluiu: false };
  await finalizarFluxoDeAtendimento(db, {
    organizationId: args.organizationId,
    estado: atualizado,
    messageId: args.messageId ?? null,
  });
  return { estado: atualizado, concluiu: true };
}

/** Recalcula a situação do checklist preservando o resto do estado. */
function recomputarSituacao(
  estado: EstadoDeAtendimento,
  valores: ReadonlySet<string>,
  tentativas: Record<string, number> = estado.tentativas,
): EstadoDeAtendimento {
  return {
    ...estado,
    tentativas,
    situacao: situacaoDoChecklist(estado.checklist, valores, {
      tentativas,
      maxTentativas: estado.maxTentativas,
    }),
  };
}

/** O campo pendente como a captura determinística o enxerga. */
function comoCampoParaCaptura(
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
  /** true = o roteiro concluiu neste processamento. */
  concluiu: boolean;
  /** Ação de finalização, quando concluiu. */
  finalizacao?: EndFinish;
}

/** Processa o INBOUND contra o roteiro antes de o modelo rodar: */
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
  const { estado } = args;
  const contactId = estado.enrollment.contact_id;

  if (args.messageId !== undefined && args.messageId !== null) {
    const primeiraVez = await reivindicarMensagemDoRoteiro(db, {
      organizationId: args.organizationId,
      enrollmentId: estado.enrollment.id,
      messageId: args.messageId,
    });
    if (!primeiraVez) return { estado, concluiu: false };
  }

  // MÚLTIPLAS respostas do validador (e correções), em QUALQUER ordem: o
  // cliente costuma responder a várias perguntas na mesma mensagem.
  if (args.validacoes !== undefined && args.validacoes.length > 0) {
    const valoresNovos: Record<string, string> = { ...estado.valores };
    let aplicou = false;
    for (const v of args.validacoes) {
      const node = campoPorChave(estado.checklist, v.campo);
      if (node === null) continue;
      const ehPendente = estado.situacao.pendentes.some((n) => n.config.key === v.campo);
      const ehCorrecao =
        !ehPendente && node.config.permite_correcao && estado.valores[v.campo] !== undefined;
      // RESPOSTA TARDIA: a pergunta foi encerrada por não resposta (teto), mas o
      // cliente finalmente a informou.
      const ehEsgotada =
        !ehPendente && estado.situacao.esgotadas.some((n) => n.config.key === v.campo);
      if (!ehPendente && !ehCorrecao && !ehEsgotada) continue;
      // NO-OP: o valor não mudou — não é resposta nova.
      if (v.valor === "" || v.valor === (valoresNovos[v.campo] ?? "")) continue;
      const gravou = await gravarResposta(db, {
        organizationId: args.organizationId,
        contactId,
        campo: v.campo,
        valor: v.valor,
        destino: destinoDaResposta(node.config),
        negocio: estado.negocio,
      });
      if (!gravou) continue;
      await registrarEventoDoRoteiro(db, {
        organizationId: args.organizationId,
        enrollmentId: estado.enrollment.id,
        tipo: "roteiro_resposta",
        nodeId: node.id,
        payload: { campo: v.campo, origem: "validador", ...(ehCorrecao ? { correcao: true } : {}) },
      });
      valoresNovos[v.campo] = v.valor;
      aplicou = true;
    }
    if (!aplicou) return { estado, concluiu: false };
    return concluirSeCompleto(db, args, recomputarSituacao({ ...estado, valores: valoresNovos }, new Set(Object.keys(valoresNovos))));
  }

  const primeiro = estado.situacao.pendentes[0];
  // Nada pendente = o roteiro já está completo (os valores chegaram por outra
  // via, ex.: o contato já tinha o campo).
  if (primeiro === undefined) {
    return estado.situacao.completo ? concluirSeCompleto(db, args, estado) : { estado, concluiu: false };
  }

  const leitura = classificarInbound(comoCampoParaCaptura(primeiro), args.texto);
  // Pergunta que NÃO foi feita não é a pergunta atual: a mensagem não é
  // resposta a ela (nem desvio dela), e não conta tentativa.
  if (!estado.perguntasFeitas.has(primeiro.config.key)) {
    if (leitura.resultado !== "respondeu" || primeiro.config.type === "boolean") {
      return { estado, concluiu: false };
    }
  }

  if (leitura.resultado === "desviou") {
    await registrarEventoDoRoteiro(db, {
      organizationId: args.organizationId,
      enrollmentId: estado.enrollment.id,
      tipo: "roteiro_fora_do_fluxo",
      nodeId: primeiro.id,
      payload: { campo: primeiro.config.key },
    });
    return { estado, concluiu: false };
  }

  if (leitura.resultado === "respondeu") {
    const gravou = await gravarResposta(db, {
      organizationId: args.organizationId,
      contactId,
      campo: primeiro.config.key,
      valor: leitura.captura.valor,
      destino: destinoDaResposta(primeiro.config),
      negocio: estado.negocio,
    });
    if (!gravou) return { estado, concluiu: false };
    await registrarEventoDoRoteiro(db, {
      organizationId: args.organizationId,
      enrollmentId: estado.enrollment.id,
      tipo: "roteiro_resposta",
      nodeId: primeiro.id,
      payload: { campo: primeiro.config.key, origem: "captura" },
    });
    const valores = { ...estado.valores, [primeiro.config.key]: leitura.captura.valor };
    return concluirSeCompleto(db, args, recomputarSituacao({ ...estado, valores }, new Set(Object.keys(valores))));
  }

  // `ignorou` ou `nao_identificado`: a pergunta segue pendente e o turno conta
  // como tentativa (o teto é o freio contra a pergunta infinita).
  const r = await registrarTentativaDoTurno(db, {
    organizationId: args.organizationId,
    estado,
    messageId: args.messageId ?? null,
  });
  return r.concluiu
    ? { estado: r.estado, concluiu: true, ...finalizacaoDe(r.estado) }
    : { estado: r.estado, concluiu: false };
}

function finalizacaoDe(estado: EstadoDeAtendimento): { finalizacao?: EndFinish } {
  const fim = estado.checklist.fim.config.ao_finalizar;
  return fim !== undefined ? { finalizacao: fim } : {};
}

async function concluirSeCompleto(
  db: BancoDoRoteiro,
  args: { organizationId: string; messageId?: string | null },
  estado: EstadoDeAtendimento,
): Promise<ResultadoDoInbound> {
  if (!estado.situacao.completo) return { estado, concluiu: false };
  const { finalizacao } = await finalizarFluxoDeAtendimento(db, {
    organizationId: args.organizationId,
    estado,
    messageId: args.messageId ?? null,
  });
  return { estado, concluiu: true, ...(finalizacao !== undefined ? { finalizacao } : {}) };
}

/**
 * RESUMO do roteiro, montado dos campos — o que a tela mostra e o que o
 * próximo roteiro lê (D4:
 */
export function montarResumoDoRoteiro(estado: {
  nomeDoFluxo: string;
  checklist: ChecklistDeAtendimento;
  valores: Record<string, string>;
}): string {
  const linhas = estado.checklist.passos
    .filter((p): p is Extract<PassoDeAtendimento, { kind: "collect" }> => p.kind === "collect")
    .map((p) => `${p.node.config.label}: ${estado.valores[p.node.config.key] ?? "(not answered)"}`);
  return `Roteiro "${estado.nomeDoFluxo}" — ${linhas.join("; ")}`.slice(0, 2000);
}

/**
 * Fecha o roteiro: grava o desfecho, emite o evento final e — se o Fim pedir
 * `ao_finalizar:
 */
export async function finalizarFluxoDeAtendimento(
  db: BancoDoRoteiro,
  args: { organizationId: string; estado: EstadoDeAtendimento; messageId?: string | null },
): Promise<{ finalizacao?: EndFinish; proximoEnrollmentId: string | null }> {
  const { estado } = args;
  const fim = estado.checklist.fim.config.ao_finalizar;
  const esgotadas = estado.situacao.esgotadas.map((n) => n.config.key);

  const r = await db.query(
    `update followup_enrollments
        set status = 'completed',
            outcome = $3,
            completed_at = now(),
            updated_at = now()
      where organization_id = $1 and id = $2 and status = 'coletando'`,
    [args.organizationId, estado.enrollment.id, esgotadas.length > 0 ? "exhausted" : "converted"],
  );
  // Outro processamento já fechou (turno concorrente): não emite nem encadeia de novo.
  if ((r.rowCount ?? 0) === 0) {
    return { ...(fim !== undefined ? { finalizacao: fim } : {}), proximoEnrollmentId: null };
  }
  await registrarEventoDoRoteiro(db, {
    organizationId: args.organizationId,
    enrollmentId: estado.enrollment.id,
    tipo: "roteiro_concluido",
    nodeId: estado.checklist.fim.id,
    payload: esgotadas.length > 0 ? { esgotadas } : {},
  });

  let proximoEnrollmentId: string | null = null;
  // Autoencadeamento (roteiro → ele mesmo) é ignorado: seria laço sem fim. Um
  // vínculo A→B→A é configuração do dono e só avança um passo por turno.
  if (fim?.tipo === "proximo_fluxo" && fim.fluxo !== estado.enrollment.pointer_id) {
    proximoEnrollmentId = await iniciarFluxoDeAtendimento(db, {
      organizationId: args.organizationId,
      contactId: estado.enrollment.contact_id,
      flowPointerId: fim.fluxo,
      origem: "encadeamento",
    });
    if (proximoEnrollmentId !== null) {
      await registrarEventoDoRoteiro(db, {
        organizationId: args.organizationId,
        enrollmentId: estado.enrollment.id,
        tipo: "roteiro_encadeou",
        nodeId: estado.checklist.fim.id,
        payload: { proximo_fluxo: fim.fluxo, proximo_enrollment_id: proximoEnrollmentId },
      });
    }
  }

  return { ...(fim !== undefined ? { finalizacao: fim } : {}), proximoEnrollmentId };
}

/**
 * Um roteiro que este contato JÁ concluiu só começa de novo se o próprio
 * roteiro permitir (`settings.pode_recomecar`, padrão não). Contribuição de
 */
export function podeComecarParaOContato(
  settings: FlowGraph["settings"],
  jaConcluiu: boolean,
): boolean {
  return !jaConcluiu || settings?.pode_recomecar === true;
}

/** `exists` do enrollment CONCLUÍDO do roteiro `p` para o contato no parâmetro dado. */
const jaConcluiuSql = (parametroDoContato: string) => `exists (
         select 1 from followup_enrollments e
          where e.organization_id = p.organization_id
            and e.pointer_id = p.id
            and e.contact_id = ${parametroDoContato}
            and e.status = 'completed'
       ) as ja_concluiu`;

/**
 * O NASCIMENTO mais recente de um enrollment DESTE roteiro para o contato — a
 * data que responde "depois da entrada do card na etapa?" (#2630, revisão do …
 */
const ultimoNascimentoSql = (parametroDoContato: string) => `(select max(e.started_at)
           from followup_enrollments e
          where e.organization_id = p.organization_id
            and e.pointer_id = p.id
            and e.contact_id = ${parametroDoContato}) as ultimo_nascimento`;

/** Um roteiro ATIVO de atendimento, já com o grafo da versão publicada. */
interface RoteiroAtivo {
  id: string;
  nome: string;
  graph: FlowGraph;
  /** O contato JÁ concluiu este roteiro (quem decide se ele volta é `pode_recomecar`). */
  jaConcluiu: boolean;
  /** `started_at` do enrollment mais recente deste roteiro para o contato, ou `null`. */
  ultimoNascimento: string | Date | null;
}

/**
 * A entrada do card na etapa já foi GASTA por este roteiro? Quem nasceu depois
 * da entrada JÁ É a resposta dela — não importa por qual porta ele nasceu …
 */
function entradaJaGasta(ativo: RoteiroAtivo, entrada: string | Date): boolean {
  // ponytail: o node-pg devolve `timestamptz` como Date; `Date.parse(Date)` passa
  // pelo toString() e perde o milissegundo (entrada e nascimento no mesmo segundo …
  const ms = (v: string | Date) => new Date(v).getTime();
  return ativo.ultimoNascimento !== null && ms(ativo.ultimoNascimento) > ms(entrada);
}

/**
 * Os roteiros de atendimento ATIVOS da organização, com o grafo, o `ja_concluiu`
 * do contato e o NASCIMENTO do enrollment mais recente.
 */
async function roteirosAtivosDeAtendimento(
  db: BancoDoRoteiro,
  args: { organizationId: string; contactId: string },
): Promise<RoteiroAtivo[]> {
  const { rows } = await db.query<{
    id: string;
    nome: string;
    graph: unknown;
    ja_concluiu: boolean;
    ultimo_nascimento: string | Date | null;
  }>(
    `select p.id, p.name as nome, v.graph,
       ${jaConcluiuSql("$2")},
       ${ultimoNascimentoSql("$2")}
       from followup_flow_pointers p
       join followup_flow_versions v on v.id = p.active_version_id and v.organization_id = p.organization_id
      where p.organization_id = $1
        and p.surface = 'atendimento'
        and p.status = 'active'`,
    [args.organizationId, args.contactId],
  );
  const ativos: RoteiroAtivo[] = [];
  for (const row of rows) {
    const parsed = flowGraphSchema.safeParse(row.graph);
    if (!parsed.success) continue;
    // O roteiro que o contato já concluiu e não pode recomeçar sai da disputa
    // AQUI, e não só no `iniciarFluxoDeAtendimento`:
    if (!podeComecarParaOContato(parsed.data.settings, row.ja_concluiu === true)) continue;
    ativos.push({
      id: row.id,
      nome: row.nome,
      graph: parsed.data,
      jaConcluiu: row.ja_concluiu === true,
      ultimoNascimento: row.ultimo_nascimento,
    });
  }
  return ativos;
}

/** O roteiro que LIGA pela palavra do cliente, entre os ativos JÁ lidos. */
function melhorPeloGatilho(ativos: readonly RoteiroAtivo[], texto: string | null): RoteiroAtivo | null {
  if (!texto) return null;
  const fluxos: FluxoComGatilhos[] = [];
  for (const ativo of ativos) {
    const gatilhos = ativo.graph.settings?.gatilhos ?? [];
    if (gatilhos.length > 0) fluxos.push({ id: ativo.id, nome: ativo.nome, gatilhos });
  }
  const melhor = melhorFluxoPorGatilho(fluxos, texto);
  return melhor === null ? null : (ativos.find((ativo) => ativo.id === melhor.id) ?? null);
}

/**
 * O roteiro que LIGA pela etapa do card do contato, entre os ativos JÁ lidos. O
 * ⚠️ EMPATE:
 */
function melhorPelaEtapa(
  ativos: readonly RoteiroAtivo[],
  etapa: string,
  entrada: string | Date,
): RoteiroAtivo | null {
  const candidatos = ativos
    .filter((ativo) => (ativo.graph.settings?.etapas_do_funil ?? []).includes(etapa))
    .filter((ativo) => !entradaJaGasta(ativo, entrada))
    .sort((a, b) => a.nome.localeCompare(b.nome));
  return candidatos[0] ?? null;
}

/**
 * O card do contato — a ETAPA em que ele está e a ENTRADA nela (`crm_leads`). O
 * card FECHADO (ganho ou perdido) não conta:
 */
async function lerEtapaDoCard(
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
  const etapa = rows[0]?.stage_id ?? null;
  // A ENTRADA nesta etapa. Sem data de entrada não há evento que ligue a etapa
  // (linha legada sem carimbo e sem criação legível):
  const entrada = rows[0]?.stage_changed_at ?? rows[0]?.created_at ?? null;
  return { etapa, entrada };
}

/**
 * ENTRADA POR GATILHO (motor): entre os roteiros ativos, qual LIGA pela
 * mensagem do cliente (palavra-gatilho). Independe do modelo e do roteador.
 */
export async function escolherFluxoPeloGatilho(
  db: BancoDoRoteiro,
  args: { organizationId: string; contactId: string; texto: string | null },
): Promise<{ id: string; nome: string } | null> {
  if (!args.texto) return null;
  const escolhido = melhorPeloGatilho(await roteirosAtivosDeAtendimento(db, args), args.texto);
  return escolhido === null ? null : { id: escolhido.id, nome: escolhido.nome };
}

/**
 * ENTRADA POR ETAPA DO FUNIL (motor): entre os roteiros ativos, qual LIGA porque
 * o card do contato ENTROU numa etapa listada em `settings.etapas_do_funil` …
 */
export async function escolherFluxoPelaEtapa(
  db: BancoDoRoteiro,
  args: { organizationId: string; contactId: string },
): Promise<{ id: string; nome: string } | null> {
  const { etapa, entrada } = await lerEtapaDoCard(db, args);
  // Contato sem card aberto (ou card sem etapa): nenhuma etapa liga — e nenhuma
  // consulta de roteiro é feita à toa.
  if (etapa === null || entrada === null) return null;
  const escolhido = melhorPelaEtapa(await roteirosAtivosDeAtendimento(db, args), etapa, entrada);
  return escolhido === null ? null : { id: escolhido.id, nome: escolhido.nome };
}

/** AS DUAS PORTAS DO TURNO, numa leitura só (#3253, revisão do mantenedor). */
export async function escolherFluxoDoTurno(
  db: BancoDoRoteiro,
  args: { organizationId: string; contactId: string; texto: string | null },
): Promise<{ id: string; nome: string; origem: "gatilho" | "etapa" } | null> {
  let ativos: RoteiroAtivo[] | null = null;
  if (args.texto) {
    ativos = await roteirosAtivosDeAtendimento(db, args);
    const porGatilho = melhorPeloGatilho(ativos, args.texto);
    if (porGatilho !== null) {
      return { id: porGatilho.id, nome: porGatilho.nome, origem: "gatilho" };
    }
  }
  const { etapa, entrada } = await lerEtapaDoCard(db, args);
  if (etapa === null || entrada === null) return null;
  // A MESMA lista da palavra-gatilho, quando ela já foi lida: é isto que faz a
  // leitura dos roteiros ativos ser uma só por turno.
  ativos ??= await roteirosAtivosDeAtendimento(db, args);
  const porEtapa = melhorPelaEtapa(ativos, etapa, entrada);
  return porEtapa === null ? null : { id: porEtapa.id, nome: porEtapa.nome, origem: "etapa" };
}

/**
 * Começa um roteiro para o contato. Devolve o id do enrollment, ou `null`
 * quando não é para começar:
 */
export async function iniciarFluxoDeAtendimento(
  db: BancoDoRoteiro,
  args: {
    organizationId: string;
    contactId: string;
    flowPointerId: string;
    conversationId?: string | null;
    // `automacao` (#2647): a regra de webhooks que arma o roteiro pelo MESMO
    // caminho do gatilho e do roteador — o evento da trilha diz quem começou. …
    origem: "gatilho" | "roteador" | "encadeamento" | "automacao" | "etapa";
  },
): Promise<string | null> {
  const { rows } = await db.query<{
    active_version_id: string | null;
    graph: unknown;
    ja_concluiu: boolean;
  }>(
    `select p.active_version_id, v.graph,
       ${jaConcluiuSql("$3")}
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
  const inicio = parsed.data.nodes.find((n) => n.type === "trigger")?.id;
  if (inicio === undefined) return null;

  let enrollmentId: string | null;
  try {
    // `next_eval_at` NULO de propósito: 'coletando' é conduzido pelo turno e
    // não tem relógio (0394). Omitir a coluna daria o default `now()`.
    const { rows: criado } = await db.query<{ id: string }>(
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
        inicio,
      ],
    );
    enrollmentId = criado[0]?.id ?? null;
  } catch (err) {
    if ((err as { code?: string }).code === "23505") return null;
    throw err;
  }
  if (enrollmentId !== null) {
    // O VÍNCULO com o card do negócio é resolvido AQUI — no início da execução
    // (#3363).
    if (temPerguntaNoNegocio(checklist.checklist)) {
      try {
        await resolverNegocioDaExecucao(db, {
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
      nodeId: inicio,
      payload: { origem: args.origem },
    });
  }
  return enrollmentId;
}

/**
 * Encerra, em lote, o roteiro 'coletando' cujo prazo venceu (0397,
 * `fn_encerrar_roteiros_vencidos`:
 */
export async function encerrarRoteirosVencidos(
  db: { rpc(fn: string, args: Record<string, unknown>): PromiseLike<{ data: unknown; error: { message: string } | null }> },
  limite = 200,
): Promise<number> {
  const { data, error } = await db.rpc("fn_encerrar_roteiros_vencidos", { p_limite: limite });
  if (error) throw new Error(error.message);
  return typeof data === "number" ? data : 0;
}
