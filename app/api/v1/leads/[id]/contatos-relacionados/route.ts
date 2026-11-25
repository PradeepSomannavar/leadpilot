/** /api/v1/leads/[id]/contatos-relacionados — the other people on a deal. */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";
import { z } from "zod";

import { ok, fail } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { nomeDoContato } from "@/lib/contacts/rotulo-do-contato";
import { loadAuthUser } from "@/lib/auth/server";
import { requireRole } from "@/lib/auth/require-role";
import { traduzir } from "@/lib/i18n/dicionario";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { createClient } from "@/lib/supabase/server";
import { logger } from "@/lib/logger";

export const dynamic = "force-dynamic";

/** The VOCABULARY OF THIS LINK, in one place. */
export const ALVO_DE_CONTATO = "contact" as const;
export const VINCULO_DE_CONTATO = "related" as const;

interface RouteCtx {
  params: Promise<{ id: string }>;
}

interface ContactRow {
  id: string;
  organization_id: string;
  name: string | null;
  display_name: string | null;
  is_merged_into: string | null;
  is_anonymized: boolean;
  phone_number?: string | null;
}

/** What the screen receives per person: the anchor, name, role and LGPD status. */
export interface ContatoRelacionado {
  contact_id: string;
  nome: string | null;
  papel: string | null;
  anonimizado: boolean;
  /**
      * The person's number and most recent conversation (#3669): with the buyer
      * and the store's landline in the same list, the number IS what distinguishes them, and …
   */
  telefone?: string;
  conversa_id?: string;
}

/**
  * `metadata.papel` is free text, capped at 40 (the same rule as below);
  * here we only read what came in.
 */
function roleFromMetadata(metadata: unknown): string | null {
  const raw = (metadata as { papel?: unknown } | null | undefined)?.papel;
  return typeof raw === "string" && raw.trim() !== "" ? raw.trim() : null;
}

export async function GET(_req: NextRequest, ctx: RouteCtx): Promise<Response> {
  const requestId = randomUUID();
  const { id: leadId } = await ctx.params;

  const supabase = await createClient();
  const {
    data: { user },
    error: authErr,
  } = await supabase.auth.getUser();
  if (authErr || !user) {
    return fail("unauthenticated", "Auth required.", 401, { requestId });
  }
  const authUser = await loadAuthUser();
  const t = (text: string) => traduzir(text, authUser?.idioma ?? "en");

    // The lead comes through the caller's RLS — it proves the organization, never the body.
  const { data: lead, error: leadErr } = await supabase
    .from("crm_leads")
    .select("id, organization_id")
    .eq("id", leadId)
    .maybeSingle();
  if (leadErr) return fail("internal_error", leadErr.message, 500, { requestId });
  if (!lead) return fail("not_found", t("Deal not found."), 404, { requestId });
  const orgId = (lead as { organization_id: string }).organization_id;

    // EXPLICIT tenant filter on the table (multi-tenancy doctrine in CLAUDE.md),
    // not just RLS:
  const { data: links, error: linksErr } = await supabase
    .from("crm_lead_links")
    .select("target_id, metadata")
    .eq("lead_id", leadId)
    .eq("organization_id", orgId)
    .eq("target_kind", ALVO_DE_CONTATO)
    .eq("link_kind", VINCULO_DE_CONTATO)
        // Explicit ordering: otherwise list order and which role wins during
        // deduplication would depend on the table's physical order.
    .order("created_at", { ascending: true });
  if (linksErr) return fail("internal_error", linksErr.message, 500, { requestId });

  const linkRows = (links ?? []) as unknown as { target_id: string; metadata: unknown }[];
  const targets = [...new Set(linkRows.map((l) => l.target_id))];
  if (targets.length === 0) return ok([], { requestId });

  const { data: contacts, error: contactsError } = await supabase
    .from("contacts")
    .select("id, organization_id, name, display_name, is_merged_into, is_anonymized, phone_number")
    .in("id", targets);
  if (contactsError) return fail("internal_error", contactsError.message, 500, { requestId });

  const byId = new Map<string, ContactRow>();
  for (const c of (contacts ?? []) as unknown as ContactRow[]) byId.set(c.id, c);

    // Follow the tombstone chain until the pointer stops. 5 iterations max:
  for (let volta = 0; volta < 5; volta++) {
    const ponteiros = [
      ...new Set(
        [...byId.values()]
          .map((c) => c.is_merged_into)
          .filter((id): id is string => !!id && !byId.has(id)),
      ),
    ];
    if (ponteiros.length === 0) break;
    const { data: vencedores, error: vencedoresErr } = await supabase
      .from("contacts")
      .select("id, organization_id, name, display_name, is_merged_into, is_anonymized, phone_number")
      .in("id", ponteiros);
    if (vencedoresErr) return fail("internal_error", vencedoresErr.message, 500, { requestId });
    const newRows = (vencedores ?? []) as unknown as ContactRow[];
    if (newRows.length === 0) break;
    for (const v of newRows) byId.set(v.id, v);
  }

  const result: ContatoRelacionado[] = [];
  const seen = new Set<string>();
  for (const link of linkRows) {
    let contact = byId.get(link.target_id) ?? null;
    const visited = new Set<string>();
    while (contact?.is_merged_into && !visited.has(contact.id)) {
      visited.add(contact.id);
      contact = byId.get(contact.is_merged_into) ?? null;
    }
    if (!contact) continue; // alvo apagado e sem vencedor resolvível: sem tela. DEFESA EM
        // DEPTH BEYOND RLS — `target_id` is not an FK.
    if (contact.organization_id !== orgId) continue;
    if (seen.has(contact.id)) continue;
    seen.add(contact.id);
    const anonimizado = contact.is_anonymized === true;
    result.push({
      contact_id: contact.id,
      nome: nomeDoContato(contact),
      papel: roleFromMetadata(link.metadata),
      anonimizado,
            // The LGPD cascade already redacted the anonymized person's number; the route won't
            // show it anyway, so this doesn't depend on redaction having run.
      ...(!anonimizado && contact.phone_number ? { telefone: contact.phone_number } : {}),
    });
  }

    // Each person's CONVERSATION, the most recent (same order as the board, route
  // `pipelines/[id]/board`).
  if (result.length > 0) {
    const { data: conversations, error: conversationsError } = await supabase
      .from("conversations")
      .select("id, contact_id, last_message_at")
      .eq("organization_id", orgId)
      .in(
        "contact_id",
        result.map((p) => p.contact_id),
      )
      .order("last_message_at", { ascending: false, nullsFirst: false });
    if (conversationsError) {
      logger.warn("contatos-relacionados: conversas não lidas", {
        requestId,
        error: conversationsError.message,
      });
    } else {
      const conversationByContact = new Map<string, string>();
      for (const c of (conversations ?? []) as unknown as { id: string; contact_id: string }[]) {
        if (!conversationByContact.has(c.contact_id)) conversationByContact.set(c.contact_id, c.id);
      }
      for (const pessoa of result) {
        const conversation = conversationByContact.get(pessoa.contact_id);
        if (conversation) pessoa.conversa_id = conversation;
      }
    }
  }

  return ok(result, { requestId });
}

/** POST body: who joins, and with what role. */
const ParticipantBody = z.object({
  contact_id: z.string().uuid(),
  /**
      * The operator's free text ("payer", "passenger", "financial
      * contact"), capped at 40.
   */
  papel: z.string().trim().max(40).nullish(),
});

/** DELETE target — in the query, because DELETE with a body isn't portable. */
const LinkTarget = z.object({ contact_id: z.string().uuid() });

/** The CALLER'S DEAL, through RLS — never from the body. */
type DealOfCaller =
  | { ok: true; lead: { id: string; organization_id: string; contact_id: string | null } | null }
  | { ok: false; message: string };

async function dealOfCaller(
  supabase: Awaited<ReturnType<typeof createClient>>,
  leadId: string,
): Promise<DealOfCaller> {
  const { data, error } = await supabase
    .from("crm_leads")
    .select("id, organization_id, contact_id")
    .eq("id", leadId)
    .maybeSingle();
  if (error) return { ok: false, message: error.message };
  return {
    ok: true,
    lead:
      (data as { id: string; organization_id: string; contact_id: string | null } | null) ?? null,
  };
}

export async function POST(req: NextRequest, ctx: RouteCtx): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const { id: leadId } = await ctx.params;

    // Writing is `agent`+ (spec 13 §4): `viewer` reads the list but doesn't write to it.
    // The support guard doesn't replace the role — both apply.
  const authz = await requireRole("agent", { requestId, resource: "crm_lead_links" });
  if (!authz.ok) return authz.response;
  const t = (text: string) => traduzir(text, authz.user.idioma);

  const parsed = ParticipantBody.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return fail("validation_failed", t("Invalid body."), 422, {
      requestId,
      details: { issues: parsed.error.issues },
    });
  }
  const { contact_id: contactId, papel: role } = parsed.data;

  const supabase = await createClient();

  const lookup = await dealOfCaller(supabase, leadId);
  if (!lookup.ok) return fail("internal_error", lookup.message, 500, { requestId });
  const lead = lookup.lead;
  if (!lead) return fail("not_found", t("Deal not found."), 404, { requestId });

    // The PRIMARY CONTACT IS NOT A PARTICIPANT. They're already the card's person and the dossier header;
  // dossiê;
  if (lead.contact_id === contactId) {
    return fail(
      "contact_is_principal",
      t("This contact is already the deal's main contact."),
      409,
      { requestId },
    );
  }

    // DEFENSE IN DEPTH BEYOND RLS, on the WRITE side — the same reasoning
    // as the reader, and this is the check the #3083 test sabotages.
  const { data: contact, error: contactError } = await supabase
    .from("contacts")
    .select("id, organization_id")
    .eq("id", contactId)
    .maybeSingle();
  if (contactError) return fail("internal_error", contactError.message, 500, { requestId });
  if (
    !contact ||
    (contact as { organization_id: string }).organization_id !== lead.organization_id
  ) {
    return fail("not_found", t("Contact not found."), 404, { requestId });
  }

    // UPSERT on the unique index `uniq_crm_lead_links_lead_target_link`
  // (lead_id, target_kind, target_id, link_kind):
  const { error: upsertErr } = await supabase.from("crm_lead_links").upsert(
    {
      organization_id: lead.organization_id,
      lead_id: leadId,
      target_kind: ALVO_DE_CONTATO,
      target_id: contactId,
      link_kind: VINCULO_DE_CONTATO,
            // `metadata` is NOT NULL with default `{}`: a blank role is an empty object,
            // never null.
      metadata: role ? { papel: role } : {},
            // Who assigned the role — the last writer, who is accountable for it.
      created_by_user_id: authz.user.id,
    },
    { onConflict: "lead_id,target_kind,target_id,link_kind" },
  );
  if (upsertErr) return fail("internal_error", upsertErr.message, 500, { requestId });

    // The role is free text: the trail stores only WHETHER there was a role, never the text.
  await audit({
    action: "lead.participant_added",
    actorUserId: authz.user.id,
    organizationId: lead.organization_id,
    resourceType: "crm_lead",
    resourceId: leadId,
    requestId,
    metadata: { contact_id: contactId, com_papel: !!role },
  });

  return ok({ contact_id: contactId, papel: role || null }, { status: 201, requestId });
}

export async function DELETE(req: NextRequest, ctx: RouteCtx): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const { id: leadId } = await ctx.params;

  const authz = await requireRole("agent", { requestId, resource: "crm_lead_links" });
  if (!authz.ok) return authz.response;
  const t = (text: string) => traduzir(text, authz.user.idioma);

  const parsed = LinkTarget.safeParse({
    contact_id: req.nextUrl.searchParams.get("contact_id"),
  });
  if (!parsed.success) {
    return fail("validation_failed", t("Invalid body."), 422, {
      requestId,
      details: { issues: parsed.error.issues },
    });
  }
  const contactId = parsed.data.contact_id;

  const supabase = await createClient();

  const lookup = await dealOfCaller(supabase, leadId);
  if (!lookup.ok) return fail("internal_error", lookup.message, 500, { requestId });
  const lead = lookup.lead;
  if (!lead) return fail("not_found", t("Deal not found."), 404, { requestId });

    // EXPLICIT organization filter, as in the reader: DELETE removes the link
    // for the deal proven by the caller — never "every link to this contact".
  const { data: deletedRows, error: deleteError } = await supabase
    .from("crm_lead_links")
    .delete()
    .eq("lead_id", leadId)
    .eq("organization_id", lead.organization_id)
    .eq("target_kind", ALVO_DE_CONTATO)
    .eq("link_kind", VINCULO_DE_CONTATO)
    .eq("target_id", contactId)
    .select("target_id");
  if (deleteError) return fail("internal_error", deleteError.message, 500, { requestId });

    // Deleting a nonexistent link isn't a mutation: no audit, and the response
    // doesn't claim a removal that didn't happen.
  const removed = (deletedRows ?? []).length > 0;
  if (removed) {
    await audit({
      action: "lead.participant_removed",
      actorUserId: authz.user.id,
      organizationId: lead.organization_id,
      resourceType: "crm_lead",
      resourceId: leadId,
      requestId,
      metadata: { contact_id: contactId },
    });
  }

  return ok({ contact_id: contactId, removido: removed }, { requestId });
}
