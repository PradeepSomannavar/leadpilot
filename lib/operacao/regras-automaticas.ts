
import { ApiError } from "@/lib/api/types";
import { audit } from "@/lib/audit";
import { contarCondicoes, type Conditions } from "@/lib/automation/conditions";
import {
  MENSAGEM_CAMPO_DE_DATA_DO_CONTATO,
  campoDoGatilhoDeDataEhDoContato,
} from "@/lib/automation/campo-do-gatilho-de-data";
import { autoriaDaMudanca } from "@/lib/operacao/autoria";
import type { DepsDaOperacao } from "@/lib/operacao/entradas-automaticas";

export interface RegraVisivel {
  id: string;
  name: string;
  is_active: boolean;

  trigger_event: string;
  /** Só os TIPOS das ações — nunca a configuração. Ver o aviso no topo. */
  acoes: string[];
  quantidade_de_condicoes: number;
  last_run_at: string | null;
  run_count: number;
  last_change_actor_kind: string | null;
  last_change_at: string | null;
}

const COLUMNS =
  "id, name, is_active, trigger_event, conditions, actions, last_run_at, run_count, " +
  "last_change_actor_kind, last_change_at";

function withoutConfig(row: Record<string, unknown>): RegraVisivel {
  const actions = Array.isArray(row.actions)
    ? (row.actions as Array<{ type?: unknown }>).map((a) => String(a?.type ?? "desconhecida"))
    : [];

  const conditions = contarCondicoes((row.conditions ?? []) as Conditions);
  return {
    id: row.id as string,
    name: row.name as string,
    is_active: Boolean(row.is_active),
    trigger_event: row.trigger_event as string,
    acoes: actions,
    quantidade_de_condicoes: conditions,
    last_run_at: (row.last_run_at as string | null) ?? null,
    run_count: Number(row.run_count ?? 0),
    last_change_actor_kind: (row.last_change_actor_kind as string | null) ?? null,
    last_change_at: (row.last_change_at as string | null) ?? null,
  };
}

export async function listarRegrasAutomaticas(
  deps: DepsDaOperacao,
  opts: { apenasAtivas?: boolean } = {},
): Promise<RegraVisivel[]> {
  let q = deps.supabase
    .from("automation_rules")
    .select(COLUMNS)
    .eq("organization_id", deps.organizationId)
    .order("created_at", { ascending: false });
  if (opts.apenasAtivas) q = q.eq("is_active", true);

  const { data, error } = await q;
  if (error) throw new ApiError(500, "internal_error", undefined, deps.requestId, error.message);
  return ((data ?? []) as unknown as Array<Record<string, unknown>>).map(withoutConfig);
}

async function ruleOfOrg(
  deps: DepsDaOperacao,
  id: string,
): Promise<{ id: string; name: string; is_active: boolean; trigger_event: string; trigger_config: unknown }> {
  const { data, error } = await deps.supabase
    .from("automation_rules")
    .select("id, name, is_active, trigger_event, trigger_config")
    .eq("id", id)
    .eq("organization_id", deps.organizationId)
    .maybeSingle();
  if (error) throw new ApiError(500, "internal_error", undefined, deps.requestId, error.message);
  if (!data) {
    throw new ApiError(404, "not_found", undefined, deps.requestId, "That rule doesn't exist here.");
  }
  return data as unknown as {
    id: string;
    name: string;
    is_active: boolean;
    trigger_event: string;
    trigger_config: unknown;
  };
}

/** Liga ou desliga a regra. Ver o aviso do topo antes de afrouxar o risco disto. */
export async function definirRegraAtiva(
  deps: DepsDaOperacao,
  input: { id: string; ativa: boolean },
): Promise<RegraVisivel> {
  const before = await ruleOfOrg(deps, input.id);



  if (input.ativa) {
    const fieldOfDate = await campoDoGatilhoDeDataEhDoContato(
      deps.supabase,
      deps.organizationId,
      before.trigger_event,
      before.trigger_config,
    );
    if ("erro" in fieldOfDate) {
      throw new ApiError(500, "internal_error", undefined, deps.requestId, fieldOfDate.erro);
    }
    if (fieldOfDate.doContato) {
      throw new ApiError(422, "invalid_request", undefined, deps.requestId, MENSAGEM_CAMPO_DE_DATA_DO_CONTATO);
    }
  }

  const { data: updated, error } = await deps.supabase
    .from("automation_rules")
    .update({
      is_active: input.ativa,
      updated_at: new Date().toISOString(),
      ...autoriaDaMudanca(deps.actor),
    })
    .eq("id", input.id)
    .eq("organization_id", deps.organizationId)
    .select(COLUMNS)
    .single();
  if (error || !updated) {
    throw new ApiError(
      500,
      "internal_error",
      undefined,
      deps.requestId,
      error?.message ?? "automation_rule_update_failed",
    );
  }

  await audit({
    action: "automation.rule_updated",
    actorUserId: deps.actor.type === "user" ? deps.actor.id : null,
    organizationId: deps.organizationId,
    resourceType: "automation_rule",
    resourceId: input.id,
    requestId: deps.requestId,
    metadata: {
      is_active: input.ativa,
      de: before.is_active,
      name: before.name,
      actor_type: deps.actor.type,
    },
  });

  return withoutConfig(updated as unknown as Record<string, unknown>);
}

export interface ExecucaoVisivel {
  id: string;
  regra: string | null;
  status: string;
  quando: string;

  falhas: Array<{ acao: string; erro: string }>;
}


export async function execucoesDasRegras(
  deps: DepsDaOperacao,
  input: { ruleId?: string; limite: number; apenasFalhas?: boolean },
): Promise<ExecucaoVisivel[]> {
  if (input.ruleId) await ruleOfOrg(deps, input.ruleId);

  let q = deps.supabase
    .from("automation_rule_runs")
    .select("id, status, created_at, actions_result, error, rule_id, automation_rules(name)")
    .eq("organization_id", deps.organizationId)
    .order("created_at", { ascending: false })
    .limit(input.limite);
  if (input.ruleId) q = q.eq("rule_id", input.ruleId);
  if (input.apenasFalhas) q = q.in("status", ["failed", "partial"]);

  const { data, error } = await q;
  if (error) throw new ApiError(500, "internal_error", undefined, deps.requestId, error.message);

  return ((data ?? []) as unknown as Array<Record<string, unknown>>).map((r) => {
    const results = Array.isArray(r.actions_result)
      ? (r.actions_result as Array<{ type?: unknown; status?: unknown; error?: unknown }>)
      : [];
    return {
      id: r.id as string,
      regra: nameOfRule(r.automation_rules),
      status: r.status as string,
      quando: r.created_at as string,
      falhas: results
        .filter((a) => a?.status === "failed")
        .map((a) => ({
          acao: String(a?.type ?? "desconhecida"),
          erro: String(a?.error ?? r.error ?? "no detail"),
        })),
    };
  });
}


function nameOfRule(join: unknown): string | null {
  if (Array.isArray(join)) return (join[0] as { name?: string } | undefined)?.name ?? null;
  if (join && typeof join === "object") return (join as { name?: string }).name ?? null;
  return null;
}
