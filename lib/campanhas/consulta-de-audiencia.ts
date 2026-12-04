
import type { SupabaseClient } from "@supabase/supabase-js";

import { CAMPANHAS_VIVAS, limiteDeSilencio, usaNegocio, type FiltroDeAudiencia } from "./audiencia";
import { nomeDoContato } from "@/lib/contacts/rotulo-do-contato";
import { recusouMarketing, type CandidatoDaAudiencia } from "./elegibilidade";
import { camposUsadosNoTexto, type CamposPersonalizados } from "./renderizador";
import { buscaEmLotes } from "@/lib/supabase/em-lotes";


const POSTGREST_PAGE = 1000;


const DEAL_ID_LIMIT = 20_000;


interface ReadCursor {
  created_at: string;
  id: string;
}


function filterAfterOfCursor(cursor: ReadCursor, order: "asc" | "desc"): string {
  const op = order === "asc" ? "gt" : "lt";
  return `created_at.${op}.${cursor.created_at},and(created_at.eq.${cursor.created_at},id.${op}.${cursor.id})`;
}


function advanced(previous: ReadCursor, newValue: ReadCursor, order: "asc" | "desc"): boolean {
  const step = ordinal(newValue.created_at, previous.created_at) || ordinal(newValue.id, previous.id);
  return order === "asc" ? step > 0 : step < 0;
}

interface ContactRow {
  id: string;

  created_at: string;
  name: string | null;
  display_name: string | null;
  phone_number: string | null;

  email: string | null;
  is_blocked: boolean;
  is_personal: boolean;
  is_anonymized: boolean;
  consent: unknown;

  custom_fields?: unknown;
}


const CONTACT_COLUMNS =
  "id, name, display_name, phone_number, email, is_blocked, is_personal, is_anonymized, consent";


export async function buscarCandidatos(
  admin: SupabaseClient,
  entry: {
    organizationId: string;
    filtro: FiltroDeAudiencia;
    agora: Date;
    corpo?: string;

    lerCamposDoNegocio?: boolean;
  },
): Promise<{ candidatos: CandidatoDaAudiencia[]; truncado: boolean }> {
  const { organizationId, filtro: filter, agora: now } = entry;


  const ofText = camposUsadosNoTexto(entry.corpo ?? "");
  const fieldsOfText = { ...ofText, lead: ofText.lead || entry.lerCamposDoNegocio === true };
  const columnsOfContact = fieldsOfText.contato ? ", custom_fields" : "";



  let idsByDeal: string[] | null = null;
  let truncated = false;
  if (usaNegocio(filter)) {


    const queryOfDeals = () => {
      let query = admin
        .from("crm_leads")
        .select("contact_id, created_at, id")
        .eq("organization_id", organizationId)
        .not("contact_id", "is", null)
        .order("created_at", { ascending: true })
        .order("id", { ascending: true });
      if (filter.funis.length > 0) query = query.in("pipeline_id", filter.funis);
      if (filter.etapas.length > 0) query = query.in("stage_id", filter.etapas);
      if (filter.responsaveis.length > 0) query = query.in("owner_user_id", filter.responsaveis);
      if (filter.situacoes_do_negocio.length > 0) {
        query = query.in("status", filter.situacoes_do_negocio);
      }
      return query;
    };
    const rowsOfDeal: Array<{ contact_id: string; created_at: string; id: string }> = [];
    let cursor: ReadCursor | null = null;
    for (;;) {
      let page = queryOfDeals().limit(POSTGREST_PAGE);
      if (cursor) page = page.or(filterAfterOfCursor(cursor, "asc"));
      const { data, error } = await page;
      if (error) throw new Error(`audience: deals — ${error.message}`);
      const read = (data ?? []) as unknown as typeof rowsOfDeal;
      if (read.length === 0) break;
      const last = read[read.length - 1]!;
      const newValue = { created_at: last.created_at, id: last.id };
      if (cursor && !advanced(cursor, newValue, "asc")) {
        throw new Error("audience: audiencia_page_did_not_advance");
      }
      cursor = newValue;
      rowsOfDeal.push(...read);
      if (rowsOfDeal.length >= DEAL_ID_LIMIT) {


        rowsOfDeal.length = DEAL_ID_LIMIT;
        const lastOfLimit = rowsOfDeal[rowsOfDeal.length - 1]!;
        const { data: remaining, error: errorRemaining } = await queryOfDeals()
          .or(filterAfterOfCursor({ created_at: lastOfLimit.created_at, id: lastOfLimit.id }, "asc"))
          .limit(1);
        if (errorRemaining) throw new Error(`audience: deals — ${errorRemaining.message}`);
        truncated = (remaining ?? []).length > 0;
        break;
      }
    }
    idsByDeal = [...new Set(rowsOfDeal.map((l) => l.contact_id))];


    if (idsByDeal.length === 0) return { candidatos: [], truncado: truncated };
  }


  const excluded = new Set(filter.excluir_contatos);
  const queryOfContacts = () => {
    let query = admin
      .from("contacts")
      .select(CONTACT_COLUMNS + columnsOfContact + ", created_at")
      .eq("organization_id", organizationId)


      .eq("kind", "person")

      .is("is_merged_into", null)
      .order("created_at", { ascending: true })
      .order("id", { ascending: true });
    if (filter.com_todas_tags.length > 0) query = query.contains("tags", filter.com_todas_tags);
    if (filter.com_alguma_tag.length > 0) query = query.overlaps("tags", filter.com_alguma_tag);
    if (filter.sem_tags.length > 0) {
      query = query.not("tags", "ov", `{${filter.sem_tags.map(quote).join(",")}}`);
    }
    if (filter.origens.length > 0) query = query.in("source", filter.origens);
    if (filter.sem_interacao_ha_dias !== null) {
      const limit = limiteDeSilencio(filter.sem_interacao_ha_dias, now).toISOString();


      query = query.or(`last_activity_at.is.null,last_activity_at.lt.${limit}`);
    }
    if (filter.com_interacao_ha_dias !== null) {
      query = query.gte(
        "last_activity_at",
        limiteDeSilencio(filter.com_interacao_ha_dias, now).toISOString(),
      );
    }
    if (filter.cadastrado_de) query = query.gte("created_at", filter.cadastrado_de);
    if (filter.cadastrado_ate) query = query.lte("created_at", filter.cadastrado_ate);
    return query;
  };



  let rows: ContactRow[];
  if (idsByDeal) {


    const { data, error } = await buscaEmLotes<ContactRow>(idsByDeal, async (batch) => {
      const { data: page, error: errorLocal } = await queryOfContacts().in("id", batch);
      return { data: (page ?? null) as unknown as ContactRow[] | null, error: errorLocal };
    });
    if (error) throw new Error(`audience: contacts — ${error.message}`);
    rows = data.filter((l) => !excluded.has(l.id));


    rows.sort((a, b) => ordinal(a.created_at, b.created_at) || ordinal(a.id, b.id));
  } else {


    rows = [];
    let cursorContacts: ReadCursor | null = null;
    for (;;) {
      let query = queryOfContacts().limit(POSTGREST_PAGE);
      if (cursorContacts) query = query.or(filterAfterOfCursor(cursorContacts, "asc"));
      const { data, error } = await query;
      if (error) throw new Error(`audience: contacts — ${error.message}`);
      const page = (data ?? []) as unknown as ContactRow[];
      if (page.length === 0) break;
      const last = page[page.length - 1]!;
      const newValue = { created_at: last.created_at, id: last.id };
      if (cursorContacts && !advanced(cursorContacts, newValue, "asc")) {
        throw new Error("audience: audiencia_page_did_not_advance");
      }
      cursorContacts = newValue;
      for (const l of page) if (!excluded.has(l.id)) rows.push(l);
      if (rows.length >= filter.limite) break;
    }
  }
  if (rows.length > filter.limite) rows = rows.slice(0, filter.limite);



  const alreadyHas = new Set(rows.map((l) => l.id));


  const missing = [...new Set(filter.incluir_contatos)].filter((id) => !alreadyHas.has(id));
  if (missing.length > 0) {

    const { data: extras, error: errorExtras } = await buscaEmLotes<ContactRow>(
      missing,
      async (batch) => {
        const { data: page, error: errorLocal } = await admin
          .from("contacts")
          .select(CONTACT_COLUMNS + columnsOfContact + ", created_at")
          .eq("organization_id", organizationId)
          .eq("kind", "person")
          .in("id", batch);
        return { data: (page ?? null) as unknown as ContactRow[] | null, error: errorLocal };
      },
    );
    if (errorExtras) throw new Error(`audience: included — ${errorExtras.message}`);
    rows.push(...(extras ?? []));
  }



  const leads = fieldsOfText.lead
    ? await mostRecentLeads(admin, organizationId, rows.map((l) => l.id))
    : null;

  return {
    candidatos: rows.map((l) => ({
      contactId: l.id,
      nome: nomeDoContato(l),
      telefone: l.phone_number,


      email: l.email,
      bloqueado: l.is_blocked,
      pessoal: l.is_personal === true,
      anonimizado: l.is_anonymized,
      recusouMarketing: recusouMarketing(l.consent),
      ...(fieldsOfText.contato ? { contato: mapOfJson(l.custom_fields) } : {}),
      ...(leads ? { lead: leads.get(l.id) ?? null } : {}),
    })),
    truncado: truncated,
  };
}


export async function camposDoDestinatario(
  admin: SupabaseClient,
  entry: { organizationId: string; contactId: string; corpo: string; lerCamposDoNegocio?: boolean },
): Promise<{ lead?: CamposPersonalizados | null; contato?: CamposPersonalizados | null }> {
  const ofText = camposUsadosNoTexto(entry.corpo);
  const fields = { ...ofText, lead: ofText.lead || entry.lerCamposDoNegocio === true };
  if (!fields.lead && !fields.contato) return {};
  const output: { lead?: CamposPersonalizados | null; contato?: CamposPersonalizados | null } = {};
  if (fields.contato) {
    const { data, error } = await admin
      .from("contacts")
      .select("custom_fields")
      .eq("organization_id", entry.organizationId)
      .eq("id", entry.contactId)
      .maybeSingle();
    if (error) throw new Error(`audience: contact fields — ${error.message}`);
    output.contato = mapOfJson((data as { custom_fields?: unknown } | null)?.custom_fields);
  }
  if (fields.lead) {
    const leads = await mostRecentLeads(admin, entry.organizationId, [entry.contactId]);
    output.lead = leads.get(entry.contactId) ?? null;
  }
  return output;
}


async function mostRecentLeads(
  admin: SupabaseClient,
  organizationId: string,
  contactIds: readonly string[],
): Promise<Map<string, CamposPersonalizados | null>> {
  const map = new Map<string, CamposPersonalizados | null>();
  if (contactIds.length === 0) return map;
  const { data, error } = await buscaEmLotes(contactIds, async (batch) => {
    const rows: Array<{
      contact_id: string;
      custom_fields: unknown;
      created_at: string;
      id: string;
    }> = [];

    let cursor: ReadCursor | null = null;
    for (;;) {
      let query = admin
        .from("crm_leads")
        .select("contact_id, custom_fields, created_at, id")
        .eq("organization_id", organizationId)
        .in("contact_id", batch)
        .not("contact_id", "is", null)
        .order("created_at", { ascending: false })
        .order("id", { ascending: false })
        .limit(POSTGREST_PAGE);
      if (cursor) query = query.or(filterAfterOfCursor(cursor, "desc"));
      const { data: page, error: errorLocal } = await query;
      if (errorLocal) return { data: null, error: errorLocal };
      const read = (page ?? []) as unknown as typeof rows;
      if (read.length === 0) return { data: rows, error: null };
      const last = read[read.length - 1]!;
      const newValue = { created_at: last.created_at, id: last.id };
      if (cursor && !advanced(cursor, newValue, "desc")) {
        return { data: null, error: { message: "audiencia_page_did_not_advance" } };
      }
      cursor = newValue;
      rows.push(...read);
    }
  });
  if (error) throw new Error(`audience: contacts' deals — ${error.message}`);
  for (const row of data) {
    if (map.has(row.contact_id)) continue;
    map.set(row.contact_id, mapOfJson(row.custom_fields));
  }
  return map;
}


function mapOfJson(value: unknown): CamposPersonalizados | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return value as CamposPersonalizados;
}



export async function contatosJaEmCampanha(
  admin: SupabaseClient,
  organizationId: string,
  except?: string,
): Promise<Set<string>> {
  let live = admin
    .from("campaigns")
    .select("id")
    .eq("organization_id", organizationId)
    .in("status", CAMPANHAS_VIVAS);
  if (except) live = live.neq("id", except);
  const { data: campaigns, error } = await live;
  if (error) throw new Error(`audience: live campaigns — ${error.message}`);
  const ids = (campaigns ?? []).map((c) => (c as { id: string }).id);
  if (ids.length === 0) return new Set();

  const { data, error: errorDest } = await admin
    .from("campaign_recipients")
    .select("contact_id")
    .eq("organization_id", organizationId)
    .in("campaign_id", ids);
  if (errorDest) throw new Error(`audience: committed — ${errorDest.message}`);
  return new Set((data ?? []).map((r) => (r as { contact_id: string }).contact_id));
}

function ordinal(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}


function quote(value: string): string {
  return `"${value.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}



export async function contatosQueRecusaramMarketingNaPlataforma(
  admin: SupabaseClient,
  organizationId: string,
): Promise<Set<string>> {
  const { data, error } = await admin
    .from("campaign_recipients")
    .select("contact_id")
    .eq("organization_id", organizationId)
    .eq("status", "failed")
    .or("last_error_code.eq.131050,last_error_detail.like.131050*")
    .limit(10_000);
  if (error) throw new Error(`audience: marketing refusals on the platform — ${error.message}`);
  return new Set(((data ?? []) as Array<{ contact_id: string }>).map((l) => l.contact_id));
}
