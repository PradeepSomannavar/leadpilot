import { requireSupportWrite } from "@/lib/impersonate/support";
/** GET/PATCH /api/v1/ai/jev — the "Jev — quick decisions" card. */
import { randomUUID } from "node:crypto";

import type { NextRequest } from "next/server";
import { z } from "zod";

import { getRequestPool } from "@/lib/agent-engine/db/request-pool";
import { llmEdgeConfigFromEnv, hasUsualAi } from "@/lib/agent-engine/edge/llm/credentials";
import { effectiveLayers } from "@/lib/agent-engine/guardrails/camadas-da-org";
import { hasOrganizationCoverage } from "@/lib/ai/agents/who-serves-to-session";
import { credentialInUseByJev, JEV_PROVIDER } from "@/lib/ai/decision/credential";
import {
  STATE_BY_MODE,
  TASK_STATES,
  saveJevConfig,
  taskIdSchema,
  readJevConfig,
  type JevConfig,
  type ConfigChange,
} from "@/lib/ai/decision/config";
import { MOOD_KEYS, type MoodEngine } from "@/lib/ai/decision/mood-metadata";
import {
  JEV_SOURCES,
  credentialProvider,
  type JevSource,
} from "@/lib/ai/decision/source";
import {
  stateWhenEnabled,
  effectiveTaskState,
  savedTaskState,
  jevCallLabel,
  MOOD_TASK,
  JEV_TASKS,
  isNewTask,
  hasClassifyingWorkflow,
  hasQueryableRouter,
  CLOSED_ENROLLMENT_STATUSES,
  ON_DEMAND_ROUTER_WITHOUT_AI,
  MANIPULATION_TASK,
  taskNoAgentReason,
  isTaskLayerDisabled,
  isTaskMissingWorkflow,
  isTaskMissingRouter,
  type NoAgentReason,
} from "@/lib/ai/decision/tasks";
import { NETWORK_UNAVAILABLE_CODES } from "@/lib/ai/decision/text";
import { DEFAULT_CLASSIFIER_MODEL } from "@/lib/ai/gateway";
import { resolvePointModel } from "@/lib/ai/gateway-binding";
import { NOTICE_REFERENCES } from "@/lib/ai/inbox-destination";
import { PROVIDER_BY_ID, DECISION_PROVIDERS } from "@/lib/ai/points/providers";
import { DEFAULT_SENTIMENT_THRESHOLD } from "@/lib/ai/prompts/sentiment";
import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { roleAtLeast } from "@/lib/auth/types";
import { translate } from "@/lib/i18n/dicionario";
import { logger } from "@/lib/logger";
import { aiDispatchModeSchema } from "@/lib/schemas/settings";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { env } from "@/lib/env";

export const dynamic = "force-dynamic";

const [JEV] = DECISION_PROVIDERS;

const NUMBERS_WINDOW_DAYS = 7;
const AGREEMENT_WINDOW_DAYS = 30;
const MAX_COMPARED_MESSAGES = 500;
/** How many conversations the card offers per cascading task — the most recent ones. */
const MAX_NOTICED_CONVERSATIONS = 5;
/** The row cap per PostgREST response (`max_rows` in `supabase/config.toml`). */
const PAGE = 1000;
// ponytail: 50 pages = 50 thousand Jev executions in a week; beyond that the
// numbers come from the first 50 thousand of the window.
const MAX_PAGES = 50;

/**
 * The points where Jev works, in the wave-1 format. This version's card
 * reads `por_tarefa`;
 */
const TASKS = JEV_TASKS.flatMap((t) =>
  t.ponto ? [{ id: t.ponto, rotulo: t.rotulo, oQueOJevFaz: t.oQueFaz }] : [],
);

type Agreement = {
  dias: number;
  comparadas: number;
  concordaram: number;
  /**
   * Mood only: the count came from the most recent `MAX_COMPARED_MESSAGES`, and
   * not from the whole period.
   */
  teto_da_amostra?: number;
  /** Manipulation only: in how many of the compared ones ONLY Jev raised the strong alert. */
  so_o_jev_alto?: number;
};

/**
 * What the card shows for a cascading task: in how many MESSAGES Jev
 * noticed the request today's rule didn't recognize (its answer went …
 */
type Noticed = { dias: number; mensagens: number; conversas: Array<{ href: string; em: string }> };

function perTask(
  c: JevConfig,
  observation: Readonly<Record<string, Agreement>>,
  noticed: Readonly<Record<string, Noticed>>,
  camadas: ReturnType<typeof effectiveLayers>,
  routerAsks: boolean,
  noAgent: NoAgentReason | null,
  flowClassifies: boolean,
) {
  return JEV_TASKS.map((t) => ({
    id: t.id,
    ponto: t.ponto ?? null,
    rotulo: t.rotulo,
    oQueFaz: t.oQueFaz,
    estado: effectiveTaskState(c, t),
    ao_ligar: stateWhenEnabled(c, t),
    novo: isNewTask(c, t),
    observacao: observation[t.id] ?? null,
    percebidos: noticed[t.id] ?? null,
    // The safety layer it follows is off: the turn doesn't
    // ask, and "observing" with nothing else would promise a comparison that never comes.
    sem_camada: isTaskLayerDisabled(t, camadas),
    // With no active router Jev can ask (none, or without intents, or
    // with more than fits), "observing" would promise a comparison that never comes.
    sem_roteador: isTaskMissingRouter(t, routerAsks),
    // The request ones, where automatic service runs on no number at all: the
    // worker never asks them, and "Only observes" with "noticed 0" would lie.
    sem_atendente: taskNoAgentReason(t, noAgent),
    // The follow-up one without a published follow-up with the "Classify (AI)" step:
    // nobody reads the answer, and "observing" would wait for a comparison that doesn't come.
    sem_fluxo: isTaskMissingWorkflow(t, flowClassifies),
  }));
}

interface WeekRow {
  /** Each task's point — one task's failure is only overcome with the measure of the SAME one. */
  purpose: string;
  provider: string;
  status: string;
  selection_origin: string | null;
  error_code: string | null;
  cost_cents: number | null;
  latency_ms: number | null;
  created_at: string;
}

const JEV_TASK_TO_DB: Record<string, string> = {
  afirmacao_de_fato: "factual_claim",
  campo_do_negocio: "deal_field",
  clima: "mood",
  humano: "human",
  manipulacao: "manipulation",
  roteador: "router",
  sinal_de_urgencia: "urgency_signal",
};

/** Jev rows (its own and those of the backup that covered it), in creation order. */
function weekNumbers(rows: readonly WeekRow[]) {
  const doJev = rows.filter((l) => l.provider === JEV_PROVIDER);
  const measured = doJev.filter((l) => l.status === "ok");
  const latencias = measured.flatMap((l) => (l.latency_ms === null ? [] : [l.latency_ms]));
  // A row without a price (`null`, a version the provider returned outside the table)
  // stays out of the sum and WARNS that the sum is incomplete;
  const priced = doJev.filter((l) => l.cost_cents !== null);
  const custo =
    priced.length === 0 && doJev.length > 0
      ? null
      : priced.reduce((sum, l) => sum + Number(l.cost_cents), 0);
  const custoIncompleto = priced.length < doJev.length;
  // The newest by DATE, not by position: the read order exists for
  // pagination, and changing the order can't swap the failure the card shows.
  const newest = (current: WeekRow | null, l: WeekRow) =>
    current === null || Date.parse(l.created_at) > Date.parse(current.created_at) ? l : current;
  // Only the failure Jev hasn't overcome yet IN THAT task (D3: only alarm what
  // calls for action).
  const lastMeasured = new Map<string, number>();
  for (const m of measured) {
    lastMeasured.set(m.purpose, Math.max(lastMeasured.get(m.purpose) ?? 0, Date.parse(m.created_at)));
  }
  const notOvercome = (f: WeekRow) => Date.parse(f.created_at) > (lastMeasured.get(f.purpose) ?? 0);
  // The coverage where nothing left for the network (no key, breaker open) isn't
  // a new failure: it would take the place of the one that opened the breaker, which says what to do.
  const failure = doJev
    .filter((l) => l.status === "error" && notOvercome(l) && !NETWORK_UNAVAILABLE_CODES.has(l.error_code ?? ""))
    .reduce<WeekRow | null>(newest, null);
  return {
    numeros: {
      dias: NUMBERS_WINDOW_DAYS,
      decisoes: measured.length,
      custo_cents: custo,
      custo_incompleto: custoIncompleto,
      latencia_media_ms:
        latencias.length === 0
          ? null
          : Math.round(latencias.reduce((a, b) => a + b, 0) / latencias.length),
      // Only the one that MEASURED: the backup that also failed assumed nothing. In
      // mood, the row is the usual AI's (`ok`);
      reservas: rows.filter(
        (l) => l.selection_origin === "jev_fallback" && (l.status === "ok" || l.provider === JEV_PROVIDER),
      ).length,
    },
    // The task, and not just the reason: with three tasks and one breaker per task,
    // "the question was refused" didn't say which one stopped.
    ultima_falha: failure
      ? {
          motivo: failure.error_code,
          em: failure.created_at,
          tarefa: jevCallLabel(failure.purpose),
        }
      : null,
  };
}

/**
 * The threshold WITH WHICH the score was cut — read from the message
 * itself (`messages.metadata.sentiment_threshold`, which the worker started recording at …
 */
const limiarDa = (row: { limiar?: unknown }): number =>
  typeof row.limiar === "number" && Number.isFinite(row.limiar) && row.limiar >= 0 && row.limiar <= 1
    ? row.limiar
    : DEFAULT_SENTIMENT_THRESHOLD;

/** Would the score call a person? The worker decides by `score < limiar`. */
const below = (n: number, limiar: number) => n < limiar;

/**
 * Agreement under observation: did the two scores fall on the SAME SIDE of the cut that
 * decides the handoff to a human? It's the question that matters before letting Jev …
 */
function agreement(
  rows: ReadonlyArray<{ nota: unknown; nota_do_jev: unknown; limiar?: unknown }>,
): Agreement {
  const pairs = rows.flatMap((l) =>
    typeof l.nota === "number" && typeof l.nota_do_jev === "number"
      ? [[l.nota, l.nota_do_jev, limiarDa(l)] as const]
      : [],
  );
  return {
    dias: AGREEMENT_WINDOW_DAYS,
    comparadas: pairs.length,
    concordaram: pairs.filter(([ia, jev, limiar]) => below(ia, limiar) === below(jev, limiar)).length,
  };
}

/**
 * "Angry clients noticed": conversations where JEV's score fell below
 * the handoff cut. His score, not the one that decided:
 */
function angryNoticed(
  rows: ReadonlyArray<{ conversa: unknown; nota_do_jev: unknown; limiar?: unknown }>,
): number {
  return new Set(
    rows.flatMap((l) =>
      typeof l.nota_do_jev === "number" && below(l.nota_do_jev, limiarDa(l)) ? [l.conversa] : [],
    ),
  ).size;
}

function publicConfig(c: JevConfig) {
  return { ligado: c.ligado, modo: c.modo, modo_roteador: c.modo_roteador, aceite: c.aceite };
}

/**
 * The PROVIDER block the card shows. On the OpenRouter origin it swaps for the
 * OpenRouter record — label, link and key prefix (`PROVEDOR_POR_ID`) …
 */
function publicProvider(origem: JevSource) {
  const p = origem === "openrouter" ? (PROVIDER_BY_ID.get("openrouter") ?? JEV) : JEV;
  return {
    rotulo: p.rotulo,
    quandoUsar: p.quandoUsar,
    ondePegarAChave: p.ondePegarAChave,
    prefixoDaChave: p.prefixoDaChave,
  };
}

function daysAgo(days: number): string {
  return new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();
}

export async function GET(): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("manager", { requestId, resource: "ai_jev" });
  if (!authz.ok) return authz.response;
  const { org } = authz;

  const db = await createClient();

  const readWeek = async (): Promise<{ linhas: WeekRow[]; erro: string | null }> => {
    const rows: WeekRow[] = [];
    const since = daysAgo(NUMBERS_WINDOW_DAYS);
    for (let page = 0; page < MAX_PAGES; page++) {
      const { data, error } = await db
        .from("llm_calls")
        .select("purpose, provider, status, selection_origin, error_code, cost_cents, latency_ms, created_at")
        .eq("organization_id", org.orgId)
        .gte("created_at", since)
        .or(`provider.eq.${JEV_PROVIDER},selection_origin.eq.jev_fallback`)
        // ASCENDING on purpose: with position-based pagination, the row that comes in
        // during the read falls at the end, and no earlier page shifts.
        .order("created_at", { ascending: true })
        .range(page * PAGE, (page + 1) * PAGE - 1);
      if (error) return { linhas: rows, erro: error.message };
      rows.push(...(data ?? []));
      if ((data ?? []).length < PAGE) break;
    }
    return { linhas: rows, erro: null };
  };

  /**
   * The agreement of the tasks that write to `jev_observacoes` — all but
   * mood, which has kept it in the message scores since wave 1.
   */
  const readObservations = async (): Promise<{ porTarefa: Record<string, Agreement>; erro: string | null }> => {
    const since = daysAgo(AGREEMENT_WINDOW_DAYS);
    const countRows = (task: string) =>
      db
        .from("jev_observations")
        .select("id", { count: "exact", head: true })
        .eq("organization_id", org.orgId)
        .eq("task", JEV_TASK_TO_DB[task] ?? task)
        .gte("created_at", since);
    const perTask: Record<string, Agreement> = {};
    // The cascading ones have no agreement: by construction, today's rule said
    // no in every message Jev was asked (`readNoticed`).
    for (const t of JEV_TASKS.filter((x) => x.id !== MOOD_TASK.id && x.familia !== "cascata")) {
      const isManipulation = t.id === MANIPULATION_TASK.id;
      const [comparadas, agreed, soDoJev] = await Promise.all([
        countRows(t.id).not("agreed", "is", null),
        countRows(t.id).eq("agreed", true),
        // `neq` also leaves out the "no pair" (`current_label` null).
        isManipulation ? countRows(t.id).eq("jev_label", "high").neq("current_label", "high") : null,
      ]);
      const error = comparadas.error?.message ?? agreed.error?.message ?? soDoJev?.error?.message;
      if (error) return { porTarefa: perTask, erro: error };
      perTask[t.id] = {
        dias: AGREEMENT_WINDOW_DAYS,
        comparadas: comparadas.count ?? 0,
        concordaram: agreed.count ?? 0,
        ...(soDoJev ? { so_o_jev_alto: soDoJev.count ?? 0 } : {}),
      };
    }
    return { porTarefa: perTask, erro: null };
  };

  /**
   * The cascading tasks: the messages where Jev noticed the request (passed
   * the cut) in the last 30 days, counted in the database, and the conversations of the most …
   */
  const readNoticed = async (): Promise<{ porTarefa: Record<string, Noticed>; erro: string | null }> => {
    const since = daysAgo(AGREEMENT_WINDOW_DAYS);
    const doJev = (task: string) =>
      db
        .from("jev_observations")
        .select("conversation_id, created_at", { count: "exact" })
        .eq("organization_id", org.orgId)
        .eq("task", JEV_TASK_TO_DB[task] ?? task)
        .eq("jev_label", "sim")
        .gte("created_at", since)
        .order("created_at", { ascending: false })
        .limit(50);
    const perTask: Record<string, Noticed> = {};
    for (const t of JEV_TASKS.filter((x) => x.familia === "cascata")) {
      const { data, count, error } = await doJev(t.id);
      if (error) return { porTarefa: perTask, erro: error.message };
      const conversations: Noticed["conversas"] = [];
      const vistas = new Set<string>();
      for (const row of data ?? []) {
        if (row.conversation_id === null || vistas.has(row.conversation_id)) continue;
        vistas.add(row.conversation_id);
        conversations.push({ href: NOTICE_REFERENCES.conversation.href(row.conversation_id), em: row.created_at });
        if (conversations.length === MAX_NOTICED_CONVERSATIONS) break;
      }
      perTask[t.id] = { dias: AGREEMENT_WINDOW_DAYS, mensagens: count ?? 0, conversas: conversations };
    }
    return { porTarefa: perTask, erro: null };
  };

  /**
   * Is there anyone answering, without pause, on some number of the organization? — the gate the
   * worker asks before the requests, without pinning the number.
   */
  const readAnyoneAnswering = async (): Promise<boolean | null> => {
    try {
      return await hasOrganizationCoverage(getRequestPool(), org.orgId);
    } catch (error) {
      logger.warn("[ai/jev] não deu para saber se há quem atenda na organização", {
        organization_id: org.orgId,
        erro: error instanceof Error ? error.name : typeof error,
      });
      return null;
    }
  };

  const [orgRes, credsRes, week, comparadasRes, mainAi, percebidasRes, observations, noticed, camadasRes, routersRes, anyoneAnswering, fluxosRes, versionsInFlightRes, routerHasMainAi] = await Promise.all([
    db.from("organizations").select("settings").eq("id", org.orgId).maybeSingle(),
    db
      .from("ai_provider_credentials")
      .select("id, label, provider, is_active, validated_at, validation_error, created_at")
      .eq("organization_id", org.orgId)
      // No provider filter ON PURPOSE: the chosen origin decides which
      // provider counts as "Jev's key", and the card also offers to
      // reuse the company's OpenRouter credential — both are read here,
      // and the split by provider happens in memory (it avoids a second trip to
      // the database just to know whether OpenRouter already has a key).
      .eq("is_active", true),
    readWeek(),
    // ponytail: `messages` has no index by (organization, date) — the plan reads
    // the organization's messages and filters.
    db
      .from("messages")
      // `limiar` is the cut that held FOR THAT message (the conversation's
      // agent's, #2216): the agreement cuts by it, with the default as
      // fallback for messages before #2219.
      .select(
        `nota:metadata->${MOOD_KEYS.nota}, nota_do_jev:metadata->${MOOD_KEYS.notaDoJev}, limiar:metadata->${MOOD_KEYS.limiar}`,
      )
      .eq("organization_id", org.orgId)
      .gte("created_at", daysAgo(AGREEMENT_WINDOW_DAYS))
      .eq(`metadata->>${MOOD_KEYS.motor}`, "llm" satisfies MoodEngine)
      .not(`metadata->${MOOD_KEYS.notaDoJev}`, "is", null)
      .order("created_at", { ascending: false })
      .limit(MAX_COMPARED_MESSAGES),
    // The SAME question the worker asks before measuring: without it, the card would say
    // "the usual AI is the backup" in a company where nobody resolves it.
    resolvePointModel("sentiment_classify", org.orgId, DEFAULT_CLASSIFIER_MODEL, {
      naFaltaUsarOPadraoDaOrganizacao: true,
    }),
    // ponytail: one page (1000 messages measured by Jev in the week); beyond
    // that the count comes from the most recent ones. The SQL aggregate is the next step.
    db
      .from("messages")
      .select(
        `conversa:conversation_id, nota_do_jev:metadata->${MOOD_KEYS.notaDoJev}, limiar:metadata->${MOOD_KEYS.limiar}`,
      )
      .eq("organization_id", org.orgId)
      .gte("created_at", daysAgo(NUMBERS_WINDOW_DAYS))
      .not(`metadata->${MOOD_KEYS.notaDoJev}`, "is", null)
      .order("created_at", { ascending: false })
      .limit(PAGE),
    readObservations(),
    readNoticed(),
    db.from("org_guardrail_layers").select("layer, enabled").eq("organization_id", org.orgId),
    // With the intent count: the active router with none (the state right
    // after creating one) or with more than fits is never asked of Jev.
    db
      .from("ai_routers")
      .select("id, intencoes:ai_router_members(count)")
      .eq("organization_id", org.orgId)
      .eq("is_active", true),
    readAnyoneAnswering(),
    // The published follow-ups, with the active version's graph: it's there that the
    // "Classify (AI)" step shows up (`algumFluxoQueClassifica`).
    db
      .from("followup_flow_pointers")
      .select("versao:followup_flow_versions!followup_flow_pointers_active_version_id_fkey(graph)")
      .eq("organization_id", org.orgId)
      .eq("status", "active"),
    // And the versions where some enrollment still runs: the engine takes them to the step
    // even with the follow-up disabled or republished without it — and each answer …
    db
      .from("followup_flow_versions")
      .select("graph, inscricoes:followup_enrollments!inner(id)")
      .eq("organization_id", org.orgId)
      .not("inscricoes.status", "in", CLOSED_ENROLLMENT_STATUSES)
      .limit(1, { referencedTable: "inscricoes" }),
    // The ROUTER's usual AI is the turn's question (`temIaDeSempre`), not the
    // mood's:
    (async () => hasUsualAi(getRequestPool(), llmEdgeConfigFromEnv(env), org.orgId))().catch(() => false),
  ]);

  const error =
    orgRes.error?.message ??
    credsRes.error?.message ??
    week.erro ??
    comparadasRes.error?.message ??
    percebidasRes.error?.message ??
    observations.erro ??
    noticed.erro ??
    camadasRes.error?.message ??
    routersRes.error?.message ??
    fluxosRes.error?.message ??
    versionsInFlightRes.error?.message;
  if (error) return fail("query_failed", error, 500, { requestId });

  const config = readJevConfig(orgRes.data?.settings);
  const { numeros: numbers, ultima_falha: lastFailure } = weekNumbers(week.linhas);
  // The ORIGIN is the first thing resolved: it chooses which credential is
  // "Jev's key" and which provider block the card shows.
  const origem = config.origem;
  const credentials = credsRes.data ?? [];
  const fromOriginProvider = credentials.filter((c) => c.provider === credentialProvider(origem));
  const inUse = credentialInUseByJev(fromOriginProvider, origem);
  // With none validated, the card shows the most recent — it's the one with the
  // refusal reason to explain.
  const shown =
    inUse ??
    [...fromOriginProvider].sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))[0] ??
    null;
  // The company's OpenRouter credential, if there's a validated one: it's what the card
  // offers to REUSE instead of requiring a separate TypeSafe key (issue …
  const credencialOpenRouter = credentialInUseByJev(
    credentials.filter((c) => c.provider === credentialProvider("openrouter")),
    "openrouter",
  );
  // The drain discards the external-mode turn before anything (spec 14), and the
  // worker doesn't ask the requests there — the same `aiDispatchModeSchema`.
  const externo =
    aiDispatchModeSchema.parse((orgRes.data?.settings as { ai_dispatch_mode?: unknown } | null | undefined)?.ai_dispatch_mode) ===
    "external";
  const noAgent: NoAgentReason | null = externo ? "externo" : anyoneAnswering === false ? "ninguem_no_ar" : null;
  const moodRows = comparadasRes.data ?? [];
  const moodAgreement: Agreement = {
    ...agreement(moodRows),
    ...(moodRows.length >= MAX_COMPARED_MESSAGES ? { teto_da_amostra: MAX_COMPARED_MESSAGES } : {}),
  };

  return ok(
    {
      provedor: publicProvider(origem),
      /**
       * WHERE JEV ANSWERS FROM TODAY (`./origem`) and what the company already has to
       * reuse. `origem` is the stored value;
       */
      origem,
      openrouter: {
        disponivel: credencialOpenRouter !== null,
        rotulo: credencialOpenRouter?.label ?? null,
      },
      chave: {
        existe: shown !== null,
        validada: inUse !== null,
        credencial_id: shown?.id ?? null,
        rotulo: shown?.label ?? null,
        erro_de_validacao: shown?.validation_error ?? null,
      },
      config: publicConfig(config),
      tarefas: TASKS,
      por_tarefa: perTask(
        config,
        { ...observations.porTarefa, [MOOD_TASK.id]: moodAgreement },
        noticed.porTarefa,
        effectiveLayers(camadasRes.data ?? []),
        hasQueryableRouter(routersRes.data ?? []),
        noAgent,
        hasClassifyingWorkflow([
          ...(fluxosRes.data ?? []),
          ...(versionsInFlightRes.data ?? []).map((version) => ({ versao: version })),
        ]),
      ),
      tem_ia_de_sempre: mainAi !== null,
      roteador_tem_ia_de_sempre: routerHasMainAi,
      numeros: {
        ...numbers,
        irritados: angryNoticed(percebidasRes.data ?? []),
        observacao: moodAgreement,
      },
      ultima_falha: lastFailure,
      pode_editar: roleAtLeast(org.role, "admin"),
    },
    { requestId },
  );
}

// `.strict()`: `organization_id` (or any extra field) in the body is refused,
// not ignored — the organization is the session's, full stop.
const patchBody = z
  .object({
    ligado: z.boolean().optional(),
    /** The mood state, under the wave-1 name — the previous image understands it too. */
    modo: z.enum(["observacao", "decide"]).optional(),
    modo_roteador: z.enum(["comparacao", "sob_demanda"]).optional(),
    /**
     * WHERE JEV ANSWERS FROM (`./origem`): `typesafe` (the usual path) or
     * `openrouter` (the same key as the conversation).
     */
    origem: z.enum(JEV_SOURCES).optional(),
    /** The box checked on screen. It counts when turning on for the first time and when switching the origin to OpenRouter. */
    aceite_lgpd: z.literal(true).optional(),
    tarefa: taskIdSchema.optional(),
    estado: z.enum(TASK_STATES).optional(),
  })
  .strict()
  .refine((c) => (c.tarefa === undefined) === (c.estado === undefined), {
    message: "`tarefa` and `estado` go together",
  })
  .refine((c) => c.modo === undefined || c.tarefa === undefined, {
    message: "provide `modo` or `tarefa`, not both",
  })
  .refine(
    (c) =>
      c.ligado !== undefined ||
      c.modo !== undefined ||
      c.modo_roteador !== undefined ||
      c.origem !== undefined ||
      c.tarefa !== undefined,
    {
      message: "provide `ligado`, `modo`, `modo_roteador`, `origem` or `tarefa`",
    },
  );

export async function PATCH(req: NextRequest): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const authz = await requireRole("admin", { requestId, resource: "ai_jev" });
  if (!authz.ok) return authz.response;
  const t = (bodyText: string) => translate(bodyText, authz.user.idioma);
  const { user, org } = authz;

  const parsed = patchBody.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return fail("invalid_body", t("invalid body"), 422, { requestId, details: parsed.error.issues });
  }
  const body = parsed.data;

  // Admin client: `organizations` RLS only lets a platform admin WRITE
  // (see the PATCH in `app/api/v1/ai/providers/route.ts`).
  const admin = createAdminClient();
  const { data: currentOrg, error: orgErr } = await admin
    .from("organizations")
    .select("settings")
    .eq("id", org.orgId)
    .maybeSingle();
  if (orgErr) return fail("query_failed", orgErr.message, 500, { requestId });
  const current = readJevConfig(currentOrg?.settings);

  const change: ConfigChange = {};
  if (body.origem !== undefined && body.origem !== current.origem) {
    // Switching the origin switches the CREDENTIAL: TypeSafe direct uses Jev's key;
    // via OpenRouter, the OpenRouter credential the company already has.
    const { data: creds, error: credsErr } = await admin
      .from("ai_provider_credentials")
      .select("provider, is_active, validated_at, created_at")
      .eq("organization_id", org.orgId)
      .eq("provider", credentialProvider(body.origem))
      .eq("is_active", true);
    if (credsErr) return fail("query_failed", credsErr.message, 500, { requestId });
    if (credentialInUseByJev(creds ?? [], body.origem) === null) {
      return fail(
        "jev_exige_chave_validada",
        body.origem === "openrouter"
          ? t(
              "For Jev to answer through OpenRouter, the OpenRouter key must be added and verified in Credentials. It's the same key your conversation AI uses.",
            )
          : t("For Jev to answer through TypeSafe, paste its key in Credentials and wait for the key test to pass."),
        422,
        { requestId },
      );
    }
    // LGPD: the recorded consent was given to a text that named only TypeSafe AI.
    if (body.origem === "openrouter" && current.aceite !== null) {
      if (body.aceite_lgpd !== true) {
        return fail(
          "jev_exige_aceite",
          t(
            "Through OpenRouter, each customer message goes, one at a time and without the rest of the conversation, to TypeSafe AI, through OpenRouter, in the United States. To switch, confirm that you agree.",
          ),
          422,
          { requestId },
        );
      }
      change.aceite = { ...current.aceite, em: new Date().toISOString(), por: user.id };
    }
    change.origem = body.origem;
  }
  if (body.modo_roteador !== undefined && body.modo_roteador !== current.modo_roteador) {
    // Decision B (doc 89): without the usual AI, Jev doesn't route on its own. The turn
    // checks again on every message;
    if (body.modo_roteador === "sob_demanda" &&
      !(await hasUsualAi(getRequestPool(), llmEdgeConfigFromEnv(env), org.orgId))) {
      return fail("jev_sem_ia_de_sempre", t(ON_DEMAND_ROUTER_WITHOUT_AI), 422, { requestId });
    }
    change.modo_roteador = body.modo_roteador;
  }
  // `modo` is mood under the old name: both requests land in the same place.
  const request =
    body.tarefa !== undefined && body.estado !== undefined
      ? { tarefa: body.tarefa, estado: body.estado }
      : body.modo !== undefined
        ? { tarefa: MOOD_TASK.id, estado: STATE_BY_MODE[body.modo] }
        : null;
  // The task that only observes has nothing to decide: accepting the request would store a
  // state the worker doesn't obey and the card would show as "Only observes".
  const observeOnly = request ? JEV_TASKS.find((x) => x.id === request.tarefa)?.soObserva : undefined;
  if (request?.estado === "decidindo" && observeOnly !== undefined) {
    return fail("jev_tarefa_so_observa", t(observeOnly), 422, { requestId });
  }
  const previousState = request ? savedTaskState(current, request.tarefa) : undefined;
  if (request && request.estado !== previousState) change.tarefas = { [request.tarefa]: request.estado };
  if (body.ligado === false && current.ligado) change.ligado = false;
  if (body.ligado === true && !current.ligado) {
    const { data: creds, error: credsErr } = await admin
      .from("ai_provider_credentials")
      .select("provider, is_active, validated_at, created_at")
      .eq("organization_id", org.orgId)
      // The chosen ORIGIN's credential: TypeSafe direct, or the OpenRouter one the
      // company already has (issue #2947).
      .eq("provider", credentialProvider(current.origem))
      .eq("is_active", true);
    if (credsErr) return fail("query_failed", credsErr.message, 500, { requestId });
    if (credentialInUseByJev(creds ?? [], current.origem) === null) {
      return fail(
        "jev_exige_chave_validada",
        t("To turn on Jev, paste its key in Credentials and wait for the key test to pass."),
        422,
        { requestId },
      );
    }
    if (current.aceite === null) {
      if (body.aceite_lgpd !== true) {
        return fail(
          "jev_exige_aceite",
          t(
            "Turning on Jev sends each client message, one at a time and without the rest of the conversation, to TypeSafe AI, in the United States. To turn it on, confirm that you agree.",
          ),
          422,
          { requestId },
        );
      }
      // The accepted text is "each message, alone": the scope stays recorded
      // so that a task asking for more never counts with it (`./tarefas`).
      change.aceite = { em: new Date().toISOString(), por: user.id, alcance: "mensagem" };
    }
    change.ligado = true;
  }

  // Asking for the state that already holds isn't a mutation: no write and no audit.
  if (Object.keys(change).length === 0) {
    return ok({ config: publicConfig(current), alterado: false }, { requestId });
  }

  const stored = await saveJevConfig({ admin, orgId: org.orgId, actorUserId: user.id, mudanca: change });
  if (!stored.ok) {
    return fail("save_failed", t("nothing was saved — check the organization's permissions"), 500, {
      requestId,
    });
  }

  // A PATCH is a mutation, so one row — the action is the strongest of what changed.
  void audit({
    action:
      change.ligado === true
        ? "ai.jev.ligado"
        : change.ligado === false
          ? "ai.jev.desligado"
          : body.modo !== undefined
            ? "ai.jev.modo_alterado"
            : change.modo_roteador !== undefined
              ? "ai.jev.modo_roteador_alterado"
              : change.origem !== undefined
                ? "ai.jev.origem_alterada"
                : "ai.jev.tarefa_alterada",
    organizationId: org.orgId,
    actorUserId: user.id,
    resourceType: "organization",
    resourceId: org.orgId,
    requestId,
    metadata: {
      modo: stored.config.modo,
      ...(change.origem !== undefined ? {
        origem: change.origem,
        origem_anterior: current.origem,
      } : {}),
      ...(change.modo_roteador !== undefined ? {
        modo_roteador: change.modo_roteador,
        modo_roteador_anterior: current.modo_roteador,
      } : {}),
      ...(stored.config.modo !== current.modo ? { modo_anterior: current.modo } : {}),
      ...(change.tarefas !== undefined && request
        ? { tarefa: request.tarefa, estado: request.estado, estado_anterior: previousState ?? null }
        : {}),
      aceite_registrado: change.aceite !== undefined,
    },
  });

  return ok({ config: publicConfig(stored.config), alterado: true }, { requestId });
}
