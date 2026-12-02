
import type pg from "pg";

import { TAMANHO_MAXIMO_DA_TAG, normalizarTag, normalizarTags } from "@/lib/contacts/tag-normalizada";
import { emitAgentActivityForContact } from "@/lib/leads/agent-activity";
import { resolveActiveLeadForContact, type LeadCandidate } from "@/lib/leads/active-lead";

const LIMIT_OF_TAGS = 20;

export type EtiquetaDoProduto =
  | {
      etiquetou: true;
      leadId: string;
      etiqueta: string;

      falhasDoRastro: string[];
    }
  | {
      etiquetou: false;
      motivo:
        | "codigo_invalido"
        | "sem_negocio_aberto"
        | "mais_de_um_negocio_aberto"
        | "ja_tinha"
        | "teto_de_etiquetas"

        | "mudou_no_meio";
      leadId?: string;
      etiqueta?: string;
    };


export function etiquetaDoCodigo(code: string): string | null {
  const clean = code.trim();


  if (clean === "" || clean.length > TAMANHO_MAXIMO_DA_TAG) return null;
  return normalizarTag(clean);
}

interface ContactDeal extends LeadCandidate {
  tags: string[] | null;
}

export async function etiquetarNegocioComProdutoApresentado(
  pool: pg.Pool,
  input: {
    organizationId: string;

    contactId: string;
    codigo: string;
    agentId?: string | null;

    messageId?: string | null;
  },
): Promise<EtiquetaDoProduto> {
  const tag = etiquetaDoCodigo(input.codigo);
  if (tag === null) return { etiquetou: false, motivo: "codigo_invalido" };

  const { rows } = await pool.query<ContactDeal>(
    `select l.id, l.organization_id, l.pipeline_id, l.status,
            l.last_activity_at, l.created_at, l.tags
       from crm_leads l
      where l.organization_id = $1 and l.contact_id = $2`,
    [input.organizationId, input.contactId],
  );

  const openItems = rows.filter((r) => r.status === "open");
  if (openItems.length > 1) return { etiquetou: false, motivo: "mais_de_um_negocio_aberto", etiqueta: tag };
  const target = resolveActiveLeadForContact(rows);
  if (!target.routed) return { etiquetou: false, motivo: "sem_negocio_aberto", etiqueta: tag };

  const currentItems = normalizarTags(openItems[0]?.tags ?? []);
  if (currentItems.includes(tag)) {
    return { etiquetou: false, motivo: "ja_tinha", leadId: target.leadId, etiqueta: tag };
  }
  if (currentItems.length >= LIMIT_OF_TAGS) {
    return { etiquetou: false, motivo: "teto_de_etiquetas", leadId: target.leadId, etiqueta: tag };
  }



  const { rows: storedItems } = await pool.query<{ tags: string[] }>(
    `update crm_leads
        set tags = array_append(coalesce(tags, '{}'::text[]), $3::text),
            updated_at = now()
      where organization_id = $1 and id = $2 and status = 'open'
        and not ($3::text = any(coalesce(tags, '{}'::text[])))
        and coalesce(cardinality(tags), 0) < $4
      returning tags`,
    [input.organizationId, target.leadId, tag, LIMIT_OF_TAGS],
  );
  const stored = storedItems[0];
  if (!stored) return { etiquetou: false, motivo: "mudou_no_meio", leadId: target.leadId, etiqueta: tag };

  const failuresOfTrace: string[] = [];
  const failed = (where: string, err: unknown) =>
    failuresOfTrace.push(`${where}: ${(err instanceof Error ? err.message : String(err)).slice(0, 120)}`);



  try {
    await pool.query(`select public.emit_event($1, $2, $3, $4::jsonb, $5::jsonb, $6)`, [
      "lead.tag_added",
      "crm_lead",
      target.leadId,
      JSON.stringify({ added_tags: [tag], tags: stored.tags }),
      JSON.stringify({ via: "produto_apresentado", agent_id: input.agentId ?? null }),
      input.organizationId,
    ]);
  } catch (err) {
    failed("evento", err);
  }



  try {
    await emitAgentActivityForContact({
      pool,
      organizationId: input.organizationId,
      contactId: input.contactId,
      type: "lead_edited",
      sourceModule: "agent",
      sourceId: input.messageId ?? null,
      ...(input.agentId ? { agentId: input.agentId } : {}),
      reason: `Added the tag «${tag}»: the assistant presented this product with the catalog photos`,
      payload: { fields: ["tags"], added_tags: [tag] },
    });
  } catch (err) {
    failed("linha_do_tempo", err);
  }

  return { etiquetou: true, leadId: target.leadId, etiqueta: tag, falhasDoRastro: failuresOfTrace };
}
