
import { registerAction } from "@/lib/automation/actions";
import { normalizarTags } from "@/lib/contacts/tag-normalizada";
import type { ActionCtx, ActionResultDetail } from "@/lib/automation/types";

type Destination = "card" | "contato";

type Target = {
  table: "crm_leads" | "contacts";
  id: string;
  rpc: "fn_lead_remover_etiquetas" | "fn_contato_remover_etiquetas";

  foto?: { tags?: string[] };
};

type RemovalResult = { tags?: unknown; removidas?: unknown };

function list(value: unknown): string[] {
  return Array.isArray(value) ? value.map(String) : [];
}

async function execute(ctx: ActionCtx, config: Record<string, unknown>): Promise<ActionResultDetail> {
  const tags = Array.isArray(config.tags) ? config.tags.map(String).filter((t) => t.trim() !== "") : [];
  if (!tags.length) return { type: "remove_tag", status: "skipped", detail: { reason: "no_tags" } };

  const destination: Destination = config.destino === "contato" ? "contato" : "card";

  const lead = ctx.context.lead as { id: string; contact_id?: string; tags?: string[] } | undefined;
  const contact = ctx.context.contact as { id: string; tags?: string[] } | undefined;

  let target: Target;
  if (destination === "contato") {
    const contactId = lead?.contact_id ?? contact?.id;
    if (!contactId) return { type: "remove_tag", status: "skipped", detail: { reason: "no_contact" } };
    target = {
      table: "contacts",
      id: contactId,
      rpc: "fn_contato_remover_etiquetas",
      foto: contact && contact.id === contactId ? contact : undefined,
    };
  } else if (lead) {
    target = { table: "crm_leads", id: lead.id, rpc: "fn_lead_remover_etiquetas", foto: lead };
  } else if (contact) {
    target = { table: "contacts", id: contact.id, rpc: "fn_contato_remover_etiquetas", foto: contact };
  } else {
    return { type: "remove_tag", status: "skipped", detail: { reason: "no_target" } };
  }

  const parameters =
    target.table === "contacts"
      ? { p_org: ctx.organizationId, p_contato: target.id, p_etiquetas: [...tags, ...normalizarTags(tags)] }
      : { p_org: ctx.organizationId, p_lead: target.id, p_etiquetas: tags };

  const { data, error } = await ctx.admin.rpc(target.rpc, parameters);
  if (error) return { type: "remove_tag", status: "failed", error: error.message };


  if (data === null || data === undefined) {
    if (destination === "contato") return { type: "remove_tag", status: "skipped", detail: { reason: "no_contact" } };
    return { type: "remove_tag", status: "skipped", detail: { reason: "no_target" } };
  }

  const result = data as RemovalResult;
  if (target.foto) target.foto.tags = list(result.tags);
  const removed = list(result.removidas);
  const trace = { removed, alvo: target.table, alvo_id: target.id };
  return {
    type: "remove_tag",
    status: "success",
    detail: removed.length ? trace : { ...trace, reason: "nada_a_tirar" },
  };
}

registerAction({ type: "remove_tag", execute });
