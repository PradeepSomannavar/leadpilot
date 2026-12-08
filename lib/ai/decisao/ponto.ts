
import { allowlistedFetch, buildAllowlist } from "@/lib/agent-engine/edge/egress";
import { byteaToBuffer, decryptKey } from "@/lib/crypto/aes_gcm";
import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";

import { jevApiBaseUrl, decide, DEFAULT_TIMEOUT_MS, type Question, type DecisionResult } from "./cliente";
import { readJevConfig, type TaskId } from "./config";
import { DEFAULT_SOURCE, credentialProvider, type JevSource } from "./origem";
import { effectiveTaskState, JEV_TASKS, type JevTask } from "./tarefas";

interface CommonInput {
  organizationId: string;
  estado: string | Record<string, unknown> | ReadonlyArray<unknown>;
  tetoMs?: number;
}

/**
 * A chamada declara de quais TAREFAS são as perguntas dela — é sobre elas que a
 * guarda de `chaveDasTarefas` vale:
 */
export type PointInput = CommonInput &
  (
    | { ponto: string; perguntas: Record<string, Question> }
    | { ponto?: undefined; perguntas: { [tarefa in TaskId]?: Question } }
  );

export interface PointDependencies {
  /** Resolve a chave do fornecedor PARA AQUELA organização. `null` = não configurado. */
  buscarChave?: (organizationId: string) => Promise<string | null>;

  buscarDestino?: (organizationId: string) => Promise<KeyDestination | null>;
  fetchImpl?: typeof fetch;
  /** Base da API. Default: `baseDaApiDoJev(origem)`. A allowlist deriva dela. */
  baseUrl?: string;
  /** Allowlist de egress. O default é o host da base. */
  hostsPermitidos?: readonly string[];
}


export interface KeyDestination {
  chave: string;
  origem: JevSource;
}


export async function taskDestination(
  organizationId: string,
  tasks: readonly JevTask[],
): Promise<KeyDestination | null> {
  if (tasks.length === 0) return null;
  try {
    // Admin client passa por cima da RLS: o filtro por organização é
    // PROGRAMÁTICO e obrigatório (CLAUDE.md, anti-pattern 10).
    const admin = createAdminClient();
    const { data: org, error: orgErr } = await admin
      .from("organizations")
      .select("settings")
      .eq("id", organizationId)
      .maybeSingle();
    if (orgErr) throw orgErr;
    const config = readJevConfig(org?.settings);
    if (tasks.some((t) => effectiveTaskState(config, t) === "desligada")) return null;
    const origin = config.origem;

    const { data, error } = await admin
      .from("ai_provider_credentials")
      .select("api_key_encrypted, api_key_iv, api_key_tag")
      .eq("organization_id", organizationId)
      .eq("provider", credentialProvider(origin))
      .eq("is_active", true)
      .not("validated_at", "is", null)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error) throw error;
    if (!data) return null;
    return {
      chave: decryptKey({
        ciphertext: byteaToBuffer(data.api_key_encrypted),
        iv: byteaToBuffer(data.api_key_iv),
        tag: byteaToBuffer(data.api_key_tag),
      }),
      origem: origin,
    };
  } catch (error) {
    logger.warn("chave do Jev não pôde ser lida; seguindo pelo caminho de sempre", {
      organizationId,
      erro: error instanceof Error ? error.name : typeof error,
    });
    return null;
  }
}


export async function taskKey(
  organizationId: string,
  tasks: readonly JevTask[],
): Promise<string | null> {
  return (await taskDestination(organizationId, tasks))?.chave ?? null;
}


export function organizationKey(organizationId: string, point: string): Promise<string | null> {
  return taskKey(organizationId, JEV_TASKS.filter((t) => t.ponto === point));
}


function questionTasks(questions: Readonly<Record<string, unknown>>): JevTask[] | null {
  const tasks: JevTask[] = [];
  for (const id of Object.keys(questions)) {
    const task = JEV_TASKS.find((t) => t.id === id && t.ponto === undefined);
    if (!task) return null;
    tasks.push(task);
  }
  return tasks;
}


const DELAYED_KEY = Symbol("chave_atrasada");


export async function decideAtPoint(
  input: PointInput,
  deps: PointDependencies = {},
): Promise<DecisionResult> {
  const questions: Record<string, Question> = {};
  for (const [id, question] of Object.entries(input.perguntas)) {
    if (question !== undefined) questions[id] = question;
  }
  const { ponto: point } = input;

  const callDestination = (org: string): Promise<KeyDestination | null> => {


    if (point !== undefined) {
      return taskDestination(
        org,
        JEV_TASKS.filter((t) => t.ponto === point || Object.hasOwn(questions, t.id)),
      );
    }
    const tasks = questionTasks(questions);
    return tasks === null ? Promise.resolve(null) : taskDestination(org, tasks);
  };


  const fetchDestination: (org: string) => Promise<KeyDestination | null> =
    deps.buscarDestino ??
    (deps.buscarChave
      ? (org) =>
          deps.buscarChave!(org).then((c) =>
            c === null || c.trim() === "" ? null : { chave: c, origem: DEFAULT_SOURCE },
          )
      : callDestination);
  const cap = input.tetoMs ?? DEFAULT_TIMEOUT_MS;
  const start = Date.now();
  let clock: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<typeof DELAYED_KEY>((resolveValue) => {
    clock = setTimeout(() => resolveValue(DELAYED_KEY), cap);
  });


  const destination = await Promise.race([fetchDestination(input.organizationId).catch(() => null), deadline]);
  clearTimeout(clock);
  if (destination === DELAYED_KEY) {
    return { ok: false, motivo: "provedor_indisponivel", exigeAcao: false, defeitoNosso: false, status: null };
  }
  if (destination === null || destination.chave.trim() === "") {
    return { ok: false, motivo: "sem_credencial", exigeAcao: false, defeitoNosso: false, status: null };
  }

  const base = deps.baseUrl ?? jevApiBaseUrl(destination.origem);
  const allowlist = buildAllowlist([...(deps.hostsPermitidos ?? [base])]);
  const containedFetch: typeof fetch = (input, init) =>
    allowlistedFetch(
      typeof input === "string" || input instanceof URL ? input : input.url,
      init,
      { allowlist, fetchImpl: deps.fetchImpl, log: logger },
    );

  return decide(
    {
      chave: destination.chave,
      estado: input.estado,
      perguntas: questions,
      origem: destination.origem,

      tetoMs: Math.max(1, cap - (Date.now() - start)),
    },
    { fetchImpl: containedFetch, baseUrl: base },
  );
}
