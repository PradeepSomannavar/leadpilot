/** Ação `add_tag` — a junção das etiquetas acontece DENTRO do banco (issue #2888). */
import { originFromAutomationEvent } from "@/lib/atendimento/origem-automacao";
import { registerAction } from "@/lib/automation/actions";
import { etiquetasGoogleAds } from "@/lib/automation/etiquetas-google-ads";
import type { ActionCtx, ActionResultDetail } from "@/lib/automation/types";

type Destino = "card" | "contato";

/** A função SQL que faz a junção na linha alvo — uma por tabela (migration 0682). */
type RpcDaJuncao = "fn_lead_adicionar_etiquetas" | "fn_contato_adicionar_etiquetas";

type Alvo = {
  table: "crm_leads" | "contacts";
  id: string;
  event: "lead.tag_added" | "contact.tag_added";
  kind: "crm_lead" | "contact";
  rpc: RpcDaJuncao;
  /** A foto do CONTEXTO, quando o alvo é ela mesma (card manda) — é ela que as
   *  próximas regras do mesmo evento enxergam. */
  foto?: { tags?: string[] };
};

/** O que a função devolve: o que ficou GRAVADO e o que ESTA chamada acrescentou. */
type RetornoDaJuncao = { tags?: unknown; adicionadas?: unknown };

function lista(valor: unknown): string[] {
  return Array.isArray(valor) ? valor.map(String) : [];
}

async function execute(ctx: ActionCtx, config: Record<string, unknown>): Promise<ActionResultDetail> {
  const literais = Array.isArray(config.tags) ? config.tags.map(String) : [];
  const automaticas = etiquetasGoogleAds(ctx.context, config.google_ads_fields);
  // As literais mantêm a semântica antiga. A opção nova usa a mesma junção
  // atômica, destino e evento, dentro do teto nativo de dez por ação.
  const tags = [...literais, ...automaticas.slice(0, Math.max(0, 10 - literais.length))];
  if (!tags.length) return { type: "add_tag", status: "skipped", detail: { reason: "no_tags" } };

  const destino: Destino = config.destino === "contato" ? "contato" : "card";

  const lead = ctx.context.lead as { id: string; contact_id?: string; tags?: string[] } | undefined;
  const contact = ctx.context.contact as { id: string; tags?: string[] } | undefined;

  let target: Alvo;
  if (destino === "contato") {
    // O contato do LEAD primeiro (é o vínculo que a issue pede); o do contexto
    // cobre o evento que chega sem lead — aí "contato" já é o alvo natural.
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

  // A junção acontece no `UPDATE` da função, sobre a linha vigente. Mandar a
  // lista pronta (como antes) é o que perdia a etiqueta do evento concorrente.
  const parametros =
    target.table === "contacts"
      ? { p_org: ctx.organizationId, p_contato: target.id, p_etiquetas: tags }
      : { p_org: ctx.organizationId, p_lead: target.id, p_etiquetas: tags };

  const { data, error } = await ctx.admin.rpc(target.rpc, parametros);
  if (error) return { type: "add_tag", status: "failed", error: error.message };

  // Nulo = linha inexistente OU de outra organização: nada foi lido, nada foi
  // gravado, e a ação não anuncia alteração que não houve.
  if (data === null || data === undefined) {
    if (destino === "contato") return { type: "add_tag", status: "skipped", detail: { reason: "no_contact" } };
    return { type: "add_tag", status: "skipped", detail: { reason: "no_target" } };
  }

  const retorno = data as RetornoDaJuncao;
  const merged = lista(retorno.tags);
  const added = lista(retorno.adicionadas);

  // A foto do contexto carrega o que o banco devolveu como gravado.
  if (target.foto) target.foto.tags = merged;

  // Já tinha todas: não houve escrita (a função devolve `adicionadas` vazio sem
  // tocar na linha) e não há evento a anunciar.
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
