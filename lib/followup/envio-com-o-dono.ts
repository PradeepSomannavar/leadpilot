
import type { SupabaseClient } from "@supabase/supabase-js";
import type pg from "pg";

import { isInternalContact, internalContactSql } from "@/lib/contacts/tags-internas";
import { organizationInternalTags } from "@/lib/schemas/settings";
import { databaseInstant } from "@/lib/tempo/agora";


export interface ControlStatus {
  /** `force_human`, `ai_opt_out`, `is_blocked` ou etiqueta de contato interno. A opção NÃO vence. */
  contatoVetado: boolean;

  conversaComDono: boolean;

  conversaSilenciadaSemDono: boolean;
}


export function optionAllowsSend(option: boolean, state: ControlStatus | null): boolean {
  if (!option || state === null) return false;
  return (
    !state.contatoVetado && state.conversaComDono && !state.conversaSilenciadaSemDono
  );
}


export async function readEnrollmentOption(
  pool: pg.Pool,
  p: { organizationId: string; enrollmentId: string | null | undefined },
): Promise<boolean> {
  if (!p.enrollmentId) return false;
  const { rows } = await pool.query<{ send_when_assigned: boolean }>(
    `select p.send_when_assigned
       from followup_enrollments e
       join followup_flow_pointers p
         on p.id = e.pointer_id and p.organization_id = e.organization_id
      where e.organization_id = $1 and e.id = $2`,
    [p.organizationId, p.enrollmentId],
  );
  return rows[0]?.send_when_assigned === true;
}


export async function readControlStatus(
  db: pg.Pool,
  p: { organizationId: string; contactId: string },
): Promise<ControlStatus | null> {
  const { rows } = await db.query<{
    contato_vetado: boolean;
    com_dono: boolean;
    outro_silenciado: boolean;
  }>(
    `select
       (c.force_human or c.ai_opt_out or c.is_blocked or ${internalContactSql("c")}) as contato_vetado,
       exists (
         select 1 from conversations v
          where v.organization_id = c.organization_id and v.contact_id = c.id
            and v.assigned_to_user_id is not null
            and v.status not in ('closed', 'archived', 'resolved')
       ) as com_dono,
       exists (
         select 1 from conversations v
          where v.organization_id = c.organization_id and v.contact_id = c.id
            and v.bot_silenced_until is not null and v.bot_silenced_until > now()
            and v.assigned_to_user_id is null
            and v.status not in ('closed', 'archived', 'resolved')
       ) as outro_silenciado
     from contacts c
     where c.organization_id = $1 and c.id = $2`,
    [p.organizationId, p.contactId],
  );
  const row = rows[0];
  if (!row) return null;
  return {
    contatoVetado: row.contato_vetado === true,
    conversaComDono: row.com_dono === true,
    conversaSilenciadaSemDono: row.outro_silenciado === true,
  };
}


export async function allowSendWithOwner(
  pool: pg.Pool,
  p: { organizationId: string; contactId: string; enrollmentId: string | null | undefined },
): Promise<boolean> {
  if (!(await readEnrollmentOption(pool, p))) return false;
  return optionAllowsSend(true, await readControlStatus(pool, { ...p }));
}


export async function readEnrollmentOptionViaSupabase(
  admin: Pick<SupabaseClient, "from">,
  p: { organizationId: string; enrollmentId: string | null | undefined },
): Promise<boolean> {
  if (!p.enrollmentId) return false;
  const { data: enrollment, error } = await admin
    .from("followup_enrollments")
    .select("pointer_id")
    .eq("organization_id", p.organizationId)
    .eq("id", p.enrollmentId)
    .maybeSingle();
  if (error) throw new Error(`owned sending: reading the enrollment failed — ${error.message}`);
  const pointerId = (enrollment as { pointer_id?: string | null } | null)?.pointer_id ?? null;
  if (!pointerId) return false;

  const { data: flow, error: errorOfFlow } = await admin
    .from("followup_flow_pointers")
    .select("send_when_assigned")
    .eq("organization_id", p.organizationId)
    .eq("id", pointerId)
    .maybeSingle();
  if (errorOfFlow) throw new Error(`owned sending: reading the flow failed — ${errorOfFlow.message}`);
  return (flow as { send_when_assigned?: boolean } | null)?.send_when_assigned === true;
}


export async function readControlStatusViaSupabase(
  admin: Pick<SupabaseClient, "from">,
  p: { organizationId: string; contactId: string },
): Promise<ControlStatus | null> {
  const { data: contact, error: errorOfContact } = await admin
    .from("contacts")
    .select("force_human, ai_opt_out, is_blocked, tags, organizations:organization_id(settings)")
    .eq("organization_id", p.organizationId)
    .eq("id", p.contactId)
    .maybeSingle();
  if (errorOfContact) {
    throw new Error(`owned sending: reading the contact failed — ${errorOfContact.message}`);
  }
  if (!contact) return null;

  const rowLocal = contact as unknown as {
    force_human: boolean | null;
    ai_opt_out: boolean | null;
    is_blocked: boolean | null;
    tags: string[] | null;
    organizations: { settings?: unknown } | null;
  };

  const { data: conversations, error: errorOfConversations } = await admin
    .from("conversations")
    .select("assigned_to_user_id, bot_silenced_until, status")
    .eq("organization_id", p.organizationId)
    .eq("contact_id", p.contactId);
  if (errorOfConversations) {
    throw new Error(`owned sending: reading the conversations failed — ${errorOfConversations.message}`);
  }

  const nowLocal = Date.now();
  let conversationWithOwner = false;
  let conversationMutedWithoutOwner = false;
  for (const conversation of (conversations ?? []) as Array<{
    assigned_to_user_id: string | null;
    bot_silenced_until: string | null;
    status: string | null;
  }>) {
    const closed = conversation.status === "closed" || conversation.status === "archived" || conversation.status === "resolved";
    if (closed) continue;
    if (conversation.assigned_to_user_id !== null) conversationWithOwner = true;
    const until = conversation.bot_silenced_until;
    if (until === null || conversation.assigned_to_user_id !== null) continue;


    const end = databaseInstant(until);
    if (until === "infinity" || (end !== null && new Date(end).getTime() > nowLocal)) conversationMutedWithoutOwner = true;
  }

  return {
    contatoVetado:
      rowLocal.force_human === true ||
      rowLocal.ai_opt_out === true ||
      rowLocal.is_blocked === true ||
      isInternalContact(rowLocal.tags, organizationInternalTags(rowLocal.organizations?.settings)),
    conversaComDono: conversationWithOwner,
    conversaSilenciadaSemDono: conversationMutedWithoutOwner,
  };
}

/**
 * A decisão completa pelo `supabase-js` do atalho inline. Falha de leitura SOBE
 * — quem chama trata como "não libera" (fail-closed), a mesma disciplina do …
 */
export async function allowSendWithOwnerViaSupabase(
  admin: Pick<SupabaseClient, "from">,
  p: { organizationId: string; contactId: string; enrollmentId: string | null | undefined },
): Promise<boolean> {
  if (!(await readEnrollmentOptionViaSupabase(admin, p))) return false;
  return optionAllowsSend(true, await readControlStatusViaSupabase(admin, p));
}
