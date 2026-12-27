import type { SupabaseClient } from "@supabase/supabase-js";

import type { FlowNode } from "./graph-schema";

const UUID_RX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;


export interface AccountTemplates {
  prontos: ReadonlySet<string>;
  doCanal: ReadonlySet<string>;
}


export function referencedTemplateIds(nodes: readonly FlowNode[]): string[] {
  const ids = new Set<string>();
  for (const node of nodes) {
    if (node.type !== "action") continue;
    const cfg = node.config;
    if (cfg.mode === "template" && cfg.template_id) ids.add(cfg.template_id);
    if (cfg.mode === "ai_message" && cfg.fallback_template_id) ids.add(cfg.fallback_template_id);
  }
  return [...ids];
}


export async function loadReferencedTemplates(
  client: SupabaseClient,
  orgId: string,
  nodes: readonly FlowNode[],
): Promise<{ ok: true; modelos: AccountTemplates } | { ok: false; mensagem: string }> {


  const ids = referencedTemplateIds(nodes).filter((id) => UUID_RX.test(id));
  if (ids.length === 0) return { ok: true, modelos: { prontos: new Set(), doCanal: new Set() } };

  const [ready, ofChannel] = await Promise.all([
    client.from("message_templates").select("id").eq("organization_id", orgId).in("id", ids),
    client.from("meta_templates").select("id").eq("organization_id", orgId).in("id", ids),
  ]);


  const errorLocal = ready.error ?? ofChannel.error;
  if (errorLocal) return { ok: false, mensagem: errorLocal.message };

  const idsOf = (rows: { id: unknown }[] | null) => new Set((rows ?? []).map((l) => String(l.id)));
  return { ok: true, modelos: { prontos: idsOf(ready.data), doCanal: idsOf(ofChannel.data) } };
}
