import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";

import type { ChannelTemplateOps } from "./types";

export const editActionSchema = z.object({
  acao: z.literal("editar"),
  name: z.string().trim().min(1).max(512),
  language: z.string().trim().min(2).max(15),
  components: z.array(z.record(z.string(), z.unknown())).min(1).max(10),
});

export const deleteActionSchema = z.object({
  acao: z.literal("apagar"),
  name: z.string().trim().min(1).max(512),
  language: z.string().trim().min(2).max(15),
  confirmado: z.boolean().default(false),
});

export type ManagementAction = z.infer<typeof editActionSchema> | z.infer<typeof deleteActionSchema>;

export interface ManagementScope {
  orgId: string;
  sessionId: string;
  sessionRef: string;
  wabaOficial?: string;
}

export async function connectionTemplateRows(
  admin: SupabaseClient,
  scope: ManagementScope,
  target: { name: string; language: string },
): Promise<string[]> {
  const base = admin
    .from("meta_templates")
    .select("id")
    .eq("organization_id", scope.orgId)
    .eq("name", target.name)
    .eq("language", target.language);
  const { data, error } = await (scope.wabaOficial
    ? base.is("channel_session_id", null).eq("waba_id", scope.wabaOficial)
    : base.eq("channel_session_id", scope.sessionId));
  if (error) throw new Error(`modelo_espelho: ${error.message}`);
  return ((data ?? []) as { id: string }[]).map((l) => l.id);
}

export async function templateUsage(
  admin: SupabaseClient,
  orgId: string,
  targetLocal: { name: string; ids: string[] },
): Promise<{ tipo: "fluxo" | "agente"; nome: string }[]> {
  const usages: { tipo: "fluxo" | "agente"; nome: string }[] = [];

  if (targetLocal.ids.length > 0) {
    const { data: pointers, error } = await admin
      .from("followup_flow_pointers")
      .select("name, active_version_id, draft_graph")
      .eq("organization_id", orgId);
    if (error) throw new Error(`usos_fluxos: ${error.message}`);
    const list = (pointers ?? []) as { name: string; active_version_id: string | null; draft_graph: unknown }[];
    const activeItems = list.map((p) => p.active_version_id).filter((v): v is string => !!v);
    const graphs = new Map<string, string>();
    if (activeItems.length > 0) {
      const { data: versions, error: ev } = await admin
        .from("followup_flow_versions")
        .select("id, graph")
        .eq("organization_id", orgId)
        .in("id", activeItems);
      if (ev) throw new Error(`usos_versoes: ${ev.message}`);
      for (const v of (versions ?? []) as { id: string; graph: unknown }[]) graphs.set(v.id, JSON.stringify(v.graph));
    }
    for (const p of list) {
      const texts = [JSON.stringify(p.draft_graph ?? null), p.active_version_id ? (graphs.get(p.active_version_id) ?? "") : ""];
      if (targetLocal.ids.some((id) => texts.some((t) => t.includes(id)))) usages.push({ tipo: "fluxo", nome: p.name });
    }
  }

  const { data: agents, error: ea } = await admin
    .from("ai_agents")
    .select("name, published_version_id")
    .eq("organization_id", orgId)
    .not("published_version_id", "is", null);
  if (ea) throw new Error(`usos_agentes: ${ea.message}`);
  const published = (agents ?? []) as { name: string; published_version_id: string }[];
  if (published.length > 0) {
    const { data: versionsLocal, error: ev } = await admin
      .from("ai_agent_versions")
      .select("id, system_prompt")
      .eq("organization_id", orgId)
      .in("id", published.map((a) => a.published_version_id));
    if (ev) throw new Error(`usos_prompts: ${ev.message}`);
    const prompt = new Map(((versionsLocal ?? []) as { id: string; system_prompt: string | null }[]).map((v) => [v.id, v.system_prompt ?? ""]));
    for (const a of published) {
      if ((prompt.get(a.published_version_id) ?? "").includes(targetLocal.name)) usages.push({ tipo: "agente", nome: a.name });
    }
  }
  return usages;
}

export type ManagementResult =
  | { ok: true; acao: "editar" | "apagar" }
  | { ok: false; codigo: "em_uso"; usos: { tipo: "fluxo" | "agente"; nome: string }[] };

export async function executeManagement(
  ops: ChannelTemplateOps,
  admin: SupabaseClient,
  scopeLocal: ManagementScope,
  body: ManagementAction,
): Promise<ManagementResult> {
  if (body.acao === "editar") {
    await ops.update({
      organizationId: scopeLocal.orgId,
      sessionRef: scopeLocal.sessionRef,
      name: body.name,
      language: body.language,
      patch: { components: body.components },
    });
    return { ok: true, acao: "editar" };
  }

  const ids = await connectionTemplateRows(admin, scopeLocal, body);

  if (!body.confirmado) {
    const usagesLocal = await templateUsage(admin, scopeLocal.orgId, { name: body.name, ids });
    if (usagesLocal.length > 0) return { ok: false, codigo: "em_uso", usos: usagesLocal };
  }

  await ops.remove({
    organizationId: scopeLocal.orgId,
    sessionRef: scopeLocal.sessionRef,
    name: body.name,
    language: body.language,
  });
  if (ids.length > 0) {
    const { error: ed } = await admin
      .from("meta_templates")
      .delete()
      .eq("organization_id", scopeLocal.orgId)
      .in("id", ids);
    if (ed) throw new Error(`modelo_espelho_apagar: ${ed.message}`);
  }
  return { ok: true, acao: "apagar" };
}
