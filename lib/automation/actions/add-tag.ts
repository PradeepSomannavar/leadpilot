
import { originFromAutomationEvent } from "@/lib/atendimento/origem-automacao";
import { registerAction } from "@/lib/automation/actions";
import { etiquetasGoogleAds } from "@/lib/automation/etiquetas-google-ads";
import type { ActionCtx, ActionResultDetail } from "@/lib/automation/types";

type Destination = "card" | "contato";


type JoinRpc = "fn_lead_adicionar_etiquetas" | "fn_contato_adicionar_etiquetas";

type Target = {
  table: "crm_leads" | "contacts";
  id: string;
  event: "lead.tag_added" | "contact.tag_added";
  kind: "crm_lead" | "contact";
  rpc: JoinRpc;

  foto?: { tags?: string[] };
};


type JoinResult = { tags?: unknown; adicionadas?: unknown };

function list(value: unknown): string[] {
  return Array.isArray(value) ? value.map(String) : [];
}

async function execute(ctx: ActionCtx, config: Record<string, unknown>): Promise<ActionResultDetail> {
  const literals = Array.isArray(config.tags) ? config.tags.map(String) : [];
  const automatic = etiquetasGoogleAds(ctx.context, config.google_ads_fields);


  const tags = [...literals, ...automatic.slice(0, Math.max(0, 10 - literals.length))];
  if (!tags.length) return { type: "add_tag", status: "skipped", detail: { reason: "no_tags" } };

  const destination: Destination = config.destino === "contato" ? "contato" : "card";

  const lead = ctx.context.lead as { id: string; contact_id?: string; tags?: string[] } | undefined;
  const contact = ctx.context.contact as { id: string; tags?: string[] } | undefined;

  let target: Target;
  if (destination === "contato") {


    const contactId = lead?.contact_id ?? contact?.id;
    if (!contactId) return { type: "add_tag", status: "skipped", detail: { reason: "no_contact" } };
    target = {
      table: "contacts",
      id: contactId,
      event: "contact.tag_added",
      kind: "contact",
      rpc: "fn_contato_adicionar_etiquetas",
    };
  } else if (lead) {
    target = {
      table: "crm_leads",
      id: lead.id,
      event: "lead.tag_added",
      kind: "crm_lead",
      rpc: "fn_lead_adicionar_etiquetas",
      foto: lead,
    };
  } else if (contact) {
    target = {
      table: "contacts",
      id: contact.id,
      event: "contact.tag_added",
      kind: "contact",
      rpc: "fn_contato_adicionar_etiquetas",
      foto: contact,
    };
  } else {
    return { type: "add_tag", status: "skipped", detail: { reason: "no_target" } };
  }



  const parameters =
    target.table === "contacts"
      ? { p_org: ctx.organizationId, p_contato: target.id, p_etiquetas: tags }
      : { p_org: ctx.organizationId, p_lead: target.id, p_etiquetas: tags };

  const { data, error } = await ctx.admin.rpc(target.rpc, parameters);
  if (error) return { type: "add_tag", status: "failed", error: error.message };



  if (data === null || data === undefined) {
    if (destination === "contato") return { type: "add_tag", status: "skipped", detail: { reason: "no_contact" } };
    return { type: "add_tag", status: "skipped", detail: { reason: "no_target" } };
  }

  const result = data as JoinResult;
  const merged = list(result.tags);
  const added = list(result.adicionadas);


  if (target.foto) target.foto.tags = merged;



  if (!added.length) return { type: "add_tag", status: "success", detail: { added: [] } };

  const contactId =
    target.table === "contacts" ? target.id : (lead?.contact_id ?? contact?.id);
  const serviceOrigin = contactId
    ? await originFromAutomationEvent(ctx, contactId)
    : null;

  const metadata: Record<string, unknown> = {};
  if (ctx.ruleId) metadata.caused_by_rule = ctx.ruleId;
  await ctx.admin.rpc("emit_event", {
    p_event_type: target.event,
    p_entity_kind: target.kind,
    p_entity_id: target.id,
    p_payload: { added_tags: added, tags: merged, service_origin: serviceOrigin },
    p_metadata: metadata,
    p_organization_id: ctx.organizationId,
  });
  return { type: "add_tag", status: "success", detail: { added } };
}

registerAction({ type: "add_tag", execute });
